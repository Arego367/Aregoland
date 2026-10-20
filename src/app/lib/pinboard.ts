/**
 * Pinnwand (11.18) — angepinnte Infos/Links einer Gruppe, EIGENER Bereich
 * (ausdrücklich NICHT im Chat, Aras). Einträge reisen NUR P2P an die Gruppen-
 * Mitglieder (wie Momente / der Bereichs-Schalter-Stand), liegen lokal, nie am
 * Server — auch kein Index. Ein Eintrag gehört zu genau EINER Gruppe
 * (`groupId`); LWW über `updatedAt` je Eintrag. Löschen ist eine `deleted`-
 * Marke (LWW), damit ein Outbox-Nachzügler den gelöschten Eintrag nicht
 * wiederbelebt. Foto/Datei-Anhang folgt (teilt den chunked Anhang-Transport
 * mit den Kosten-Belegen) — dieser erste Bau trägt Text + Link.
 */
import { announceCirclePending, noteCircleParked, stampReceipt } from "@/app/lib/circle-receipts";
import { circleSending } from "@/app/lib/sending-ledger";
import type { AckId } from "@/app/lib/delivery-pipeline";
import { wireName, type ShareableName } from "@/app/lib/shareable-name";
import { isSenderAccountProven } from "@/app/lib/task-invitations";
import { loadGroupMembers } from "@/app/lib/menschen-group-members";
import { groupAudience, pinboardEntryWithOwnNameGated } from "@/app/lib/own-name-gate";
import { listLocalKeys, readLocalList, placeLocal, placeLocalList, localKey, localKeyFamily, type LocalPlacement } from "@/app/lib/local-store";
import { areaStampMs, isAcceptableAreaStamp, isAreaStampNewer } from "@/app/lib/area-stamp";
import { definePot, registerSyncPot, syncRemove, syncUpsert } from "@/app/lib/sync-engine";
import { syncBackfillOnce } from "@/app/lib/sync-backfill";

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
}

export const PINBOARD_KEY = localKey("aregoland_pinboard", { travels: "pot", pot: "pinboard_entry" });
/**
 * Deckel des lokalen Gruppen-Speichers. Gekürzt wird zuerst bei den Lösch-
 * Marken (2950c), dann erst bei den ältesten Einträgen — und ein EIGENER neuer
 * Eintrag über dem Deckel wird abgelehnt statt still einen anderen zu
 * verdrängen ({@link addOwnPinboardEntry}).
 */
const PINBOARD_CAP = 300;
/** Lösch-Marken, die so alt sind, haben ihren Zweck getan und fallen weg (2950c). */
const TOMBSTONE_KEEP_MS = 60 * 24 * 60 * 60 * 1000;
/** Grenzen eines Eintrags am Draht (2950c) — dieselben wie im Compose-Blatt. */
const TEXT_MAX = 2000;
const LINK_MAX = 2048;
const NAME_MAX = 200;
const ID_MAX = 128;
/** Exportiert fuer `storage-watch-keys.ts`: die Absage bei vollem Speicher
 *  fragt genau ueber diesen Schluessel ab (`0 App Module.md` 0.48). Darum als
 *  Konstante und nicht als Zeichenkette in der Oberflaeche — ein umbenannter
 *  Schluessel liesse den Hinweis sonst still verschwinden. */
