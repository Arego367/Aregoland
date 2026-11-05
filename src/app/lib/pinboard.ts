/**
 * Pinnwand (11.18) — angepinnte Infos/Links einer Gruppe, EIGENER Bereich
 * (ausdrücklich NICHT im Chat, Aras). Einträge reisen NUR P2P an die Gruppen-
 * Mitglieder (wie Momente / der Bereichs-Schalter-Stand), liegen lokal, nie am
 * Server — auch kein Index. Ein Eintrag gehört zu genau EINER Gruppe
 * (`groupId`); LWW über `updatedAt` je Eintrag. Löschen ist eine `deleted`-
 * Marke (LWW), damit ein Outbox-Nachzügler den gelöschten Eintrag nicht
 * wiederbelebt. Foto/Datei-Anhang folgt (teilt den chunked Anhang-Transport
 * mit den Kosten-Belegen) — dieser erste Bau trägt Text + Link.
 *
 * Card 11 part 2: the record `aregoland_pinboard`, the cleaning of an entry
 * from the wire, the readers, the own writers, the merge with the member rule
 * and the receipt's questions run in the core (`core/src/cards/circle/
 * pinboard.rs`, cards module); the functions here are adapters. The events,
 * the ids, the link check (`new URL`), the distributor's pot, the outgoing
 * wire form, the group's member list and the pending queues per line stay
 * here. Nothing here calls the core while modules load.
 */
import { announceCirclePending, noteCircleParked, stampReceipt } from "@/app/lib/circle-receipts";
import { circleSending } from "@/app/lib/sending-ledger";
import type { AckId } from "@/app/lib/delivery-pipeline";
import type { ShareableName } from "@/app/lib/shareable-name";
import { loadGroupMembers } from "@/app/lib/menschen-group-members";
import { groupAudience, pinboardEntryWithOwnNameGated } from "@/app/lib/own-name-gate";
import { audienceRecipients } from "@/app/lib/item-audience";
import { localKey, localKeyFamily } from "@/app/lib/local-store";
import { loadCircleQueue, writeCircleQueue, circleQueueRooms, moveLegacyCircleQueue } from "@/app/lib/circle-pot";
import { definePot, registerSyncPot, syncRemove, syncUpsert } from "@/app/lib/sync-engine";
import { syncBackfillOnce } from "@/app/lib/sync-backfill";
import { cardsReady, whenCards } from "@/app/lib/core/app-core";
import { circleAct, circleAsk, circleRead, jsonOrNull } from "@/app/lib/core/circle-core";

export interface PinboardEntry {
  id: string;
  groupId: string;
  authorDeviceId: string;
  authorName: ShareableName;
  text?: string;
  link?: string;
  /** Foto-Anhang (11.20): Referenz auf den Blob in IndexedDB; der Blob reist getrennt. */
  photoId?: string;
  photoMime?: string;
  /** Anheft-/Sortier-Reihenfolge (größer = weiter oben). */
  order: number;
  createdAt: string;
  /** LWW-Stempel (Änderung + Löschen). */
  updatedAt: string;
  /** Löschen als LWW-Marke (ein Nachzügler kann nicht wiederbeleben). */
  deleted?: boolean;
  /**
   * The members ticked in „… zuweisen" (4115t, wire ids) — the only ones the
   * item travels to; missing = the whole group. Set once at creation: the
   * core keeps the one stored first (`area.rs`).
   */
  audience?: string[];
}

/**
 * The cap (300, removal marks trimmed first, an own entry above it refused),
 * the tombstone age and the wire limits of an entry (2950c) are the core's
 * (`pinboard.rs`).
 */
export const PINBOARD_KEY = localKey("aregoland_pinboard", { travels: "pot", pot: "pinboard_entry" });
/** Grenze eines Links am Draht (2950c) — dieselbe wie im Compose-Blatt. */
const LINK_MAX = 2048;
/** Exportiert fuer `storage-watch-keys.ts`: die Absage bei vollem Speicher
 *  fragt genau ueber diesen Schluessel ab (`0 App Module.md` 0.48). Darum als
 *  Konstante und nicht als Zeichenkette in der Oberflaeche — ein umbenannter
 *  Schluessel liesse den Hinweis sonst still verschwinden. */
export const PINBOARD_PENDING_PREFIX = "aregoland_pinboard_pending_";
const PENDING_PREFIX = PINBOARD_PENDING_PREFIX;
const pendingKey = localKeyFamily(PENDING_PREFIX, {
  stays: "transport",
  why: "Bis 4348 die Warteschlange je Leitung für Pinnwand-Einträge an Mitglieder — seitdem liegt sie im reisenden Topf (`circle-pot.ts`); der alte Schlüssel wird beim Start einmal dorthin gehoben und gelöscht.",
});
/** Topf am Daten-Verteiler — der Weg auf meine EIGENEN Geraete (1655). */
const POT_PINBOARD = definePot<PinboardEntry>("pinboard_entry");

