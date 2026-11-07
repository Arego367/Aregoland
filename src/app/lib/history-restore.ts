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
 *  - Nur geschriebene Nachrichten, gedeckelt auf {@link RESTORE_MAX_MESSAGES}.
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
 * ({@link RESTORE_TTL_MS}). Ungefragt hereingereichter Verlauf fällt weg.
 */

import { wireName, type ShareableName } from "@/app/lib/shareable-name";
import {
  loadHistory,
  saveHistory,
  isPersistableRoom,
  type StoredMessage,
} from "@/app/lib/chats";
import { getVerwalter } from "@/app/auth/identity";
import { loadContacts } from "@/app/auth/contacts";
import { findContactByDevice } from "@/app/lib/contact-device-rosters";
import { loadLinkedChildren } from "@/app/lib/guardian-children";
import { writeLocal, readLocal, dropLocal, listLocalKeys, type LocalKey, localKey, localKeyFamily } from "@/app/lib/local-store";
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
export const RESTORE_MAX_MESSAGES = 200;

/**
 * Nachrichten je Paket. Ein Datenkanal-Paket bleibt so klar unter der Grenze,
 * an der der Transport stückeln müsste (14 KB, wie bei Datei-/Moment-Stücken).
 * Zusätzlich bricht {@link chunkMessages} nach Bytes um.
 */
const CHUNK_MAX_MESSAGES = 20;
/** Byte-Bremse je Paket (JSON-Länge der Nachrichten eines Pakets). */
const CHUNK_MAX_BYTES = 12_000;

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
export const RESTORE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Nach einem „Nein" bleibt derselbe Chat so lange ruhig. Ohne das könnte ein
 * Kontakt die Frage im Minutentakt neu stellen — „nichts tun = Nein" wäre dann
 * eine Frage, die man nicht loswird.
 */
const DECLINE_COOLDOWN_MS = 24 * 60 * 60 * 1000;

/** Deckel gegen aufgeblähte Fremd-Texte (der Chat selbst kappt nicht). */
const MAX_TEXT_LEN = 8000;

/**
 * Mehr Pakete kann eine Rückholung nie haben (jedes Paket trägt mindestens eine
 * Nachricht) — Schranke gegen ein Fremd-Paket mit absurdem `total`.
 */
const MAX_PACKETS = RESTORE_MAX_MESSAGES;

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

// ── kleine Speicher-Helfer ───────────────────────────────────────────────────

