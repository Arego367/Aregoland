/**
 * Chat-Rückholung (Aufgabe 901) — ein Gerät ohne Verlauf holt ihn beim Kontakt.
 *
 * Wer sein Gerät zurücksetzt oder auf ein neues wechselt und kein zweites eigenes
 * Gerät hat, steht mit leeren Chats da. Der Kontakt hat dieselben Nachrichten aber
 * noch — also fragt das leere Gerät bei IHM nach. Kein Server-Speicher, kein
 * Server-Index: die Nachrichten reisen über dieselbe E2E-verschlüsselte 1:1-Leitung
 * wie jede andere Nachricht (eiserne Regel).
 *
 * DIE ZUSTIMMUNG IST DER RIEGEL (Aras, 876j). Es gibt keine Krypto-Runde davor:
 * die Aregoland-ID vergibt der Server, ein Fremder kann sie nicht behaupten. Was
 * zählt, ist der Mensch:
 *  - Die Frage erscheint IM BESTEHENDEN CHAT mit genau dieser Person (ChatScreen),
 *    nicht als freischwebende Meldung — erst der Zusammenhang macht sie beurteilbar.
 *  - Ohne ausdrückliches „Ja" passiert NICHTS. Kein Ablauf-Timer, der in ein Ja
 *    kippt, keine Vorauswahl, keine Sammel-Zustimmung für alle Kontakte.
 *  - Ein Ja gilt für DIESEN Chat und DIESE Anfrage.
 *  - Ein Nein geht nicht zurück: der Anfragende erfährt nichts („X hat abgelehnt"
 *    erzeugt nur Druck). Ein Nein sieht für ihn aus wie ein Kontakt, der offline
 *    ist.
 *
 * WAS ZURÜCKKOMMT — und was nicht (ehrlich benannt, nicht kaschiert):
 *  - Nur der gemeinsame Verlauf mit genau diesem Kontakt. Nichts aus anderen
 *    Chats, nichts aus Häusern.
 *  - Nur geschriebene Nachrichten, gedeckelt auf `RESTORE_LIMITS.maxMessages`.
 *    Bilder, Sprachnachrichten und Dateien bleiben draußen: ihre Bytes liegen im
 *    Medien-Speicher, und eine leere Bild-Blase ohne Bytes wäre keine Rückholung,
 *    sondern ein kaputter Verlauf. (Der Geräte-Spiegel zwischen EIGENEN Geräten
 *    lässt Medien im Voll-Stand aus demselben Grund weg, 2.7.12.)
 *  - Anruf-Zeilen bleiben draußen: die sind pro Seite lokal protokolliert
 *    (jede Seite aus ihrer Sicht) und reisen grundsätzlich nie über P2P.
 *  - Beim Gebenden gelöschte Nachrichten bleiben gelöscht — gesendet wird
 *    ausschließlich, was beim Gebenden JETZT im Verlauf steht.
 *
 * SEITENWECHSEL: Im Verlauf des Gebenden ist seine eigene Nachricht `me` und die
 * des Anfragenden `them`. Beim Anfragenden ist es genau andersherum — jede
 * übertragene Nachricht wird darum gespiegelt (`me` ↔ `them`). Ohne das stünde
 * drüben der ganze Verlauf mit vertauschten Sprechern.
 *
 * FÄLSCHUNGS-SCHRANKE: Eine zurückgeholte Nachricht landet als `me` im Verlauf des
 * Anfragenden — der Gebende könnte also Sätze erfinden, die der Anfragende nie
 * geschrieben hat. Darum wird ein Rückhol-Paket NUR übernommen, solange der
 * Anfragende SELBST gefragt hat und diese Anfrage noch offen ist
 * (`RESTORE_LIMITS.ttlMs`). Ungefragt hereingereichter Verlauf fällt weg.
 *
 * 4457c: the rules run in the core (card 4, people part `historyRestore`,
 * `core/src/cards/people/history_restore.rs`, start module). This file keeps
 * the store keys, the pot's orders (`chat-signals.ts`), who counts as a known
 * peer, drawing the request id, the canonical room, saving the restored block
 * and the events.
 */