export const PINBOARD_EVENT = "aregoland-pinboard-changed";

function notify(): void {
  if (typeof window === "undefined") return;
  try { window.dispatchEvent(new Event(PINBOARD_EVENT)); } catch { /* noop */ }
}

function readAll(): PinboardEntry[] {
  // Ueber `readLocalList` (1409n) — eine Sicht auf den Bestand, nicht zwei.
  return JSON.parse(circleRead<string>("pinboard", { q: "list" })) as PinboardEntry[];
}

/**
 * Nur `http:`/`https:`-Links (2950c) — beim Verfassen UND beim Empfang. Ein
 * `javascript:`- oder `data:`-Link käme sonst als `href` bei allen Mitgliedern
 * an. Liefert den getrimmten Link oder `undefined`.
 */
export function safePinboardLink(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const link = raw.trim();
  if (!link || link.length > LINK_MAX) return undefined;
  try {
    const url = new URL(link);
    return url.protocol === "http:" || url.protocol === "https:" ? link : undefined;
  } catch {
    return undefined;
  }
}

function randomId(): string {
  const r = crypto.getRandomValues(new Uint8Array(8));
  return `pin-${Array.from(r, (b) => b.toString(16).padStart(2, "0")).join("")}`;
}

/** Sichtbare Einträge einer Gruppe (nicht gelöscht), oberste/neueste zuerst. */
export function loadPinboardEntries(groupId: string): PinboardEntry[] {
  return JSON.parse(circleRead<string>("pinboard", { q: "load", groupId })) as PinboardEntry[];
}

/** Zahl der sichtbaren Einträge — fürs Aktivitäts-Signal des Bereichs. */
export function pinboardCount(groupId: string): number {
  return circleRead<number>("pinboard", { q: "count", groupId });
}

/** Neuen Eintrag anlegen (liefert die Wire-Form für den Fanout). */
export function addOwnPinboardEntry(
  groupId: string,
  input: { text?: string; link?: string; photoId?: string; photoMime?: string; audience?: string[] },
  me: { deviceId: string; name: ShareableName },
): PinboardEntry | null {
  // The group's entries are read first (the top order): a broken stored list
  // throws here, before the link check and before an id is drawn.
  pinboardCount(groupId);
  // Ein Link, der kein http/https ist, wird nicht angelegt (2950c) — das
  // Compose-Blatt sagt es vorher; hier ist die letzte Grenze.
  const link = input.link?.trim() || undefined;
  if (link && !safePinboardLink(link)) return null;
  // Über dem Deckel wird nichts still verdrängt (2950c), und erst abgelegt,
  // dann gemeldet (1409g): der Aufrufer faechert die Rueckgabe an die Gruppe —
  // was hier nicht liegt, darf dort nicht ankommen. Both in the core.
  const made = circleAct<string | null>("pinboard", {
    op: "add", groupId, id: randomId(),
    text: jsonOrNull(input.text), link: jsonOrNull(input.link), photoId: jsonOrNull(input.photoId), photoMime: jsonOrNull(input.photoMime),
    deviceId: jsonOrNull(me.deviceId), name: jsonOrNull(me.name),
    ...(input.audience === undefined ? {} : { audience: jsonOrNull(input.audience) }),
  });
  if (made === null) return null;
  notify();
  return JSON.parse(made) as PinboardEntry;
}

/** Eigenen Eintrag löschen (LWW-Marke; liefert die Wire-Form für den Fanout). */
export function removeOwnPinboardEntry(id: string): PinboardEntry | null {
  const made = circleAct<string | null>("pinboard", { op: "remove", id });
  if (made === null) return null;
  notify();
  return JSON.parse(made) as PinboardEntry;
}

/**
 * Der reine MERGE — LWW über `updatedAt`, im Kern (`pinboard.rs`): derselbe
 * für den Weg vom Kontakt und vom eigenen Gerät (1655); kommt der Stand von
 * einem MITGLIED, ändert er nur Einträge desselben Autors (Konto) in derselben
 * Gruppe (2950c). `link`: what `safePinboardLink` makes of the link it
 * carries — the URL parser is the platform's.
 */