function readJson<T>(key: string, fallback: T): T {
  try {
    // 2943 (I MED 1): through the shelf — a grant/ask written on a full quota
    // waits there, and a raw read never saw it.
    const raw = readLocal(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function writeJson(key: LocalKey, value: unknown): void {
  writeLocal(key, JSON.stringify(value));
}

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
 * Darf in diesem Chat überhaupt gefragt werden? Nur im 1:1-Chat (Häuser und
 * Gruppen haben ihre eigenen Wege) und nur, solange lokal NICHTS liegt — wer
 * seinen Verlauf hat, holt ihn nicht zurück, und die Frage wäre für den Kontakt
 * nur Lärm. Die leere Lage ist zugleich die Schranke gegen untergeschobene
 * Nachrichten in eine laufende Unterhaltung.
 */
export function canAskForHistory(canonicalRoomId: string): boolean {
  if (!canonicalRoomId.includes(":")) return false;
  if (!isPersistableRoom(canonicalRoomId)) return false;
  return loadHistory(canonicalRoomId).length === 0;
}

/**
 * Meine offene Anfrage in diesem Room — oder null. Räumt dabei selbst auf: nach
 * {@link RESTORE_TTL_MS} verschwindet sie. So bleibt kein toter Eintrag in der
 * Wieder-Online-Runde stehen, und die Lebensdauer steht an EINER Stelle.
 */
export function loadRestoreAsk(transportRoomId: string): OutgoingRestoreAsk | null {
  const ask = readJson<OutgoingRestoreAsk | null>(ASK_PREFIX + transportRoomId, null);
  if (!ask || typeof ask.requestId !== "string") return null;
  if (Date.now() - ask.askedAt > RESTORE_TTL_MS) {
    clearRestoreAsk(transportRoomId);
    return null;
  }
  return ask;
}

/**
 * Merkt die eigene Anfrage vor (das offene Zeitfenster, der Nachweis) und gibt
 * sie zurück. 4349b: the caller hands it to the delivery door (row
 * `history-restore-ask`), which parks it in the pot and sends it.
 */
export function noteRestoreAsk(transportRoomId: string, canonicalRoomId: string): OutgoingRestoreAsk {
  const ask: OutgoingRestoreAsk = {
    requestId: newRequestId(),
    canonicalRoomId,
    askedAt: Date.now(),
    pending: false,
  };
  writeJson(askKey(transportRoomId), ask);
  emitChanged(canonicalRoomId);
  return ask;
}

/** Anfrage vergessen (Fenster zu, Auftrag im Topf weg). */
export function clearRestoreAsk(transportRoomId: string): void {
  dropLocal(ASK_PREFIX + transportRoomId); // 2943: shelf too
  clearRestoreAskPending(transportRoomId);
}

/**
 * Abgelaufene Aufträge wegräumen. Nötig, weil die Wieder-Online-Runde
 * (`chats.ts` → `getRoomsWithPending`) nur schaut, OB ein Eintrag da ist — sie
 * kennt die Lebensdauer nicht. Ohne dieses Durchgehen zöge ein längst toter
 * Auftrag bei jedem Online-Werden wieder eine Verbindung hoch. Lesen genügt:
 * {@link loadRestoreAsk}/{@link loadRestoreGrant} räumen selbst auf.
 */
/** 2943 (I MED 1): the ask keys on disk AND on the shelf (full quota). */
function restoreOutboxKeys(): string[] {
  return listLocalKeys(ASK_PREFIX);
}

export function pruneRestoreOutbox(): void {
  for (const key of restoreOutboxKeys()) loadRestoreAsk(key.slice(ASK_PREFIX.length));
  for (const roomId of listRestoreGrantRooms()) loadRestoreGrant(roomId);
}

/**
 * Habe ich in diesem Chat gerade selbst um den Verlauf gebeten? Nur dann darf
 * ein Rückhol-Paket übernommen werden (Fälschungs-Schranke, siehe Kopf).
 * Gesucht wird über ALLE eigenen Anfragen: geantwortet werden darf auch von
 * einem anderen Gerät des Kontakts, dessen Transport-Room ein anderer ist.
 */
export function isRestoreAskOpen(canonicalRoomId: string, requestId?: string): boolean {
  for (const key of restoreOutboxKeys()) {
    if (!key.startsWith(ASK_PREFIX)) continue;
    // `loadRestoreAsk` liefert nur, was noch lebt (Fenster/Geduld) — die
    // Lebensdauer wird hier bewusst nicht ein zweites Mal gerechnet.
    const ask = loadRestoreAsk(key.slice(ASK_PREFIX.length));
    if (!ask || ask.canonicalRoomId !== canonicalRoomId) continue;
    if (requestId && ask.requestId !== requestId) continue;
    return true;
  }
  return false;
}

// ── Empfänger-Seite: die Frage im Chat ───────────────────────────────────────

function loadIncoming(): IncomingRestoreRequest[] {
  const list = readJson<IncomingRestoreRequest[]>(INCOMING_KEY, []);
  return Array.isArray(list) ? list.filter((r) => r && typeof r.roomId === "string") : [];
}

function saveIncoming(list: IncomingRestoreRequest[]): void {
  writeJson(INCOMING_KEY, list);
}

/**
 * Die offene Frage in diesem Chat (oder null). Räumt sich selbst weg, wenn es
 * nichts mehr zu geben gäbe — etwa weil der Verlauf inzwischen gelöscht oder der
 * Kontakt entfernt wurde. Eine Frage „darf ich deinen Verlauf haben?" über einem
 * leeren Chat wäre sonst eine Frage ohne Gegenstand.
 */
export function getIncomingRestoreRequest(canonicalRoomId: string): IncomingRestoreRequest | null {
  const req = loadIncoming().find((r) => r.roomId === canonicalRoomId) ?? null;
  if (!req) return null;
  if (loadHistory(canonicalRoomId).length === 0) {
    removeIncomingRestoreRequest(canonicalRoomId);
    return null;
  }
  return req;
}

function loadDeclined(): Record<string, number> {
  const map = readJson<Record<string, number>>(DECLINED_KEY, {});
  return map && typeof map === "object" ? map : {};
}

/** Läuft für diesen Chat noch die Ruhezeit nach einem Nein? */
function isInDeclineCooldown(canonicalRoomId: string): boolean {
  const at = loadDeclined()[canonicalRoomId] ?? 0;
  return at > 0 && Date.now() - at < DECLINE_COOLDOWN_MS;
}

/**
 * Ist der Absender jemand, mit dem ich überhaupt zu tun habe? Geprüft wird die
 * AUTHENTIFIZIERTE Gegenstelle (der Aufrufer reicht die Transport-Peer-ID
 * herein, nicht die im Paket behauptete). Ein Fremder stellt so gar nicht erst
 * eine Frage.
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
 * den Chat stellen. Gibt true zurück, wenn die Frage jetzt sichtbar ist.
 *
 * Still verworfen wird sie, wenn
 *  - der Absender kein bekannter Kontakt/kein verknüpftes Kind ist,
 *  - ich mit ihm gar keinen Verlauf habe (es gäbe nichts zu geben — dann wäre die
 *    Frage nur Lärm), oder
 *  - ich in diesem Chat gerade erst Nein gesagt habe (Ruhezeit).
 * In allen drei Fällen erfährt der Anfragende nichts — genau wie beim Nein.
 */
export function noteIncomingRestoreRequest(input: {
  requestId: string;
  canonicalRoomId: string;
  transportRoomId: string;
  fromDeviceId: string;
  fromName?: ShareableName;
}): boolean {
  const { requestId, canonicalRoomId, transportRoomId, fromDeviceId } = input;
  if (!requestId || !canonicalRoomId || !fromDeviceId) return false;
  if (!isKnownPeer(fromDeviceId)) return false;
  if (isInDeclineCooldown(canonicalRoomId)) return false;
  if (loadHistory(canonicalRoomId).length === 0) return false;

  const list = loadIncoming().filter((r) => r.roomId !== canonicalRoomId);
  const name = input.fromName?.trim();
  list.push({
    requestId,
    roomId: canonicalRoomId,
    transportRoomId,
    fromDeviceId,
    fromName: wireName(name && name !== fromDeviceId ? name : ""),
    receivedAt: Date.now(),
  });
  saveIncoming(list);
  emitChanged(canonicalRoomId);
  return true;
}

/** Die Frage aus dem Chat nehmen (nach Ja/Nein bzw. beim Chat-Löschen). */
export function removeIncomingRestoreRequest(canonicalRoomId: string): void {
  const before = loadIncoming();
  const after = before.filter((r) => r.roomId !== canonicalRoomId);
  if (after.length === before.length) return;
  saveIncoming(after);
  emitChanged(canonicalRoomId);
}

/**
 * „Nein" — die Frage verschwindet, es geht NICHTS zurück (der Anfragende erfährt
 * nichts) und derselbe Chat bleibt für die Ruhezeit still.
 */
export function declineRestoreRequest(canonicalRoomId: string): void {
  const declined = loadDeclined();
  declined[canonicalRoomId] = Date.now();
  writeJson(DECLINED_KEY, declined);
  removeIncomingRestoreRequest(canonicalRoomId);
}

/**
 * „Ja" — vermerkt die Erlaubnis für GENAU DIESE Anfrage und GENAU DIESEN Chat
 * (Outbox, damit der Verlauf auch dann ankommt, wenn der Anfragende gerade
 * offline ist) und nimmt die Frage aus dem Chat. Gibt den Auftrag zurück, den
 * der Aufrufer sofort abschickt.
 */
export function acceptRestoreRequest(canonicalRoomId: string): {
  grant: RestoreGrant;
  transportRoomId: string;
} | null {
  const req = getIncomingRestoreRequest(canonicalRoomId);
  if (!req) return null;
  const grant: RestoreGrant = {
    requestId: req.requestId,
    canonicalRoomId,
    grantedAt: Date.now(),
  };
  // 4349b: the caller hands the yes to the delivery door (row
  // `history-restore-grant`), which parks it in the pot towards the asking device.
  removeIncomingRestoreRequest(canonicalRoomId);
  return { grant, transportRoomId: req.transportRoomId };
}

/**
 * Mein noch nicht ausgeliefertes Ja — oder null. Auch dieses hat eine Grenze
 * ({@link RESTORE_TTL_MS}, dieselbe wie die Anfrage): Ein Ja gilt für DIESE
 * eine Anfrage. Käme das fragende Gerät erst in zwei Jahren wieder, bekäme ein
 * längst ersetztes Gerät plötzlich den ganzen Verlauf — eine Zustimmung, die der
 * Mensch damals zu einer ganz anderen Lage gegeben hat. Wer dann noch will,
 * fragt neu und wird neu gefragt.
 */
export function loadRestoreGrant(transportRoomId: string): RestoreGrant | null {
  // 4349b: the yes lies in the travelling pot, towards the asking device; its
  // chat is THIS device's conversation with that person.
  const grant = loadRestoreGrantPending(transportRoomId)[0];
  if (!grant || typeof grant.requestId !== "string") return null;
  if (Date.now() - grant.grantedAt > RESTORE_TTL_MS) {
    clearRestoreGrant(transportRoomId);
    return null;
  }
  const me = ownIdentityForRoom(transportRoomId)?.deviceId;
  return { requestId: grant.requestId, grantedAt: grant.grantedAt, canonicalRoomId: resolveCanonicalRoomId(transportRoomId, me) };
}

export function clearRestoreGrant(transportRoomId: string): void {
  dropLocal(GRANT_PREFIX + transportRoomId); // 2943: shelf too (an old key)
  clearRestoreGrantPending(transportRoomId);
}

/**
 * 4349b: the old outboxes into the pot — once, at start. An old yes
 * (`aregoland_history_restore_grant_<room>`) becomes the order towards that
 * room's device; an old ask still marked `pending` becomes the order of this
 * device's ask (its proof key stays). Laid without marks: the queue run gives
 * them their deadline and receipt id. A room this account cannot name stays.
 * Returns how many moved.
 */
export function migrateLegacyRestore(): number {
  let moved = 0;
  for (const key of listLocalKeys(GRANT_PREFIX)) {
    const roomId = key.slice(GRANT_PREFIX.length);
    if (!targetOfRoom(roomId)) continue;
    const old = readJson<RestoreGrant | null>(key, null);
    if (old && typeof old.requestId === "string" && Number.isFinite(old.grantedAt)
      && !writeRestoreGrantPending(roomId, [{ requestId: old.requestId, grantedAt: old.grantedAt }])) continue;
    dropLocal(key);
    moved++;
  }
  for (const key of listLocalKeys(ASK_PREFIX)) {
    const roomId = key.slice(ASK_PREFIX.length);
    const ask = loadRestoreAsk(roomId);
    const me = ownIdentityForRoom(roomId)?.deviceId;
    if (!ask?.pending || !me || !targetOfRoom(roomId)) continue;
    if (!writeRestoreAskPending(roomId, [{ requestId: ask.requestId, askedBy: me }])) continue;
    writeJson(askKey(roomId), { ...ask, pending: false });
    moved++;
  }
  return moved;
}


// ── Was übertragen wird ──────────────────────────────────────────────────────

/** Reist diese Nachricht mit? (siehe „WAS ZURÜCKKOMMT" im Kopf) */
function isTransferable(msg: StoredMessage): boolean {
  if (!msg || typeof msg.id !== "string" || !msg.id) return false;
  if (msg.type === "call") return false;               // pro Seite lokal protokolliert
  if (msg.mediaId || msg.fileData) return false;       // Bytes liegen im Medien-Speicher
  if (msg.type === "image" || msg.type === "audio" || msg.type === "file") return false;
  return true;
}

/** Nachricht für die Reise abspecken — nur, was drüben gebraucht wird. */
function toWire(msg: StoredMessage): StoredMessage {
  const wire: StoredMessage = {
    id: msg.id,
    text: typeof msg.text === "string" ? msg.text.slice(0, MAX_TEXT_LEN) : "",
    sender: msg.sender === "me" ? "me" : "them",
    timestamp: typeof msg.timestamp === "string" ? msg.timestamp : "",
    status: "sent",
    type: msg.type === "task_discussion_marker" ? "task_discussion_marker" : "text",
  };
  if (msg.isEdited) wire.isEdited = true;
  if (msg.replyTo?.id) {
    wire.replyTo = {
      id: String(msg.replyTo.id),
      text: String(msg.replyTo.text ?? "").slice(0, 400),
      sender: String(msg.replyTo.sender ?? ""),
    };
  }
  if (msg.relatedTaskId) {
    wire.relatedTaskId = String(msg.relatedTaskId);
    if (msg.relatedTaskTitle) wire.relatedTaskTitle = String(msg.relatedTaskTitle).slice(0, 200);
  }
  return wire;
}

/**
 * Der gemeinsame Verlauf dieses einen Chats, fertig für die Reise: nur
 * übertragbare Nachrichten, die jüngsten {@link RESTORE_MAX_MESSAGES}, in Pakete
 * geschnitten. Gesendet wird ausschließlich der HEUTIGE Stand des Gebenden —
 * was er gelöscht hat, steht hier nicht drin und bleibt drüben gelöscht.
 */
export function buildRestorePackets(canonicalRoomId: string): StoredMessage[][] {
  const all = loadHistory(canonicalRoomId).filter(isTransferable).map(toWire);
  return chunkMessages(all.slice(-RESTORE_MAX_MESSAGES));
}

/** Schneidet in Pakete — nach Anzahl UND nach Bytes (Datenkanal-Grenze). */
function chunkMessages(list: StoredMessage[]): StoredMessage[][] {
  const packets: StoredMessage[][] = [];
  let current: StoredMessage[] = [];
  let bytes = 0;
  for (const msg of list) {
    let size = 0;
    try {
      size = JSON.stringify(msg).length;
    } catch {
      continue; // nicht serialisierbar → nicht übertragbar
    }
    if (current.length > 0 && (current.length >= CHUNK_MAX_MESSAGES || bytes + size > CHUNK_MAX_BYTES)) {
      packets.push(current);
      current = [];
      bytes = 0;
    }
    current.push(msg);
    bytes += size;
  }
  if (current.length > 0) packets.push(current);
  return packets;
}

// ── Empfang beim Anfragenden ─────────────────────────────────────────────────

const ALLOWED_TYPES = new Set<StoredMessage["type"]>(["text", "task_discussion_marker"]);

/**
 * Ein fremdes Paket in eine saubere, lokale Nachricht überführen — mit
 * SEITENWECHSEL: Was beim Gebenden `me` war, bin drüben nicht ich.
 * Unbekannte Felder fallen weg; ein Fremd-Paket schreibt so nie etwas in den
 * Verlauf, das der Chat nicht kennt (kein `mediaId` auf fremde Bytes, keine
 * Anruf-Zeile, kein `fileBlob`).
 */
function fromWire(msg: StoredMessage): StoredMessage | null {
  if (!msg || typeof msg.id !== "string" || !msg.id) return null;
  const type = ALLOWED_TYPES.has(msg.type) ? msg.type : "text";
  const text = typeof msg.text === "string" ? msg.text.slice(0, MAX_TEXT_LEN) : "";
  const timestamp = typeof msg.timestamp === "string" ? msg.timestamp.slice(0, 40) : "";
  const local: StoredMessage = {
    id: msg.id.slice(0, 200),
    text,
    // Seitenwechsel — der Kern der Übertragung.
    sender: msg.sender === "me" ? "them" : "me",
    timestamp,
    status: "sent",
    type,
  };
  if (msg.isEdited) local.isEdited = true;
  if (msg.replyTo && typeof msg.replyTo.id === "string") {
    local.replyTo = {
      id: msg.replyTo.id.slice(0, 200),
      text: String(msg.replyTo.text ?? "").slice(0, 400),
      sender: String(msg.replyTo.sender ?? "").slice(0, 100),
    };
  }
  if (typeof msg.relatedTaskId === "string" && msg.relatedTaskId) {
    local.relatedTaskId = msg.relatedTaskId.slice(0, 200);
    if (typeof msg.relatedTaskTitle === "string") {
      local.relatedTaskTitle = msg.relatedTaskTitle.slice(0, 200);
    }
  }
  return local;
}

/**
 * Zwischenlager einer laufenden Rückholung. GANZ ODER GAR NICHT: die Pakete
 * werden hier gesammelt und erst geschrieben, wenn alle da sind.
 *
 * Zwei Gründe:
 *  1. Abbruch mittendrin (Netz weg) darf keinen halben Verlauf hinterlassen.
 *     Bricht es ab, bleibt der Chat unverändert leer; ein zweiter Versuch legt
 *     ein frisches Zwischenlager an und dupliziert nichts.
 *  2. Reihenfolge. Eine Chat-Nachricht trägt nur die Uhrzeit („14:32"), kein
 *     Datum — nach ihr lässt sich nichts sortieren, die REIHENFOLGE IM VERLAUF
 *     ist die einzige Zeitangabe. Schriebe man Paket für Paket ans Ende, stünde
 *     der zurückgeholte Verlauf hinter den paar Nachrichten, die zwischen Frage
 *     und Antwort eintrafen. Als Block eingesetzt steht er da, wo er hingehört:
 *     davor.
 */
const BUFFER_PREFIX = "aregoland_history_restore_buf_";
const bufferKey = localKeyFamily(BUFFER_PREFIX, {
  stays: "transport",
  why: "Zwischenlager eintreffender Rückhol-Pakete, bis alle da sind.",
});

interface RestoreBuffer {
  requestId: string;
  total: number;
  /** Paket-Index → Nachrichten. Objekt statt Array: JSON-Löcher bleiben sauber. */
  parts: Record<string, StoredMessage[]>;
}

function loadBuffer(canonicalRoomId: string): RestoreBuffer | null {
  const buf = readJson<RestoreBuffer | null>(BUFFER_PREFIX + canonicalRoomId, null);
  return buf && typeof buf.requestId === "string" && buf.parts ? buf : null;
}

function clearBuffer(canonicalRoomId: string): void {
  dropLocal(BUFFER_PREFIX + canonicalRoomId); // 2943: shelf too
}

/**
 * Ein eingetroffenes Rückhol-Paket annehmen. Solange noch Pakete fehlen, wandert
 * es nur ins Zwischenlager (Rückgabe 0); ist die Sendung vollständig, wird sie
 * als BLOCK VOR den vorhandenen Verlauf gesetzt und die Zahl der eingefügten
 * Nachrichten zurückgegeben.
 *
 * Der Aufrufer hat vorher {@link isRestoreAskOpen} geprüft — ungefragt
 * hereingereichter Verlauf darf gar nicht erst hier ankommen.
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
 * giver's order may clear; `false` while packets are missing or the packet was
 * not taken.
 */
export function stageRestorePacketFull(input: {
  canonicalRoomId: string;
  requestId: string;
  idx: number;
  total: number;
  messages: unknown;
}): { added: number; complete: boolean } {
  const none = { added: 0, complete: false };
  const { canonicalRoomId, requestId } = input;
  if (!isPersistableRoom(canonicalRoomId)) return none;
  const total = Number(input.total);
  const idx = Number(input.idx);
  if (!Number.isInteger(total) || total < 0 || total > MAX_PACKETS) return none;
  if (!Number.isInteger(idx) || idx < 0 || idx >= Math.max(total, 1)) return none;

  // „Nichts zu geben" (Ja erteilt, Verlauf leer): Fenster schließen, fertig.
  if (total === 0) {
    clearBuffer(canonicalRoomId);
    finishRestore(canonicalRoomId);
    return { added: 0, complete: true };
  }

  const existing = loadBuffer(canonicalRoomId);
  // Andere (neuere) Anfrage → frisch anfangen, Reste der alten fallen weg.
  const buf: RestoreBuffer =
    existing && existing.requestId === requestId && existing.total === total
      ? existing
      : { requestId, total, parts: {} };

  // 2943 (I MED 6): a packet holds what the sender puts in one (CHUNK_MAX_
  // MESSAGES), and the whole buffer never more than RESTORE_MAX_MESSAGES —
  // before, 200 packets × 200 messages × 8000 chars could pile up here and be
  // re-serialised with every packet.
  const messages = Array.isArray(input.messages) ? input.messages : [];
  let held = 0;
  for (const [k, part] of Object.entries(buf.parts)) if (k !== String(idx)) held += part.length;
  const room = Math.max(0, RESTORE_MAX_MESSAGES - held);
  buf.parts[String(idx)] = messages
    .slice(0, Math.min(CHUNK_MAX_MESSAGES, room))
    .map((raw) => fromWire(raw as StoredMessage))
    .filter((m): m is StoredMessage => m !== null);
  writeJson(bufferKey(canonicalRoomId), buf);

  for (let i = 0; i < total; i++) {
    if (!buf.parts[String(i)]) return none; // noch nicht vollständig
  }
  return { added: applyBuffer(canonicalRoomId, buf), complete: true };
}

/** Setzt die vollständige Sendung als Block vor den vorhandenen Verlauf. */
function applyBuffer(canonicalRoomId: string, buf: RestoreBuffer): number {
  const local = loadHistory(canonicalRoomId);
  const have = new Set(local.map((m) => m.id));
  const restored: StoredMessage[] = [];
  for (let i = 0; i < buf.total; i++) {
    for (const msg of buf.parts[String(i)] ?? []) {
      // Was schon lokal liegt, kommt nicht doppelt (Entdopplung wie beim
      // Geräte-Spiegel über die Nachrichten-Id).
      if (have.has(msg.id)) continue;
      have.add(msg.id);
      restored.push(msg);
    }
  }
  clearBuffer(canonicalRoomId);
  finishRestore(canonicalRoomId);
  if (restored.length === 0) return 0;
  // 1649: NICHT an die eigenen Geräte spiegeln. Der Spiegel trägt, was in dieser
  // Unterhaltung gerade GESCHIEHT; das hier ist ein ganzer alter Block vom
  // Kontakt, den dieses Gerät angefordert hat — bis zu RESTORE_MAX_MESSAGES
  // Nachrichten, die als ebenso viele Pakete auf die Leitung gingen und die
  // Änderungs-Historie der Geräte-Sync füllten. Ein Schwestergerät mit leerem
  // Verlauf holt sich seinen Stand über den eigenen Weg (Voll-Stand des
  // Spiegels oder eine eigene Rückhol-Frage).
  saveHistory(canonicalRoomId, [...restored.slice(-RESTORE_MAX_MESSAGES), ...local], { mirror: false });
  if (typeof window !== "undefined") {
    try {
      window.dispatchEvent(
        new CustomEvent("aregoland-chat-history-changed", { detail: { roomId: canonicalRoomId } }),
      );
    } catch {
      /* noop */
    }
  }
  return restored.length;
}

/** Die eigene Anfrage ist beantwortet — Fenster zu, Outbox leer. */
function finishRestore(canonicalRoomId: string): void {
  for (const key of restoreOutboxKeys()) {
    if (!key.startsWith(ASK_PREFIX)) continue;
    const roomId = key.slice(ASK_PREFIX.length);
    if (loadRestoreAsk(roomId)?.canonicalRoomId === canonicalRoomId) clearRestoreAsk(roomId);
  }
  emitChanged(canonicalRoomId);
}

/**
 * Beim Löschen eines Chats mit aufräumen: offene Frage, Nein-Notiz, eigene
 * Anfrage, erteiltes Ja und ein halbes Zwischenlager gehören zu diesem Chat.
 */
export function clearRestoreStateForRoom(canonicalRoomId: string): void {
  removeIncomingRestoreRequest(canonicalRoomId);
  clearBuffer(canonicalRoomId);
  const declined = loadDeclined();
  if (declined[canonicalRoomId]) {
    delete declined[canonicalRoomId];
    writeJson(DECLINED_KEY, declined);
  }
  for (const key of restoreOutboxKeys()) {
    const roomId = key.slice(ASK_PREFIX.length);
    if (loadRestoreAsk(roomId)?.canonicalRoomId === canonicalRoomId) clearRestoreAsk(roomId);
  }
  for (const roomId of listRestoreGrantRooms()) {
    if (loadRestoreGrant(roomId)?.canonicalRoomId === canonicalRoomId) clearRestoreGrant(roomId);
  }
}