import { type ShareableName } from "@/app/lib/shareable-name";
import { loadHistory, saveHistory, type StoredMessage } from "@/app/lib/chats";
import { wasMessageDeleted } from "@/app/lib/chat-removals";
import { getVerwalter } from "@/app/auth/identity";
import { loadContacts } from "@/app/auth/contacts";
import { findContactByDevice } from "@/app/lib/contact-device-rosters";
import { loadLinkedChildren } from "@/app/lib/guardian-children";
import { listLocalKeys, localKey, localKeyFamily } from "@/app/lib/local-store";
import { peopleAct, peopleAsk } from "@/app/lib/core/people-core";
import { filledOnTouch } from "@/app/lib/core/lazy-table";
import {
  clearRestoreAskPending, clearRestoreGrantPending, listRestoreGrantRooms, loadRestoreGrantPending, writeRestoreAskPending,
  writeRestoreGrantPending,
} from "@/app/lib/chat-signals";
import { resolveCanonicalRoomId } from "@/app/lib/app-helpers";
import { ownIdentityForRoom } from "@/app/lib/identities/haus-identity";
import { targetOfRoom } from "@/app/lib/delivery-queue";

// ── Deckel und Fenster ───────────────────────────────────────────────────────

/**
 * Höchstens so viele Nachrichten reisen zurück (die jüngsten). Bewusst höher als
 * der Voll-Stand des Geräte-Spiegels (50 je Raum, 2.7.12): Der Spiegel ist eine
 * von mehreren Quellen und läuft immer wieder, die Rückholung ist die EINZIGE
 * Gelegenheit. 200 reine Text-Nachrichten sind rund 30–60 KB — für eine P2P-
 * Leitung nichts, für einen wiedergefundenen Verlauf viel.
 */
/** The most messages a restore carries and how long a request stands — the core's (`historyRestore` `limits`, 4457ai). */
export const RESTORE_LIMITS: { maxMessages: number; ttlMs: number } = filledOnTouch({ maxMessages: 0, ttlMs: 0 }, (t) => {
  Object.assign(t, peopleAsk<{ maxMessages: number; ttlMs: number }>("historyRestore", { q: "limits" }));
});

/**
 * So lange gilt eine eigene Anfrage — ab dem Tippen. Sie deckt BEIDES ab: das
 * Warten auf einen offline-Kontakt (wie jede andere P2P-Sache wartet sie lokal,
 * kein Server-Puffer) UND das Fenster, in dem eine Antwort noch übernommen wird.
 *
 * Bewusst großzügig: Der Gefragte sieht die Frage erst, wenn er den Chat öffnet
 * — das können Stunden oder Tage sein. Ein kurzes Fenster würde genau den
 * Normalfall wegwerfen („Ja" am nächsten Morgen), und der Fragende stünde ohne
 * Erklärung wieder vor einem leeren Chat. Die Fälschungs-Schranke hängt auch
 * nicht an der Zeit, sondern daran, DASS der Nutzer selbst gefragt hat.
 *
 * Endlos ist sie trotzdem nicht: „mein Gerät ist neu und leer" ist nach Monaten
 * keine sinnvolle Frage mehr, und ein ewiger Eintrag hielte den Room für immer
 * in der Wieder-Online-Runde. Wer dann noch will, fragt neu.
 */

/*
 * The other bounds — 20 messages and 12,000 bytes per packet, 24 hours of
 * quiet after a „Nein", 8,000 characters per text, at most 200 packets — are
 * the core's (`history_restore.rs`).
 */

// ── Speicher-Schlüssel ───────────────────────────────────────────────────────

/** Offene Anfragen ANDERER an mich — warten auf mein Ja/Nein (Empfänger-Seite). */
const INCOMING_KEY = localKey("aregoland_history_restore_incoming", {
  stays: "transport",
  why: "Offene Rückhol-Anfragen eines Kontakts, die über die Leitung zu diesem Gerät kamen.",
});
/** Meine Nein-Notizen je Chat (Ruhezeit). */
const DECLINED_KEY = localKey("aregoland_history_restore_declined", {
  stays: "device",
  why: "Ruhezeit nach einem „Nein“ je Chat auf diesem Gerät.",
});
/**
 * Meine eigene offene Anfrage je Room (Anfragenden-Seite) — der Nachweis „DIESES
 * Gerät hat gefragt", ohne den kein Rückhol-Paket übernommen wird. 4349b: the
 * DELIVERY of the ask is an order of the travelling pot (`chat-signals.ts`,
 * queue `restore-ask`); this key stays on the device as the proof, and keeps the
 * room in the reconnect round (`ROOM_PENDING_PREFIXES`) so the answer can come.
 */