function merge(incoming: unknown, from: { peer: string; members: string[] } | null): { ok: boolean; placed: string | null } {
  const raw = incoming as { link?: unknown; groupId?: unknown } | null | undefined;
  const done = circleAct<{ ok: boolean; placed: string | null }>("pinboard", {
    op: "merge",
    incoming: jsonOrNull(incoming),
    link: jsonOrNull(raw && typeof raw === "object" ? safePinboardLink(raw.link) : undefined),
    ...(from ? { peer: jsonOrNull(from.peer), members: from.members } : { members: [] }),
  });
  if (done.ok) notify();
  return done;
}

/**
 * Eingehenden Eintrag übernehmen — Absender-Bindung (Autor konto-gebunden zum
 * Transport-Peer) + Gruppen-Mitgliedschaft + LWW über `updatedAt`.
 */
export function applyReceivedPinboardEntry(incoming: PinboardEntry, transportPeerId: string): boolean {
  // The member list is the group store's (not in the core yet): every
  // member's device id, as `loadGroupMembers` gives them.
  const groupId = (incoming as { groupId?: unknown } | null)?.groupId;
  const members = typeof groupId === "string" ? loadGroupMembers(groupId).map((m) => jsonOrNull(m.deviceId)) : [];
  const done = merge(incoming, { peer: transportPeerId, members: members as string[] });
  if (!done.ok) return false;
  // Auch ein FREMDER Eintrag geht an meine anderen Geräte weiter (Muster
  // `applyReceivedMoment`): der Absender kennt meine Zweitgeräte nur, soweit
  // meine Geräte-Liste bei ihm angekommen ist — und ein gerade offline
  // gewesenes eigenes Gerät bekommt ihn so beim nächsten Treffen.
  mirrorPinboardEntry(done.placed === null ? undefined : (JSON.parse(done.placed) as PinboardEntry));
  return true;
}

/**
 * Stand von einem EIGENEN Gerät übernehmen. KEINE Absender-Bindung wie beim
 * P2P-Empfang: der Verteiler-Kanal ist bereits konto-verschlüsselt, sein
 * Absender ist per Konstruktion ein eigenes Gerät — und gespiegelt wird auch,
 * was ein KONTAKT geschrieben hat (wie beim Chat-Spiegel und bei den Momenten).
 */
/**
 * 1758l: DOES THIS DEVICE ALREADY HOLD THE STATE THE PACKET CARRIES — or a newer
 * one? The receipt question for a packet `apply…` did not change: a duplicate or
 * an older state is filed (the id lies here), a rejected one is not.
 */
/**
 * Kann ein Mitglied diesen Eintrag NIE ablegen? (2950c) — er trägt die Kennung
 * eines Eintrags, der hier einem ANDEREN Autor (Konto) oder einer anderen
 * Gruppe gehört. Ein Nachsenden änderte daran nichts; die Quittung sagt das.
 */
export function isPinboardEntryRefused(incoming: PinboardEntry): boolean {
  return circleAsk<boolean>("pinboard", { q: "refused", incoming: jsonOrNull(incoming) });
}

export function isPinboardEntryCovered(incoming: PinboardEntry): boolean {
  return circleAsk<boolean>("pinboard", { q: "covered", incoming: jsonOrNull(incoming) });
}

export function applySyncedPinboardEntry(incoming: PinboardEntry): boolean {
  return merge(incoming, null).ok;
}

/**
 * Den Stand eines Eintrags an meine anderen Geräte geben.
 *
 * **Was hier NICHT mitreist: die Foto-BYTES.** Am Eintrag hängt nur `photoId`;
 * der Blob liegt in der IndexedDB dieses Geräts (`group-attachments.ts`) und
 * wandert in Chunks über die Mitglieder-Leitungen. Drüben steht darum dieselbe
 * Verfassung, die ein Mitglied hat, solange die Chunks unterwegs sind: Text und
 * Link stehen, an der Bild-Stelle ein Platzhalter. Das ist der ehrliche Rest
 * dieses Baus (**P14**) und ein eigenes Thema, kein stiller Verlust.
 */
function mirrorPinboardEntry(entry: PinboardEntry | null | undefined): void {
  if (!entry) return;
  syncUpsert(POT_PINBOARD, entry);
}

/**
 * Einen Eintrag (neu oder gelöscht) an die Gruppen-Mitglieder-Geräte fächern
 * (der Outbox-Hook fängt das Event, sendet je Gerät, offline → Pending +
 * Weck-Ruf). `recipientDeviceIds` = alle Mitglieder-Geräte. Kein Server.
 */