export const PINBOARD_PENDING_PREFIX = "aregoland_pinboard_pending_";
const PENDING_PREFIX = PINBOARD_PENDING_PREFIX;
const pendingKey = localKeyFamily(PENDING_PREFIX, {
  stays: "transport",
  why: "Warteschlange je Leitung für Pinnwand-Einträge an Mitglieder.",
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
  return readLocalList<PinboardEntry>(PINBOARD_KEY);
}

/**
 * Hat dieses Gerät den Stand übernommen? (Muster 1889x, `pocket-money.ts`.)
 * Gelesen wird über `readLocalList` — das Nachhol-Brett gehört zu dieser Sicht.
 * Ein Stand, den der Speicher ablehnte und das Brett auffing, ist darum DA und
 * muss auch an die Gruppe gehen; nur `nowhere` heißt „nicht übernommen" (2950c).
 */
function heldOnDevice(placement: LocalPlacement): boolean {
  return placement !== "nowhere";
}

/**
 * Auf den Deckel kürzen (2950c): alte Lösch-Marken fallen weg, dann die
 * übrigen Lösch-Marken (älteste zuerst), erst danach die ältesten Einträge.
 */
function trimToCap(entries: PinboardEntry[]): PinboardEntry[] {
  const cutoff = Date.now() - TOMBSTONE_KEEP_MS;
  let rest = entries.filter((e) => !(e?.deleted && areaStampMs(e.updatedAt) < cutoff));
  if (rest.length <= PINBOARD_CAP) return rest;
  const marks = rest.filter((e) => e?.deleted).sort((a, b) => areaStampMs(a.updatedAt) - areaStampMs(b.updatedAt));
  const dropMarks = new Set(marks.slice(0, rest.length - PINBOARD_CAP));
  rest = rest.filter((e) => !dropMarks.has(e));
  return rest.slice(-PINBOARD_CAP);
}

/** Ablegen — `false` heisst, die Pinnwand liegt NIRGENDS (1409g, 1889x). */
function writeAll(entries: PinboardEntry[]): boolean {
  return heldOnDevice(placeLocal(PINBOARD_KEY, JSON.stringify(trimToCap(entries))));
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

/** Eine endliche Sortier-Zahl — ein `NaN` vom Draht risse sonst `Math.max` mit (2950c). */
function orderOf(e: PinboardEntry | null | undefined): number {
  return typeof e?.order === "number" && Number.isFinite(e.order) ? e.order : 0;
}

/**
 * Einen Eintrag vom Draht (oder vom eigenen Gerät) in die gespeicherte Form
 * bringen (2950c): nur bekannte Felder, Text/Name/Link begrenzt, Link nur
 * http/https, Sortier-Zahl endlich, Stempel gültig und nicht zu weit voraus.
 * `null` = unbrauchbar.
 */
function sanitizeEntry(raw: unknown): PinboardEntry | null {
  const e = raw as Partial<PinboardEntry> | null;
  if (!e || typeof e !== "object") return null;
  if (typeof e.id !== "string" || !e.id || e.id.length > ID_MAX) return null;
  if (typeof e.groupId !== "string" || !e.groupId) return null;
  if (typeof e.authorDeviceId !== "string" || !e.authorDeviceId) return null;
  if (!isAcceptableAreaStamp(e.updatedAt)) return null;
  const text = typeof e.text === "string" ? e.text.slice(0, TEXT_MAX) : undefined;
  return {
    id: e.id,
    groupId: e.groupId,
    authorDeviceId: e.authorDeviceId,
    authorName: wireName(typeof e.authorName === "string" ? e.authorName.slice(0, NAME_MAX) : ""),
    text: text || undefined,
    link: safePinboardLink(e.link),
    photoId: typeof e.photoId === "string" && e.photoId.length <= ID_MAX ? e.photoId : undefined,
    photoMime: typeof e.photoMime === "string" && e.photoMime.startsWith("image/") ? e.photoMime : undefined,
    order: orderOf(e as PinboardEntry),
    createdAt: isAcceptableAreaStamp(e.createdAt) ? e.createdAt : e.updatedAt,
    updatedAt: e.updatedAt,
    deleted: e.deleted === true ? true : undefined,
  };
}

function randomId(): string {
  const r = crypto.getRandomValues(new Uint8Array(8));
  return `pin-${Array.from(r, (b) => b.toString(16).padStart(2, "0")).join("")}`;
}

/** Sichtbare Einträge einer Gruppe (nicht gelöscht), oberste/neueste zuerst. */
export function loadPinboardEntries(groupId: string): PinboardEntry[] {
  return readAll()
    .filter((e) => e.groupId === groupId && !e.deleted)
    .sort((a, b) => (orderOf(b) - orderOf(a)) || (a.createdAt < b.createdAt ? 1 : -1));
}

/** Zahl der sichtbaren Einträge — fürs Aktivitäts-Signal des Bereichs. */
export function pinboardCount(groupId: string): number {
  return readAll().filter((e) => e.groupId === groupId && !e.deleted).length;
}

/** Neuen Eintrag anlegen (liefert die Wire-Form für den Fanout). */
export function addOwnPinboardEntry(
  groupId: string,
  input: { text?: string; link?: string; photoId?: string; photoMime?: string },
  me: { deviceId: string; name: ShareableName },
): PinboardEntry | null {
  const now = new Date().toISOString();
  const existing = loadPinboardEntries(groupId);
  const topOrder = existing.length > 0 ? Math.max(...existing.map(orderOf)) : 0;
  // Ein Link, der kein http/https ist, wird nicht angelegt (2950c) — das
  // Compose-Blatt sagt es vorher; hier ist die letzte Grenze.
  const link = input.link?.trim() || undefined;
  if (link && !safePinboardLink(link)) return null;
  const entry: PinboardEntry = {
    id: randomId(),
    groupId,
    authorDeviceId: me.deviceId,
    authorName: me.name,
    text: input.text?.trim() || undefined,
    link,
    photoId: input.photoId,
    photoMime: input.photoMime,
    order: topOrder + 1,
    createdAt: now,
    updatedAt: now,
  };
  const all = readAll();
  // Über dem Deckel wird nichts still verdrängt (2950c): sind schon so viele
  // Einträge da, lehnt das Anlegen ab und das Blatt sagt es.
  if (all.filter((e) => !e?.deleted).length >= PINBOARD_CAP) return null;
  all.push(entry);
  // Erst ablegen, dann melden (1409g): der Aufrufer faechert die Rueckgabe an
  // die Gruppe — was hier nicht liegt, darf dort nicht ankommen.
  if (!writeAll(all)) return null;
  notify();
  return entry;
}

/** Eigenen Eintrag löschen (LWW-Marke; liefert die Wire-Form für den Fanout). */
export function removeOwnPinboardEntry(id: string): PinboardEntry | null {
  const all = readAll();
  const idx = all.findIndex((e) => e.id === id);
  if (idx < 0) return null;
  const next: PinboardEntry = { ...all[idx], deleted: true, updatedAt: new Date().toISOString() };
  all[idx] = next;
  if (!writeAll(all)) return null;
  notify();
  return next;
}

/** Dasselbe Konto? Gleiche Kennung oder belegt zusammengehörig. */
function sameAccount(a: string, b: string): boolean {
  return !!a && !!b && (a === b || isSenderAccountProven(a, b));
}

/**
 * Der reine MERGE — LWW über `updatedAt`.
 *
 * Herausgelöst (1655), damit der Weg vom Kontakt und der Weg vom eigenen Gerät
 * dieselbe Zusammenführung benutzen. Zwei Fassungen liefen sonst auseinander,
 * und die Pinnwand stünde je nach Weg anders da.
 *
 * `fromMember` (2950c): kommt der Stand von einem MITGLIED, darf er nur einen
 * Eintrag DESSELBEN Autors (Konto) in DERSELBEN Gruppe ändern oder löschen —
 * sonst überschriebe jedes Mitglied fremde Einträge oder zöge sie per gleicher
 * Kennung in eine andere Gruppe. Vom eigenen Gerät gilt das nicht (der Umzug
 * einer Gruppe, 1414, schreibt dort die Gruppe um).
 */
function mergeIncomingPinboardEntry(raw: PinboardEntry, fromMember: boolean): boolean {
  const incoming = sanitizeEntry(raw);
  if (!incoming) return false;
  const all = readAll();
  const idx = all.findIndex((e) => e.id === incoming.id);
  if (idx >= 0) {
    const local = all[idx];
    if (fromMember && (local.groupId !== incoming.groupId || !sameAccount(local.authorDeviceId, incoming.authorDeviceId))) return false;
    if (!isAreaStampNewer(incoming.updatedAt, local.updatedAt)) return false; // LWW
    // Was einmal stand, bleibt: Autor und Anlege-Zeit gehören dem Eintrag.
    all[idx] = { ...incoming, authorDeviceId: local.authorDeviceId, createdAt: local.createdAt ?? incoming.createdAt };
  } else {
    all.push(incoming);
  }
  if (!writeAll(all)) return false; // nicht abgelegt ⇒ nicht uebernommen
  notify();
  return true;
}

/**
 * Eingehenden Eintrag übernehmen — Absender-Bindung (Autor konto-gebunden zum
 * Transport-Peer) + Gruppen-Mitgliedschaft + LWW über `updatedAt`.
 */
export function applyReceivedPinboardEntry(incoming: PinboardEntry, transportPeerId: string): boolean {
  if (!incoming || typeof incoming.id !== "string" || typeof incoming.groupId !== "string") return false;
  if (!isSenderAccountProven(incoming.authorDeviceId, transportPeerId)) return false;
  const isMember = loadGroupMembers(incoming.groupId).some(
    (m) => m.deviceId === incoming.authorDeviceId || isSenderAccountProven(m.deviceId, incoming.authorDeviceId),
  );
  if (!isMember) return false;
  if (!mergeIncomingPinboardEntry(incoming, true)) return false;
  // Auch ein FREMDER Eintrag geht an meine anderen Geräte weiter (Muster
  // `applyReceivedMoment`): der Absender kennt meine Zweitgeräte nur, soweit
  // meine Geräte-Liste bei ihm angekommen ist — und ein gerade offline
  // gewesenes eigenes Gerät bekommt ihn so beim nächsten Treffen.
  mirrorPinboardEntry(readAll().find((e) => e.id === incoming.id));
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
  const local = readAll().find((e) => e.id === incoming?.id);
  if (!local || typeof incoming?.authorDeviceId !== "string") return false;
  return local.groupId !== incoming.groupId || !sameAccount(local.authorDeviceId, incoming.authorDeviceId);
}

export function isPinboardEntryCovered(incoming: PinboardEntry): boolean {
  return readAll().some((e) => e.id === incoming?.id && areaStampMs(e.updatedAt) >= areaStampMs(incoming.updatedAt));
}

export function applySyncedPinboardEntry(incoming: PinboardEntry): boolean {
  return mergeIncomingPinboardEntry(incoming, false);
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
    // 3005ai: the members' copy carries my name only if every member may see it.
    const wire = pinboardEntryWithOwnNameGated(entry, groupAudience(loadGroupMembers(entry.groupId).map((m) => m.deviceId), recipientDeviceIds));
    window.dispatchEvent(new CustomEvent("aregoland-send-pinboard", { detail: { entry: wire, recipientDeviceIds } }));
  } catch { /* noop */ }
}

// ── Pending-Outbox (Mitglied offline) ────────────────────────────────────────

export function loadPinboardPending(roomId: string): PinboardEntry[] {
  return readLocalList<PinboardEntry>(PENDING_PREFIX + roomId);
}

/**
 * Die Warteschlange einer Leitung ablegen. Kein eigener Deckel mehr (2950c):
 * bis dahin fiel bei 40 still der älteste wartende Eintrag heraus, und das
 * Mitglied bekam ihn nie. Die Schlange hält je Eintrag nur den neuesten Stand
 * ({@link addPinboardPending}), ist also durch den Deckel der Pinnwand begrenzt.
 */
export function writePinboardPending(roomId: string, items: PinboardEntry[]): boolean {
  const stored = heldOnDevice(placeLocalList(pendingKey(roomId), items));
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
  return listLocalKeys(PENDING_PREFIX).map((key) => key.slice(PENDING_PREFIX.length));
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
  const all = readAll();
  let gone = all.filter((e) => e.groupId === groupId);
  // Nicht abgelegt ⇒ die Einträge stehen noch (2950c): dann keine Lösch-Notiz
  // an die eigenen Geräte und keine Foto-Kennungen zum Wegräumen zurück.
  if (gone.length > 0 && !writeAll(all.filter((e) => e.groupId !== groupId))) gone = [];
  if (gone.length > 0) {
    notify();
    // Lösch-Notiz an meine EIGENEN Geräte (Muster `removeGroupMomentsLocal`).
    // Sie ist nicht nur Bequemlichkeit: ein Schwestergerät, das die Räumung noch
    // nicht mitbekommen hat, bietet seinen Bestand beim nächsten Treffen an —
    // ohne Notiz käme die Pinnwand der verlassenen Gruppe hier zurück und läge
    // als unsichtbare Waise da (**R6**).
    if (!applyingSynced) for (const e of gone) syncRemove(POT_PINBOARD, e.id);
  }
  for (const roomId of listPinboardPendingRooms()) {
    const items = loadPinboardPending(roomId);
    const rest = items.filter((e) => e.groupId !== groupId);
    if (rest.length !== items.length) writePinboardPending(roomId, rest);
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
  if (!from || !to || from === to) return 0;
  const all = readAll();
  let n = 0;
  const next = all.map((e) => (e?.groupId === from ? (n++, { ...e, groupId: to }) : e));
  if (n === 0) return 0;
  if (!writeAll(next)) return 0; // nicht abgelegt ⇒ nicht umgezogen (2950c)
  notify();
  if (!applyingSynced) for (const e of next) { if (e?.groupId === to) mirrorPinboardEntry(e); }
  return n;
}

// ── Registrierung am Daten-Verteiler (eigene Geräte) ─────────────────────────

/** true, WÄHREND eine Lösch-Notiz vom eigenen Gerät greift — dann nicht zurücksenden. */
let applyingSynced = false;

/** Einen Eintrag LOKAL wegnehmen — ohne Lösch-Notiz, ohne Fanout. */
function dropEntryLocal(id: string): boolean {
  const all = readAll();
  const rest = all.filter((e) => e.id !== id);
  if (rest.length === all.length) return false;
  if (!writeAll(rest)) return false;
  notify();
  return true;
}

let pinboardSyncWired = false;

/** Am Daten-Verteiler anmelden (App-Startkette) + Bestand einmalig nachreichen. */
export function initPinboardSync(): void {
  if (pinboardSyncWired) return;
  pinboardSyncWired = true;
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