const ASK_PREFIX = "aregoland_history_restore_ask_";
const askKey = localKeyFamily(ASK_PREFIX, {
  stays: "transport",
  why: "Eigene offene Rückhol-Anfrage dieses leeren Geräts, zugleich Outbox.",
});
/**
 * 4349b: the OLD key of my yes per room — until 4349b the outbox of the grant.
 * The yes is an order of the travelling pot now (queue `restore-grant`); an old
 * entry moves there once at start ({@link migrateLegacyRestore}).
 */
const GRANT_PREFIX = "aregoland_history_restore_grant_";
const grantKey = localKeyFamily(GRANT_PREFIX, {
  stays: "transport",
  why: "4349b: altes erteiltes Ja — wird beim Start einmal in den reisenden Topf (`delivery_order`) gelegt und dann entfernt.",
});

/** Die offene Anfrage in diesem Chat hat sich geändert (Frage kam/ging). */
export const RESTORE_REQUEST_EVENT = "aregoland-history-restore-changed";
/**
 * „Bitte jetzt ausliefern" — vom ChatScreen gefeuert, nachdem er einen Auftrag
 * (Frage bzw. erteiltes Ja) lokal abgelegt hat. Den P2P-Manager hat nur der
 * zentrale Handler (`use-p2p-handlers.ts`); der Chat-Bildschirm bleibt frei von
 * Transport-Wissen.
 */
export const RESTORE_FLUSH_EVENT = "aregoland-history-restore-flush";

/**
 * 4349b: what the flush event carries — the room, and what is new: `ask` (this
 * device just asked) or `grant` (the human just said „Ja"). Both go through the
 * delivery door; without either the event only runs what already waits.
 */
export interface RestoreFlushDetail {
  roomId: string;
  ask?: boolean;
  grant?: { requestId: string; grantedAt: number };
}

// ── Datenformen ──────────────────────────────────────────────────────────────

/** Eine Anfrage eines Kontakts an mich, die auf mein Ja/Nein wartet. */
export interface IncomingRestoreRequest {
  requestId: string;
  /** Kanonische Room-ID — der Chat, in dem die Frage erscheint. */
  roomId: string;
  /** Transport-Room, über den geantwortet wird (kann ein Zweitgerät sein). */
  transportRoomId: string;
  /** Aregoland-ID des fragenden Geräts. */
  fromDeviceId: string;
  /**
   * Der mitgereiste Name des Fragenden — ein Schnappschuss, kein Name. Angezeigt
   * wird er über `resolvePeerLabel` beim Rendern (0.1.60), damit mein Spitzname
   * und ein später gelernter Name greifen.
   */
  fromName: ShareableName;
  receivedAt: number;
}

/** Meine eigene, noch offene Anfrage an einen Kontakt. */
export interface OutgoingRestoreAsk {
  requestId: string;
  /** Kanonische Room-ID des Chats, dessen Verlauf ich zurückhole. */
  canonicalRoomId: string;
  /** Wann der Nutzer gefragt hat — die Lebensdauer läuft ab hier. */
  askedAt: number;
  /**
   * Until 4349b: `true` until the ask was out (the outbox). Since 4349b the ask
   * goes as an order of the pot and this is written `false`; a `true` names an
   * old ask that still has to move into the pot ({@link migrateLegacyRestore}).
   */
  pending: boolean;
}

/** Mein erteiltes Ja, dessen Verlauf noch rausgehen muss. */
export interface RestoreGrant {
  requestId: string;
  canonicalRoomId: string;
  grantedAt: number;
}

// ── Brücke zum Kern ─────────────────────────────────────────────────────────

/** What an action of the core leaves: its answer, the asks whose pot order goes too, the events. */
interface Done<T> { ret: T; expired: string[]; announce: number }

function act<T>(action: Record<string, unknown>, roomId: string): T {
  const out = peopleAct<Done<T>>("historyRestore", action);
  for (const room of out.expired) clearRestoreAskPending(room);
  for (let i = 0; i < out.announce; i++) emitChanged(roomId);
  return out.ret;
}

function ask<T>(question: Record<string, unknown>): T {
  return peopleAsk<T>("historyRestore", question);
}

const fromText = <T,>(text: string | null): T | null => (text === null ? null : (JSON.parse(text) as T));

/**
 * The buffer of a running restore — whole or nothing (an interrupted one leaves
 * the chat as it was; the block goes BEFORE what arrived meanwhile).
 */