export function announcePinboardEntry(entry: PinboardEntry | null, recipientDeviceIds: string[]): void {
  if (!entry) return;
  // Meine eigenen Geräte sind NICHT in `recipientDeviceIds` (1655): die Menge
  // kommt aus dem Personen-Index, und der löst Kontakte auf — mein Konto ist
  // kein Kontakt von mir. Sie gehen darum über den Verteiler, und zwar HIER:
  // durch diese eine Stelle läuft jede Änderung an einem Eintrag auf ihrem Weg
  // nach draußen. Damit ist „erreicht die Mitglieder" und „erreicht meine
  // anderen Geräte" EINE Entscheidung statt zweier, die auseinanderlaufen.
  mirrorPinboardEntry(entry);
  if (typeof window === "undefined") return;
  try {
    // 4115t: an assigned item goes only to its audience — first send and every later one.
    const to = audienceRecipients(recipientDeviceIds, entry.audience);
    // 3005ai: the members' copy carries my name only if every member may see it.
    const wire = pinboardEntryWithOwnNameGated(entry, groupAudience(loadGroupMembers(entry.groupId).map((m) => m.deviceId), to, entry.audience));
    window.dispatchEvent(new CustomEvent("aregoland-send-pinboard", { detail: { entry: wire, recipientDeviceIds: to } }));
  } catch { /* noop */ }
}

// ── Pending-Outbox (Mitglied offline) ────────────────────────────────────────

export function loadPinboardPending(roomId: string): PinboardEntry[] {
  return loadCircleQueue<PinboardEntry>(roomId, "pinboard");
}

/**
 * Die Warteschlange einer Leitung ablegen. Kein eigener Deckel mehr (2950c):
 * bis dahin fiel bei 40 still der älteste wartende Eintrag heraus, und das
 * Mitglied bekam ihn nie. Die Schlange hält je Eintrag nur den neuesten Stand
 * ({@link addPinboardPending}), ist also durch den Deckel der Pinnwand begrenzt.
 */
export function writePinboardPending(roomId: string, items: PinboardEntry[]): boolean {
  const stored = writeCircleQueue(roomId, "pinboard", "group-area", items);
  announceCirclePending();
  return stored;
}

/**
 * 1445: `false` = die Sendung liegt NICHT dauerhaft in der Warteschlange. Der
 * abgelehnte Stand bleibt diese Sitzung über in Reichweite (Nachhol-Brett in
 * `local-store.ts`), und `listPinboardPendingRooms()` sieht den Raum weiter —
 * was nicht eingereiht werden konnte, gilt als nicht abgeschickt und wird
 * weiter versucht (**P16**).
 */
export function addPinboardPending(roomId: string, entry: PinboardEntry, ack: AckId = null): boolean {
  const rest = loadPinboardPending(roomId).filter((e) => e.id !== entry.id);
  // 2754 (0.1.68): the entry carries its state at its place — note the park.
  const stamped = stampReceipt(entry, "group-area", ack, circleSending("pinboard", entry.id));
  const stored = writePinboardPending(roomId, [...rest, stamped]);
  if (stored) noteCircleParked(roomId, stamped);
  return stored;
}


export function removePinboardPending(roomId: string, id: string, updatedAt: string): void {
  writePinboardPending(roomId, loadPinboardPending(roomId).filter((e) => !(e.id === id && e.updatedAt === updatedAt)));
}

export function listPinboardPendingRooms(): string[] {
  return circleQueueRooms("pinboard");
}

/** 4348: the old device-local queue (`PENDING_PREFIX<room>`) into the pot — once, at start (`circle-receipt-queues.ts`). */
export function moveLegacyPinboardPending(): number {
  return moveLegacyCircleQueue(PENDING_PREFIX, pendingKey, "pinboard", "group-area");
}

/**
 * Alle Pinnwand-Einträge einer Gruppe LOKAL wegräumen — hart, ohne Fanout und
 * ohne LWW-Marke: das ist kein „für alle löschen", sondern das Aufräumen beim
 * eigenen Austritt (11.26). Die anderen Mitglieder behalten ihre Einträge.
 * Räumt auch die noch wartenden Einträge dieser Gruppe aus allen Outboxen —
 * sonst schickte der nächste Reconnect Inhalte einer Gruppe nach, die es hier
 * nicht mehr gibt. Liefert die Foto-Ids der entfernten Einträge.
 */
export function removeGroupPinboardLocal(groupId: string): string[] {
  // The record half is the core's (cards module). Before it stands, the
  // record half follows once it does — in call order, so a move and a
  // clean-up of the same group keep theirs; the queues are cleared now
  // (the return then names no photo: the clean-up's photo ids come from the
  // records). 2950c: not stored ⇒ the entries still stand — no removal note
  // and no photo ids then.
  let photos: string[] = [];
  if (cardsReady()) photos = removeGroupRecordsLocal(groupId);
  else void whenCards().then(() => { removeGroupRecordsLocal(groupId); }).catch((err: unknown) => console.warn("[pinboard] group clean-up failed", err));
  for (const roomId of listPinboardPendingRooms()) {
    const items = loadPinboardPending(roomId);
    const rest = items.filter((e) => e.groupId !== groupId);
    if (rest.length !== items.length) writePinboardPending(roomId, rest);
  }
  return photos;
}

function removeGroupRecordsLocal(groupId: string): string[] {
  const gone = JSON.parse(circleAct<{ gone: string }>("pinboard", { op: "removeGroup", groupId }).gone) as PinboardEntry[];
  if (gone.length > 0) {
    notify();
    // Lösch-Notiz an meine EIGENEN Geräte (Muster `removeGroupMomentsLocal`).
    // Sie ist nicht nur Bequemlichkeit: ein Schwestergerät, das die Räumung noch
    // nicht mitbekommen hat, bietet seinen Bestand beim nächsten Treffen an —
    // ohne Notiz käme die Pinnwand der verlassenen Gruppe hier zurück und läge
    // als unsichtbare Waise da (**R6**).
    if (!applyingSynced) for (const e of gone) syncRemove(POT_PINBOARD, e.id);
  }
  return gone.map((e) => e.photoId).filter((id): id is string => !!id);
}

/**
 * Die Pinnwand-Einträge einer Gruppe auf eine NEUE Kennung umschreiben (Umzug, 1414).
 * Gegenstück zu {@link removeGroupPinboardLocal}: derselbe Bestand, nur unter einer anderen
 * Gruppe. Liefert die Zahl der umgeschriebenen Einträge.
 *
 * Die Warteschlangen ziehen NICHT mit um — ein dort wartender Eintrag ginge an
 * eine Gruppe, die der Empfänger noch nicht hat, und fiele dort fail-closed
 * durch. Sie werden mit der alten Kennung geräumt (`purgeGroupContentLocal`
 * läuft im Anschluss an den Umzug).
 */
export function moveGroupPinboardLocal(from: string, to: string): number {
  // Before the cards module stands, the move follows once it does (in call
  // order, see {@link removeGroupPinboardLocal}); the count is then 0.
  if (!cardsReady()) {
    void whenCards().then(() => { moveGroupRecordsLocal(from, to); }).catch((err: unknown) => console.warn("[pinboard] group move failed", err));
    return 0;
  }
  return moveGroupRecordsLocal(from, to);
}

function moveGroupRecordsLocal(from: string, to: string): number {
  // Nicht abgelegt ⇒ nicht umgezogen (2950c) — the core answers 0 then.
  const done = circleAct<{ n: number; moved: string }>("pinboard", { op: "move", from, to });
  if (done.n === 0) return 0;
  notify();
  if (!applyingSynced) for (const e of JSON.parse(done.moved) as PinboardEntry[]) mirrorPinboardEntry(e);
  return done.n;
}

// ── Registrierung am Daten-Verteiler (eigene Geräte) ─────────────────────────

/** true, WÄHREND eine Lösch-Notiz vom eigenen Gerät greift — dann nicht zurücksenden. */
let applyingSynced = false;

/** Einen Eintrag LOKAL wegnehmen — ohne Lösch-Notiz, ohne Fanout. */
function dropEntryLocal(id: string): boolean {
  if (!circleAct<boolean>("pinboard", { op: "drop", id: jsonOrNull(id) })) return false;
  notify();
  return true;
}

let pinboardSyncWired = false;

/**
 * Am Daten-Verteiler anmelden (App-Startkette) + Bestand einmalig nachreichen.
 * The records are the core's (cards module): the pot is registered once it
 * stands, as for the shared meals.
 */
export function initPinboardSync(): void {
  if (pinboardSyncWired) return;
  pinboardSyncWired = true;
  void whenCards().then(wirePinboardSync);
}

function wirePinboardSync(): void {
  registerSyncPot<PinboardEntry>({
    pot: POT_PINBOARD,
    idOf: (e) => e?.id ?? "",
    updatedAtOf: (e) => e?.updatedAt ?? e?.createdAt ?? "",
    applyUpsert: (e) => applySyncedPinboardEntry(e),
    applyRemove: (id) => {
      applyingSynced = true;
      try { return dropEntryLocal(id); } finally { applyingSynced = false; }
    },
    readState: () => readAll(),
  });
  syncBackfillOnce(POT_PINBOARD, () => readAll());
}