const BUFFER_PREFIX = "aregoland_history_restore_buf_";
const bufferKey = localKeyFamily(BUFFER_PREFIX, {
  stays: "transport",
  why: "Zwischenlager eintreffender Rückhol-Pakete, bis alle da sind.",
});

// Store keys the core writes under (declared here, for the door list).
void INCOMING_KEY; void DECLINED_KEY; void askKey; void grantKey; void bufferKey;

/** `Number(x)` must see what the caller handed in — JSON would turn NaN into 0. */
const wireNumber = (x: unknown): unknown => (typeof x === "number" && !Number.isFinite(x) ? String(x) : x);

function emitChanged(roomId: string): void {
  if (typeof window === "undefined") return;
  try {
    window.dispatchEvent(new CustomEvent(RESTORE_REQUEST_EVENT, { detail: { roomId } }));
  } catch {
    /* kein window (Test) */
  }
}

function newRequestId(): string {
  return `hr-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

// ── Anfragenden-Seite: „ich habe ein neues Gerät und will meinen Verlauf" ────

/**
 * Darf in diesem Chat überhaupt gefragt werden? Nur im 1:1-Chat und nur, solange
 * lokal NICHTS liegt — die leere Lage ist zugleich die Schranke gegen
 * untergeschobene Nachrichten in eine laufende Unterhaltung.
 */
export function canAskForHistory(canonicalRoomId: string): boolean {
  return ask<boolean>({ q: "canAsk", room: canonicalRoomId });
}

/** Meine offene Anfrage in diesem Room — oder null; nach `RESTORE_LIMITS.ttlMs` räumt sie sich weg. */
export function loadRestoreAsk(transportRoomId: string): OutgoingRestoreAsk | null {
  return fromText<OutgoingRestoreAsk>(act<string | null>({ op: "loadAsk", transport: transportRoomId, now: Date.now() }, transportRoomId));
}

/**
 * Merkt die eigene Anfrage vor (das offene Zeitfenster, der Nachweis) und gibt
 * sie zurück. 4349b: the caller hands it to the delivery door (row
 * `history-restore-ask`), which parks it in the pot and sends it.
 */
export function noteRestoreAsk(transportRoomId: string, canonicalRoomId: string): OutgoingRestoreAsk {
  const requestId = newRequestId();
  return JSON.parse(act<string>({ op: "noteAsk", transport: transportRoomId, room: canonicalRoomId, request: requestId, now: Date.now() }, canonicalRoomId)) as OutgoingRestoreAsk;
}

/** Anfrage vergessen (Fenster zu, Auftrag im Topf weg). */
export function clearRestoreAsk(transportRoomId: string): void {
  act({ op: "clearAsk", transport: transportRoomId }, transportRoomId);
  clearRestoreAskPending(transportRoomId);
}

/**
 * Abgelaufene Aufträge wegräumen — die Wieder-Online-Runde schaut nur, OB ein
 * Eintrag da ist. Lesen genügt: abgelaufene räumen sich selbst weg.
 */
export function pruneRestoreOutbox(): void {
  act({ op: "prune", now: Date.now() }, "");
  for (const roomId of listRestoreGrantRooms()) loadRestoreGrant(roomId);
}

/**
 * Habe ich in diesem Chat gerade selbst um den Verlauf gebeten? Nur dann darf
 * ein Rückhol-Paket übernommen werden (Fälschungs-Schranke, siehe Kopf) —
 * gesucht über ALLE eigenen Anfragen.
 */
export function isRestoreAskOpen(canonicalRoomId: string, requestId?: string): boolean {
  return act<boolean>({ op: "askOpen", room: canonicalRoomId, request: requestId ?? null, now: Date.now() }, canonicalRoomId);
}

// ── Empfänger-Seite: die Frage im Chat ───────────────────────────────────────

/** Die offene Frage in diesem Chat (oder null); weg, sobald es nichts mehr zu geben gäbe. */
export function getIncomingRestoreRequest(canonicalRoomId: string): IncomingRestoreRequest | null {
  return fromText<IncomingRestoreRequest>(act<string | null>({ op: "getIncoming", room: canonicalRoomId }, canonicalRoomId));
}

/**
 * Ist der Absender jemand, mit dem ich überhaupt zu tun habe? Geprüft wird die
 * AUTHENTIFIZIERTE Gegenstelle. Ein Fremder stellt so gar nicht erst eine Frage.
 */
function isKnownPeer(peerDeviceId: string): boolean {
  if (!peerDeviceId) return false;
  if (findContactByDevice(peerDeviceId)) return true;
  if (loadContacts().some((c) => c.deviceId === peerDeviceId)) return true;
  if (loadLinkedChildren().some((c) => c.childId === peerDeviceId)) return true;
  // Auch andersherum: das Kind, dessen Verwalter sein Gerät verloren hat.
  return getVerwalter().includes(peerDeviceId);
}

/**
 * Eine eingetroffene Anfrage annehmen — noch NICHT beantworten, nur die Frage in
 * den Chat stellen. Still verworfen (der Anfragende erfährt nichts, genau wie
 * beim Nein), wenn der Absender unbekannt ist, ich mit ihm keinen Verlauf habe
 * oder in diesem Chat gerade erst Nein gesagt habe (Ruhezeit).
 */
export function noteIncomingRestoreRequest(input: {
  requestId: string;
  canonicalRoomId: string;
  transportRoomId: string;
  fromDeviceId: string;
  fromName?: ShareableName;
}): boolean {
  const { requestId, canonicalRoomId, fromDeviceId } = input;
  if (!requestId || !canonicalRoomId || !fromDeviceId) return false;
  const known = isKnownPeer(fromDeviceId);
  return act<boolean>({ op: "noteIncoming", input: JSON.stringify(input), known, now: Date.now() }, canonicalRoomId);
}

/** Die Frage aus dem Chat nehmen (nach Ja/Nein bzw. beim Chat-Löschen). */
export function removeIncomingRestoreRequest(canonicalRoomId: string): void {
  act({ op: "removeIncoming", room: canonicalRoomId }, canonicalRoomId);
}

/** „Nein" — die Frage verschwindet, NICHTS geht zurück, derselbe Chat bleibt für die Ruhezeit still. */
export function declineRestoreRequest(canonicalRoomId: string): void {
  act({ op: "decline", room: canonicalRoomId, now: Date.now() }, canonicalRoomId);
}

/**
 * „Ja" — für GENAU DIESE Anfrage und GENAU DIESEN Chat; nimmt die Frage aus dem
 * Chat und gibt den Auftrag zurück, den der Aufrufer sofort abschickt (4349b:
 * an die Zustell-Tür, Zeile `history-restore-grant`).
 */
export function acceptRestoreRequest(canonicalRoomId: string): {
  grant: RestoreGrant;
  transportRoomId: string;
} | null {
  return fromText<{ grant: RestoreGrant; transportRoomId: string }>(act<string | null>({ op: "accept", room: canonicalRoomId, now: Date.now() }, canonicalRoomId));
}

/**
 * Mein noch nicht ausgeliefertes Ja — oder null. Auch dieses hat eine Grenze
 * (`RESTORE_LIMITS.ttlMs`): ein Ja gilt für DIESE eine Anfrage.
 */
export function loadRestoreGrant(transportRoomId: string): RestoreGrant | null {
  // 4349b: the yes lies in the travelling pot, towards the asking device; its
  // chat is THIS device's conversation with that person.
  const grant = loadRestoreGrantPending(transportRoomId)[0];
  const verdict = ask<"none" | "expired" | "live">({ q: "grantLive", grant: grant ? JSON.stringify(grant) : null, now: Date.now() });
  if (verdict === "none") return null;
  if (verdict === "expired") {
    clearRestoreGrant(transportRoomId);
    return null;
  }
  const me = ownIdentityForRoom(transportRoomId)?.deviceId;
  return { requestId: grant.requestId, grantedAt: grant.grantedAt, canonicalRoomId: resolveCanonicalRoomId(transportRoomId, me) };
}

export function clearRestoreGrant(transportRoomId: string): void {
  act({ op: "dropLegacyGrant", room: transportRoomId }, transportRoomId); // 2943: shelf too (an old key)
  clearRestoreGrantPending(transportRoomId);
}

/**
 * 4349b: the old outboxes into the pot — once, at start. An old yes becomes the
 * order towards that room's device; an old ask still marked `pending` becomes
 * the order of this device's ask (its proof key stays). A room this account
 * cannot name stays. Returns how many moved.
 */
export function migrateLegacyRestore(): number {
  let moved = 0;
  for (const { room, grant } of ask<Array<{ room: string; grant: { requestId: string; grantedAt: number } | null }>>({ q: "legacyGrants" })) {
    if (!targetOfRoom(room)) continue;
    if (grant && !writeRestoreGrantPending(room, [grant])) continue;
    act({ op: "dropLegacyGrant", room }, room);
    moved++;
  }
  for (const key of listLocalKeys(ASK_PREFIX)) {
    const roomId = key.slice(ASK_PREFIX.length);
    const own = loadRestoreAsk(roomId);
    const me = ownIdentityForRoom(roomId)?.deviceId;
    if (!own?.pending || !me || !targetOfRoom(roomId)) continue;
    if (!writeRestoreAskPending(roomId, [{ requestId: own.requestId, askedBy: me }])) continue;
    act({ op: "askSent", transport: roomId }, roomId);
    moved++;
  }
  return moved;
}

// ── Was übertragen wird ──────────────────────────────────────────────────────

/**
 * Der gemeinsame Verlauf dieses einen Chats, fertig für die Reise: nur
 * Geschriebenes (keine Anruf-Zeilen, keine Medien), die jüngsten
 * `RESTORE_LIMITS.maxMessages`, nach Anzahl und Bytes in Pakete geschnitten.
 * Gesendet wird ausschließlich der HEUTIGE Stand des Gebenden.
 */
export function buildRestorePackets(canonicalRoomId: string): StoredMessage[][] {
  return JSON.parse(ask<string>({ q: "packets", room: canonicalRoomId })) as StoredMessage[][];
}

// ── Empfang beim Anfragenden ─────────────────────────────────────────────────

/**
 * Ein eingetroffenes Rückhol-Paket annehmen. Solange noch Pakete fehlen, wandert
 * es nur ins Zwischenlager (Rückgabe 0); ist die Sendung vollständig, wird sie
 * als BLOCK VOR den vorhandenen Verlauf gesetzt (ganz oder gar nicht, mit
 * Seitenwechsel und ohne Doppelte) und die Zahl der eingefügten Nachrichten
 * zurückgegeben. Der Aufrufer hat vorher {@link isRestoreAskOpen} geprüft.
 */
export function stageRestorePacket(input: {
  canonicalRoomId: string;
  requestId: string;
  idx: number;
  total: number;
  messages: unknown;
}): number {
  return stageRestorePacketFull(input).added;
}

/**
 * 4349b: {@link stageRestorePacket} with what the receipt needs — `complete`:
 * this packet finished the history (or there was nothing to give), so the
 * giver's order may clear.
 */
export function stageRestorePacketFull(input: {
  canonicalRoomId: string;
  requestId: string;
  idx: number;
  total: number;
  messages: unknown;
}): { added: number; complete: boolean } {
  const wire = { ...input, idx: wireNumber(input.idx), total: wireNumber(input.total) };
  const r = act<{ added: number; complete: boolean; restored: string | null }>({ op: "stage", input: JSON.stringify(wire), now: Date.now() }, input.canonicalRoomId);
  if (r.restored !== null) {
    // 1649: NICHT an die eigenen Geräte spiegeln — ein ganzer alter Block vom
    // Kontakt, den dieses Gerät angefordert hat.
    // 7137: a message deleted on an own device stays deleted.
    const restored = (JSON.parse(r.restored) as StoredMessage[]).filter((m) => !wasMessageDeleted(input.canonicalRoomId, m.id));
    saveHistory(input.canonicalRoomId, [...restored, ...loadHistory(input.canonicalRoomId)], { mirror: false });
    if (typeof window !== "undefined") {
      try {
        window.dispatchEvent(new CustomEvent("aregoland-chat-history-changed", { detail: { roomId: input.canonicalRoomId } }));
      } catch {
        /* noop */
      }
    }
  }
  return { added: r.added, complete: r.complete };
}

/**
 * Beim Löschen eines Chats mit aufräumen: offene Frage, Nein-Notiz, eigene
 * Anfrage, erteiltes Ja und ein halbes Zwischenlager gehören zu diesem Chat.
 */
export function clearRestoreStateForRoom(canonicalRoomId: string): void {
  act({ op: "clearRoom", room: canonicalRoomId, now: Date.now() }, canonicalRoomId);
  for (const roomId of listRestoreGrantRooms()) {
    if (loadRestoreGrant(roomId)?.canonicalRoomId === canonicalRoomId) clearRestoreGrant(roomId);
  }
}
