/** Persistente Chat-Liste + Nachrichtenverlauf — localStorage, kein Server.
 *
 * 3882c: the chat list `aregoland_chats`, the histories `aregoland_msg_<room>`,
 * the contact status and the „delete for both" marks run in the core (card 4,
 * `core/src/cards/people/chats.rs` and `history.rs`); the functions here are
 * adapters. What stays here: the clock label in the device's zone (the core
 * asks for it), the group and identity answers the core needs (handed in),
 * the history parse cache (3796), the receipt proof (`receipt-verdict.ts`),
 * the storage state's notes, the mirror's sending, the change events — and
 * whole, with their reason: the waiting texts (their record is the travelling
 * delivery queue, `delivery-queue.ts`, translated here from rooms to targets)
 * and the waiting files (IndexedDB, asynchronous, bytes the core's
 * synchronous store does not hold).
 */

import { clockStamp } from "@/app/lib/clock-format";
import { idbGetFiles, idbPutFiles, idbAllRoomIdsWithFiles } from './pending-file-store';
import { isMovedAwayGroupId } from '@/app/lib/group-move-log';
import { groupRemovedByMe } from '@/app/lib/group-removal';
import { readWireReply, type WireReply } from "@/app/lib/reply-quote";
import { deleteChatMedia } from '@/app/lib/chat-media';
import { clearContactHistory } from '@/app/lib/contact-delivery';
import { clearEditPending } from '@/app/lib/chat-signals';
import { noteChatStorageTrimmed, noteChatStorageUnsaved, clearChatStorageState } from '@/app/lib/chat-storage-state';
import { claimStoredYesIssuer, notYetFiled, type NotFiledVerdict } from '@/app/lib/receipt-verdict';
import { localKey, localKeyFamily, listLocalKeys, readLocal } from "@/app/lib/local-store";
import { onLargeTrouble } from "@/app/lib/vault/local-vault";
import {
  enqueueOrder, loadOrdersOf, noteAttempt, removeOrders, setOrderDeadlines, resendOrder,
  targetsWithOrders, updateOrder, isCircleOrder, type DeliveryOrder,
  targetOfRoom as queueTargetOfRoom, roomOfTarget, attemptsOf, loadOrders,
} from "@/app/lib/delivery-queue";
import { knownKind, tryingEndedFor } from "@/app/lib/delivery-pipeline";
import { chatSending, noteSendingParked } from "@/app/lib/sending-ledger";
import { getChatMediaBlob, putChatMedia, newChatMediaId, chatMediaKindOf } from '@/app/lib/chat-media';
import { sha256HexOfBlob } from '@/app/lib/sha256-stream';
import { loadIdentity } from "@/app/auth/identity";
import { ownIdentityForRoom } from "@/app/lib/identities/haus-identity";
import { furtherIdentityOfDevice } from "@/app/lib/identities/keys";
import { findIdentityContact } from "@/app/lib/identities/identity-contacts";
import { isHiddenConversation } from "@/app/lib/identities/hidden-identities";
import { cardsReady, CoreCard, CoreRefused, queryCard } from "@/app/lib/core/app-core";
import { peopleAct, peopleAsk, num } from "@/app/lib/core/people-core";
import { kreisIdentityId } from "@/app/lib/identities/kreis-identity";
import { listIdentities } from "@/app/lib/identities/registry";

// ── Chat-Liste ────────────────────────────────────────────────────────────────

export const CHATS_KEY = localKey("aregoland_chats", { travels: "pot", pot: "chat_message" });

export interface PersistedChat {
  /**
   * deviceId des Kontakts (oder Mock-ID). 3301 (H4c): a conversation of a
   * FURTHER own identity has `identityChatId(identityId, peer)` — the same on
   * every own device, never colliding with the page's conversation with the
   * same peer; its peer stands in `peerId`.
   */
  id: string;
  name: string;
  avatarUrl: string;
  isGroup: boolean;
  lastMessage: string;
  time: string;     // Anzeigeformat: "HH:MM"
  sortKey: number;  // Date.now() für Sortierung
  unreadCount: number;
  roomId: string;
  /** 3301 (H4c): the own further identity this conversation is under (absent = the page's). */
  identityId?: string;
  /** 3301 (H4c): the peer's device id of an identity conversation (`id` is not it there). */
  peerId?: string;
}

/** 3301 (H4c): the id of a further identity's conversation with `peerId`. */
export function identityChatId(identityId: string, peerId: string): string {
  return `${peerId}@${identityId}`;
}

/** 3301 (H4c): the peer of a 1:1 row — its `peerId` for an identity's conversation, else its id. */
export function chatPeerId(chat: Pick<PersistedChat, 'id' | 'peerId'>): string {
  return chat.peerId ?? chat.id;
}

/**
 * 3301 (H4c): a fresh row for a pair room of a FURTHER own identity, or null
 * when the room is the page's (or names no own identity). `name` is what the
 * caller knows of the peer (its identity contact, its handshake).
 */
export function identityChatRowFor(roomId: string, name = ''): PersistedChat | null {
  const me = ownIdentityForRoom(roomId);
  if (!me || me.deviceId === loadIdentity()?.deviceId) return null;
  const identityId = furtherIdentityOfDevice(me.deviceId);
  const parts = roomId.split(':');
  const peerId = parts.length === 2 && parts.includes(me.deviceId) ? parts.find((p) => p !== me.deviceId) : undefined;
  if (!identityId || !peerId) return null;
  return {
    id: identityChatId(identityId, peerId), peerId, identityId,
    name, avatarUrl: '', isGroup: false, lastMessage: '', time: '', sortKey: 0, unreadCount: 0, roomId,
  };
}

/**
 * Die Chat-Liste hat sich geändert — Vorschau, Sortierung oder Ungelesen-Zähler
 * (Forgejo #98). Wer die Liste zeigt, hört darauf und lädt neu.
 *
 * Vorher gab es dafür nur den React-Zähler `chatListVersion` in `App.tsx`, den
 * ausschließlich die Menschen-Liste bekam. Der Kreis stand daneben und merkte
 * nicht, dass in einer Gruppe etwas angekommen war, solange er offen war: die
 * Karte behielt ihren alten Stand, bis der Bildschirm neu aufgebaut wurde.
 */
export const CHATS_CHANGED_EVENT = 'aregoland-chats-changed';

export function notifyChatsChanged(): void {
  try {
    window.dispatchEvent(new CustomEvent(CHATS_CHANGED_EVENT));
  } catch { /* kein window (Test/Worker) */ }
}

export function loadPersistedChats(): PersistedChat[] {
  return JSON.parse(peopleAsk<string>("chats", { q: "list" })) as PersistedChat[];
}

/**
 * Returns `false` only when the list did not land in the key store (2117) — a
 * caller that removes something on the strength of this call has to know. A
 * chat that is deliberately turned away (moved or removed group) counts as
 * done: there is nothing to keep for it.
 *
 * 1414/1599: a moved-away or removed group gets no row; 3301 (H5c): a group
 * row carries the own identity the group knows; 2831i: the change event, the
 * Kreis reads its groups from this list. The rules are the core's; the group
 * answers go in.
 */
export function savePersistedChat(chat: PersistedChat): boolean {
  const r = peopleAct<{ stored: boolean; changed: boolean }>("chats", {
    op: "save",
    chat: JSON.stringify(chat),
    keys: Object.keys(chat),
    moved: isMovedAwayGroupId(chat.id),
    removed: groupRemovedByMe(chat.id),
    tag: chat.isGroup && !chat.identityId ? kreisIdentityId(chat.id) : null,
  });
  if (r.changed) notifyChatsChanged();
  return r.stored;
}

/**
 * The clock label the core asks for (`{need}`) — `clockStamp` in this
 * device's zone — and the action asked again with it.
 */
function withLabel<T>(part: "chats", action: Record<string, unknown>): T {
  const r = peopleAct<T & { need?: unknown; needText?: string }>(part, action);
  if (r && typeof r === "object" && "needText" in r) {
    const at = Number(r.needText);
    return peopleAct<T>(part, { ...action, labelAt: num(at), label: clockStamp(at) });
  }
  return r;
}

/*
 * 2098y — die fehlende Zeile zu einem Kontakt, der schon hier steht: nach der
 * Geräte-Kopplung reist der Verlauf, die Zeile nicht; die nächste Nachricht
 * legt sie an — nur für einen Kontakt, der lokal schon steht (der Spiegel
 * erfindet keine Kontakte). The rule is the core's (`rowForKnownContact`).
 */

/**
 * `at` — the moment the newest message stands for (its stored `at`: a contact's
 * send time, clamped by `message-time.ts`). The row shows that time instead of
 * the arrival, and sorts by it; it never moves back behind the row's own last
 * moment, so a late message cannot push its chat below where it stood. Without
 * `at` the row takes this device's now, as before.
 */
export function updateChatLastMessage(id: string, text: string, at?: number): void {
  const r = withLabel<{ changed?: boolean }>("chats", {
    op: "update", id, text: JSON.stringify(text), at: at === undefined ? undefined : num(at), me: myId(), now: Date.now(),
  });
  if (r.changed) notifyChatsChanged();
}

/** 7097: does this message stand in its chat with a newer one behind it? Then the row's preview is not its own. */
export function isOlderInHistory(roomId: string, messageId: string): boolean {
  const history = loadHistory(roomId);
  return history.at(-1)?.id !== messageId && history.some((m) => m.id === messageId);
}

/** My device id (card 2), as the core takes it. */
function myId(): string | null {
  return loadIdentity()?.deviceId ?? null;
}

/**
 * Der Gegenüber eines gespiegelten Raums — die Zeile dazu, falls er als Kontakt
 * hier steht. NUR für einen 1:1-Raum: einen Gruppen-Raum aus dem Raum-Namen zu
 * erschließen ginge nicht, und Gruppen-Zeilen entstehen ohnehin über ihre eigenen
 * Wege (Einladung, Anlegen, Beitritt).
 *
 * Steht einmal hier, weil beide Spiegel-Wege ({@link applyMirroredChatPreview},
 * {@link applyBackfilledChatPreview}) dieselbe Grenze ziehen müssen — zwei
 * Abschriften derselben Ableitung liefen auseinander, und dann gälte keine.
 */
function mirrorRowIn(roomId: string, identityId?: string): { identity?: string | null } {
  // 3301 (H4c): a room of a further own identity gets its row only for a peer
  // that is that identity's contact — the same rule as below, its own list.
  const identityRow = identityChatRowFor(roomId);
  if (identityRow) {
    const contact = findIdentityContact(identityRow.identityId!, identityRow.peerId!);
    return { identity: contact ? JSON.stringify({ ...identityRow, name: contact.displayName }) : null };
  }
  // 3301 (H5g): a profile's conversation that travelled to a device without
  // its keys — its row all the same (read here, sent from where its keys are).
  if (identityId) {
    const own = new Set(listIdentities().find((r) => r.id === identityId)?.deviceIds ?? []);
    const peerId = roomId.split(":").find((side) => !own.has(side));
    const contact = peerId ? findIdentityContact(identityId, peerId) : null;
    if (!peerId || !contact) return { identity: null };
    return {
      identity: JSON.stringify({
        id: identityChatId(identityId, peerId), peerId, identityId,
        name: contact.displayName, avatarUrl: '', isGroup: false, lastMessage: '', time: '', sortKey: 0, unreadCount: 0, roomId,
      }),
    };
  }
  // The page's row for a 1:1 room whose other side is a contact here: the core.
  return {};
}

/**
 * **2098au — die Zeile entsteht auch beim NACHLADEN, nicht erst bei der nächsten
 * Nachricht.**
 *
 * Der Spiegel lief bis hierher nur LIVE in die Vorschau
 * ({@link applyMirroredChatPreview}); der nachgeladene Voll-/Delta-Stand ging
 * ausdrücklich daran vorbei, „alte Unterhaltungen springen sonst nach oben".
 *
 * Dieser Grund stimmt für eine Zeile, die es GIBT — und erreicht genau den Fall
 * nicht, um den es hier geht: **eine Zeile, die fehlt, kann nicht springen.**
 * Gemessen (Tester, 2098au) genau nach dem Weg zurück: Kontakt da, Nachricht da,
 * auf den eigenen Paar-Raum umgeschlüsselt — und in Menschen steht „—", bis
 * dieser Mensch zufällig wieder schreibt. Das ist der erste Bildschirm nach dem
 * Weg zurück.
 *
 * Warum dabei trotzdem nichts springt, und zwar nicht aus Vorsicht, sondern
 * gerechnet: die Zeit kommt aus der NACHRICHT, nicht aus `Date.now()`. Eine neu
 * entstandene Zeile landet damit dort, wo sie chronologisch hingehört. Und eine
 * BESTEHENDE Zeile wird nur angefasst, wenn die nachgeladene Nachricht wirklich
 * jünger ist als ihr Stand — was beim Nachladen praktisch nie zutrifft, weil der
 * Stand einer bestehenden Zeile die Ankunftszeit trägt. Der alte Grund bleibt
 * also in Kraft, er gilt nur nicht mehr für das Nichts.
 *
 * Der Ungelesen-Zähler bleibt unberührt (wie beim Live-Spiegel): nachgeladene
 * Geschichte ist nichts Neues, was jemand noch lesen müsste.
 */
export function applyBackfilledChatPreview(roomId: string, text: string, at: number, identityId?: string): void {
  const r = withLabel<{ changed?: boolean }>("chats", {
    op: "backfilled", room: roomId, text: JSON.stringify(text), at: num(at), me: myId(), ...mirrorRowIn(roomId, identityId),
  });
  if (r.changed) notifyChatsChanged();
}

/**
 * Multi-Device (506, Phase 4c): aktualisiert Vorschau-Text + Sortierung eines
 * Chats aus einem GESPIEGELTEN Eintrag eines eigenen Geräts. Anders als
 * {@link updateChatLastMessage} (Sender-Sicht) wird der Ungelesen-Zähler NICHT
 * angefasst — der reguläre Empfangspfad (use-p2p-handlers) verwaltet ihn; der
 * Spiegel würde ihn sonst doppelt zählen, wenn dieselbe Nachricht auch direkt per
 * Fan-out (Phase 4b) ankam. Existiert kein Chat-Eintrag, passiert nichts (der
 * Spiegel legt keine Chats an — die Kontaktliste synct über ihren eigenen Kanal).
 */
export function applyMirroredChatPreview(roomId: string, text: string, identityId?: string): void {
  const r = withLabel<{ changed?: boolean }>("chats", {
    op: "mirrored", room: roomId, text: JSON.stringify(text), me: myId(), now: Date.now(), ...mirrorRowIn(roomId, identityId),
  });
  if (r.changed) notifyChatsChanged();
}

/** Ungelesene Nachrichten um 1 erhöhen (ohne lastMessage zu ändern) */
export function incrementChatUnread(id: string): void {
  if (peopleAct<{ changed: boolean }>("chats", { op: "unread", id }).changed) notifyChatsChanged();
}

/**
 * 3495j: who hears that a chat was opened here — `chat-read-sync.ts` sends its
 * read mark to the own devices. Set from there, so this file stays below it.
 */
let chatReadListener: ((id: string) => void) | null = null;
/**
 * 3833: chats opened before the listener stands. It is set only once the
 * device sync is up (`BackgroundPiece`); a chat opened in the seconds after a
 * start would otherwise never send its mark. Handed over when it is set.
 */
const readsBeforeListener = new Set<string>();

/** Meldet den Lese-Hörer an (nur `chat-read-sync.ts`). */
export function setChatReadListener(listener: ((id: string) => void) | null): void {
  chatReadListener = listener;
  if (!listener) return;
  const early = [...readsBeforeListener];
  readsBeforeListener.clear();
  for (const id of early) {
    try { listener(id); } catch { /* one chat must not stop the others */ }
  }
}

/** Ungelesene Nachrichten auf 0 setzen (Chat wurde geöffnet) */
export function clearChatUnread(id: string): void {
  // 3495j: also with nothing unread here — another own device may still show it.
  if (chatReadListener) {
    try { chatReadListener(id); } catch { /* the mark must not stop the clearing */ }
  } else if (id) {
    readsBeforeListener.add(id);
  }
  if (peopleAct<{ changed: boolean }>("chats", { op: "clear", id }).changed) notifyChatsChanged();
}

/**
 * 3495j: Read on another own device — at most `count` stay unread (the
 * contact's messages after the reader's newest). Never raises the count.
 */
export function lowerChatUnread(id: string, count: number): void {
  if (peopleAct<{ changed: boolean }>("chats", { op: "lower", id, count: num(count) }).changed) notifyChatsChanged();
}

/** Summe aller ungelesenen Nachrichten über alle Chats */
export function getTotalUnread(): number {
  // NUR 1:1 (Aras 1039e): Gruppen stehen nicht mehr in der Menschen-Liste, also
  // darf ihr Zähler auch nicht an der Menschen-Kachel hängen — er meldete sonst
  // Nachrichten, die unter Menschen gar nicht auffindbar sind. Die Gruppen zählt
  // {@link getGroupUnread} an der Kreis-Kachel.
  // 3301 (H5b): nor a hidden identity's — the tile counts what the list shows.
  const rows: unknown = loadPersistedChats();
  const hidden = Array.isArray(rows)
    ? rows.flatMap((c, i) => (c && isHiddenConversation(c as PersistedChat) ? [i] : []))
    : [];
  return JSON.parse(peopleAsk<string>("chats", { q: "total", hidden })) as number;
}

/**
 * Summe der ungelesenen Nachrichten über die GRUPPEN-Chats (Forgejo #98) — der
 * Zähler an der Kreis-Kachel. Seit Gruppen nur noch im Kreis leben (1039h) sind
 * die beiden Zähler trennscharf: hier die Gruppen, an der Menschen-Kachel die
 * 1:1-Chats ({@link getTotalUnread}). Zusammen ergeben sie wieder alles.
 *
 * 3642x: the count is card 11's (the Kreis tile, 11.1) and runs in the core's
 * cards module (`core/src/cards/circle/tile.rs`). While that module loads the
 * answer is `null` — the tile then shows no number rather than a wrong one
 * (card 0.134.5); App.tsx asks again once it stands. Which rows a hidden
 * identity owns is the identities card's rule, read here and handed in.
 */
export function getGroupUnread(): number | null {
  if (!cardsReady()) return null;
  // 3301 (H5c): nor a hidden identity's group — it is not in the Kreis list.
  const rows: unknown = loadPersistedChats();
  const hiddenAt = Array.isArray(rows)
    ? rows.flatMap((c, i) => (c && (c as PersistedChat).isGroup && isHiddenConversation(c as PersistedChat) ? [i] : []))
    : [];
  let answer: { sum?: number; nonFinite?: string };
  try {
    answer = queryCard(CoreCard.Circle, { tile: { q: "unread", hiddenAt } });
  } catch (err) {
    // `reduce` over something that is no list, or a row that is `null`.
    if (err instanceof CoreRefused && err.rule === "kreis-tile-type-error") throw new TypeError("getGroupUnread: the chat list cannot be counted");
    throw err;
  }
  return answer.nonFinite !== undefined ? Number(answer.nonFinite) : (answer.sum as number);
}

// ── Nachrichtenverlauf ────────────────────────────────────────────────────────

const HISTORY_PREFIX = 'aregoland_msg_';
// Declared here for the door list (card 0.78); the core names the keys itself.
const historyKey = localKeyFamily(HISTORY_PREFIX, { travels: "pot", pot: "chat_message" });
void historyKey;
/**
 * 7123: the histories lie in the vault's large home (IndexedDB), whose answer
 * comes after `saveHistory` has returned. When neither home took one, the note
 * above that chat says so, until it is kept.
 */
onLargeTrouble((name, kept) => {
  if (!name.startsWith(HISTORY_PREFIX)) return;
  const roomId = name.slice(HISTORY_PREFIX.length);
  if (kept) clearChatStorageState(roomId);
  else noteChatStorageUnsaved(roomId);
});
const MAX_MESSAGES = 500;

/**
 * Ein speicherbarer Room ist entweder eine 1:1-Pair-Room (`id1:id2`) oder
 * ein Gruppen-Raum — was das ist, entscheidet die zentrale Weiche
 * (der Kern, `people/chats.rs` wie `room-id.ts`: `group-…`, `fg-…`, `gb-…`). Mock-/Ein-Wort-IDs werden weiterhin
 * nicht persistiert — das hält Demo-Daten aus dem lokalen History-Topf.
 */
function isStorableRoom(roomId: string): boolean {
  return peopleAsk<boolean>("history", { q: "storable", room: roomId });
}

/** Gespeicherte Nachricht — identisch mit dem Message-Interface in ChatScreen */
export interface StoredMessage {
  id: string;
  text: string;
  sender: 'me' | 'them';
  timestamp: string;
  /**
   * The moment `timestamp` stands for, in ms epoch — own messages: when they
   * were sent; a contact's text: the sender's send time, clamped
   * (`message-time.ts`), else the arrival. It goes out with the text (`at` in
   * the `msg` packet) and is the floor for the next received message's time.
   * Missing on entries written before it existed.
   */
  at?: number;
  status: 'sent' | 'delivered' | 'read' | 'pending';
  type: 'text' | 'image' | 'audio' | 'file' | 'task_discussion_marker' | 'call';
  replyTo?: { id: string; text: string; sender: string };
  isEdited?: boolean;
  /**
   * 7137: when the text was corrected here (ms) — the newer correction wins
   * between the own devices. Missing on corrections from before.
   */
  editedAt?: number;
  /**
   * Verweis auf die Bytes im Medien-Speicher (`chat-media.ts`, IndexedDB) —
   * der Normalfall für Bilder, Videos, Sprachnachrichten und Anhänge.
   *
   * Die Bytes stecken NICHT mehr in der Nachricht: ein einziges Foto konnte den
   * ~5-MB-localStorage sonst allein füllen, und `saveHistory` scheiterte still
   * am Quota. Ausgelagert wird an der Speicher-Grenze (`externalizeMedia`),
   * nicht im Wire-Format — was über die Leitung geht, trägt weiter `fileData`.
   */
  mediaId?: string;
  /**
   * Base64-/DataURL-Daten inline. Nur noch zwei Fälle: (1) Nachrichten aus der
   * Zeit vor der Trennung, die die Migration noch nicht angefasst hat, und
   * (2) der Notfall, dass der Medien-Speicher beim Ablegen scheitert. Beim
   * Anzeigen deckt `resolveMediaUrl` beide Formen ab — direkt lesen sollte das
   * Feld niemand mehr.
   */
  fileData?: string;
  /**
   * 879: Rohe Bytes einer GROSSEN Datei — nur auf dem Weg zwischen Empfang und
   * Medien-Speicher. Wird NIE gespeichert: `externalizeMedia` legt den Blob ab
   * und ersetzt ihn durch die `mediaId`. Eine große Datei als
   * DataURL-Zeichenkette zu führen wäre genau die Grenze, die hier fällt (eine
   * JS-Zeichenkette fasst rund 512 MB).
   */
  fileBlob?: Blob;
  /** Original-Dateiname */
  fileName?: string;
  /** MIME-Type */
  fileMime?: string;
  /**
   * Container-Bubble-Diskussions-Marker (1155d). Wenn gesetzt, ist diese
   * Nachricht ein Kommentar zu einer Aufgabe oder Liste — wird im normalen
   * Chat-Verlauf als „📋"-Pille mit Sprung-Funktion gerendert (statt als
   * normale Text-Bubble) und parallel im Mini-Chat der Container-Bubble
   * gelistet. `relatedTaskTitle` wird beim Senden gestempelt, damit die
   * Pille auch dann eine sprechende Bezeichnung trägt, wenn der Container
   * später umbenannt oder gelöscht wird.
   */
  relatedTaskId?: string;
  relatedTaskTitle?: string;
  /**
   * Anzeige-Label des Senders (1188 — Gruppen). In 1:1-Chats redundant
   * (Name steht im Chat-Header), bei Gruppen-Nachrichten essenziell:
   * der ChatScreen zeigt es über der Bubble von `them`-Nachrichten.
   */
  senderLabel?: string;
  /** Optional: Aregoland-ID des Senders bei Gruppen-Nachrichten. */
  senderDeviceId?: string;
  /**
   * Anruf-Verlaufseintrag im Chat (440ae). Gesetzt bei `type === 'call'`.
   * Ein Anruf-Ereignis ist rein LOKAL — es wird nie über P2P verschickt,
   * jede Seite protokolliert ihren eigenen Anruf aus ihrer Sicht. Wird als
   * zentrierte Anruf-Zeile im Chat-Verlauf gerendert (wie eine normale
   * Telefon-Anrufliste), parallel zum Anruf-Log (`calls.ts`) für die
   * Menschen-Liste.
   */
  callMediaType?: 'audio' | 'video';
  callDirection?: 'incoming' | 'outgoing' | 'missed';
  /** Gesprächsdauer in Sekunden; null bei verpasst / keine Antwort. */
  callDurationSeconds?: number | null;
  /**
   * 1827: this text is a request to call back („Um Rückruf bitten",
   * `callback-request.ts`) — shown as a pill, open until a call line closes it.
   */
  callbackRequest?: boolean;
}

/**
 * 3796: the last parsed text of the most recently read histories. A history is
 * read many times per message — the receive path alone four times, the test
 * world's waits on every chat change — and safari-mac parsed one conversation
 * of ~90k characters 580–720 times in its start minute (52–65 M characters,
 * the page blocked up to 76 %). The key is still read every time, so a write
 * by any hand, another tab or the shelf is seen: only an unchanged text is
 * not parsed again.
 */
const HISTORY_PARSED_KEEP = 8;
const parsedHistories = new Map<string, { raw: string; messages: StoredMessage[] }>();

/**
 * Lädt den Nachrichtenverlauf eines speicherbaren Rooms (1:1-Pair oder
 * Gruppen-Room). The reading is the core's; this keeps the parse cache on the
 * raw text (3796) — the key is read every time, so a write by any hand, another
 * tab or the shelf is seen: only an unchanged text is not asked again.
 */
export function loadHistory(roomId: string): StoredMessage[] {
  if (!isStorableRoom(roomId)) return [];
  const raw = readLocal(HISTORY_PREFIX + roomId);
  if (raw === null) return [];
  let hit = parsedHistories.get(roomId);
  if (hit?.raw === raw) {
    // Newest last, so the oldest falls out first.
    parsedHistories.delete(roomId);
  } else {
    hit = { raw, messages: JSON.parse(peopleAsk<string>("history", { q: "load", room: roomId })) as StoredMessage[] };
    if (parsedHistories.size >= HISTORY_PARSED_KEEP) parsedHistories.delete(parsedHistories.keys().next().value!);
  }
  parsedHistories.set(roomId, hit);
  // Copies: callers change the entries they get (status, text) and the list.
  // 4340: a status change still waiting to be written is read at once.
  const waiting = waitingStatuses.get(roomId);
  return hit.messages.map((m) => {
    const status = waiting?.get(m.id);
    return status !== undefined ? { ...m, status } : { ...m };
  });
}

/** Räume, für die schon vor inline-Medien gewarnt wurde — einmal je Sitzung genügt. */
const inlineMediaWarnedRooms = new Set<string>();

/*
 * The trim search on a full store — the largest newest rest that still fits,
 * searched by halving, because every message dropped is gone for good (no
 * server brings it back) — is the core's (`people/history.rs`).
 */

/**
 * Der Geräte-Spiegel, wie er sich hier anmeldet (`chat-mirror-sync.ts` →
 * `initChatMirrorSync`). Gerufen für JEDE Nachricht, die durch
 * {@link saveHistory} NEU in einen Verlauf kommt.
 *
 * Warum am Speicher-Punkt und nicht bei jedem Bildschirm: Das Spiegeln hing
 * bis 1649 an EINEM Effekt im `ChatScreen`. Jeder andere Schreiber musste
 * daran denken — und vier haben es nicht getan (gemessen am Baum, `grep -i
 * mirror` je Datei): der Mini-Chat der Alltag-Blase (`MiniChat.tsx`), der
 * Ablehnungs-Text aus der Aufgaben-Freigabe (`DayView.tsx`), die Absage mit
 * Text beim eingehenden Anruf (`App.tsx`) und der Gruppen-Zweig des
 * `ChatScreen` selbst, den ein `isPairRoom`-Riegel aussperrte. Ein fünfter
 * Riegel an der fünften Stelle wäre die falsche Reparatur (**A20**); hier
 * kommt kein Verlauf-Eintrag mehr vorbei, ohne dass der Spiegel ihn sieht
 * (**S12**: unmöglich statt verboten).
 *
 * Die Gegenrichtung — ein Schreiber, der NICHT spiegeln darf — sagt es
 * ausdrücklich (`{ mirror: false }`). Die Schieflage ist Absicht: wer das
 * Absagen vergisst, erzeugt ein doppeltes Paket, das drüben an der
 * Entdopplung stirbt; wer das Spiegeln vergisst, verliert die Nachricht für
 * das andere Gerät dauerhaft.
 */
type HistoryMirror = (roomId: string, message: StoredMessage) => void;

let historyMirror: HistoryMirror | null = null;

/**
 * Meldet den Geräte-Spiegel an (nur `chat-mirror-sync.ts`). Returns the one that stood before:
 * a test run holds it for its made-up conversation and puts it back (4477vq).
 */
export function setHistoryMirror(mirror: HistoryMirror | null): HistoryMirror | null {
  const before = historyMirror;
  historyMirror = mirror;
  return before;
}

/**
 * Was ein Schreibvorgang in den Verlauf WIRKLICH hinterlassen hat (2013).
 *
 * Bis 2013 gab {@link saveHistory} `void` zurück und war nur nach innen
 * ehrlich: der volle Speicher stand als Hinweis über dem Chat, der Aufrufer
 * erfuhr nichts und fiel auf sein `FILED` durch. Der Absender bekam die
 * Quittung, räumte seine Warteschlange — und die Nachricht lag nirgends mehr
 * (gemessen am Draht, 1976b). Jetzt fragt man den Schreibvorgang, statt ihn
 * anzunehmen: `holds` sagt für eine Kennung, ob sie nach DIESEM Schreiben im
 * Speicher steht. Das deckt jeden Weg ins Nichts gleich ab — ein Raum, den
 * `isStorableRoom` ablehnt, ein Kontingent, das auch gekürzt nichts mehr fasst,
 * und ein Kürzen, das gerade die neue Nachricht verworfen hat.
 */
export interface HistoryWrite {
  /**
   * `written` = alles steht; `trimmed` = nur der jüngste Teil steht;
   * `unsaved` = nichts steht (Kontingent); `not-storable` = dieser Raum wird
   * nicht gespeichert (oder es gab nichts zu schreiben).
   */
  readonly outcome: 'written' | 'trimmed' | 'unsaved' | 'not-storable';
  /** Der Verlauf, in den geschrieben wurde. */
  readonly roomId: string;
  /** Steht diese Nachricht nach diesem Schreiben im Verlauf? */
  holds(messageId: string): boolean;
}

/**
 * 2013o: Nur ein Schreibvorgang, den {@link saveHistory} selbst gemeldet hat,
 * zählt — ein von Hand gebautes `{ holds: () => true }` ist kein Beleg, und
 * {@link receiptFromWrite} stellt dafür kein Ja aus.
 */
const realWrites = new WeakSet<HistoryWrite>();

function historyWrite(roomId: string, outcome: HistoryWrite['outcome'], held: readonly unknown[]): HistoryWrite {
  const ids = new Set(held);
  const write: HistoryWrite = Object.freeze({ outcome, roomId, holds: (id: string) => ids.has(id) });
  realWrites.add(write);
  return write;
}

/**
 * Das Urteil eines Empfangs-Zweigs, dessen Paket im Verlauf landet — und dessen
 * `yes` darum nur der Verlauf selbst ausstellen kann (2013, **S12**).
 *
 * Das `yes` trägt eine Marke, die außerhalb dieser Datei nicht zu nennen ist:
 * ein Zweig mit diesem Rückgabetyp kann `FILED` nicht zurückgeben, er übersetzt
 * nicht. Er MUSS die Antwort des Schreibvorgangs ({@link receiptFromWrite})
 * oder den Blick in den Verlauf ({@link receiptFromHistory}) durchreichen.
 * Dieselbe Linie wie beim Geräte-Spiegel in {@link saveHistory}: behauptet wird
 * nur, was wirklich geschrieben wurde (**P16**). Die Gegenrichtung gilt genauso
 * — steht die Nachricht, geht die Quittung; ein unnötiges Nachsenden schickte
 * bei einer Kreis-Datei das ganze Foto noch einmal, je Mitglied.
 *
 * `never`/`not-yet` bleiben frei: sie behaupten keine Ablage.
 */
declare const historyProof: unique symbol;
export type HistoryVerdict =
  | { readonly filed: 'yes'; readonly [historyProof]: true }
  | NotFiledVerdict;

/** Die Antwort des Schreibvorgangs als Quittungs-Urteil für `messageId`. */
export function receiptFromWrite(write: HistoryWrite, messageId: string): HistoryVerdict {
  if (!realWrites.has(write)) return notYetFiled(HISTORY_NOT_STORED_WHY.forged);
  if (write.holds(messageId)) return stored(write.roomId, messageId);
  return notYetFiled(HISTORY_NOT_STORED_WHY[write.outcome]);
}

/**
 * Für den Zweig, der schon vor dem Schreiben eine Kennung im Verlauf findet
 * (das Doppel): nicht „das habe ich eben gesehen", sondern noch einmal der
 * Speicher gefragt.
 */
export function receiptFromHistory(roomId: string, messageId: string): HistoryVerdict {
  return peopleAsk<boolean>("history", { q: "has", room: roomId, id: JSON.stringify(messageId) ?? "null" })
    ? stored(roomId, messageId)
    : notYetFiled(HISTORY_NOT_STORED_WHY.gone);
}

/** 7137: asks the deletion notes (`chat-removals.ts`, which stands above this file). */
let deletedCheck: ((roomId: string, messageId: string, author?: string) => boolean) | null = null;
export function setDeletedMessageCheck(check: (roomId: string, messageId: string, author?: string) => boolean): void {
  deletedCheck = check;
}

/**
 * 7137: a message that was deleted here or on another own device arrives again
 * (the mailbox, a resend). It was filed once and is gone on purpose: the sender
 * gets its yes and stops. `null` = not deleted, the arrival goes on.
 */
export function receiptFromDeletion(roomId: string, messageId: string, author?: string): HistoryVerdict | null {
  return deletedCheck?.(roomId, messageId, author) ? stored(roomId, messageId) : null;
}

/**
 * Der Aussteller des Speicher-Ja — gehört diesem Modul, geholt beim Laden
 * (`receipt-verdict.ts`, 2013). Jedes `yes` ist ein frisches, registriertes
 * Objekt; `settleStoredReceipt` lässt nur solche als Quittung durch.
 */
const storedYes = claimStoredYesIssuer();
if (import.meta.hot) import.meta.hot.dispose(() => storedYes.release());
const stored = (roomId: string, messageId: string): HistoryVerdict => storedYes.yes(roomId, messageId) as HistoryVerdict;

const HISTORY_NOT_STORED_WHY: Record<HistoryWrite['outcome'] | 'gone' | 'forged', string> = {
  written:
    `Der Verlauf ist geschrieben, diese Nachricht aber nicht darin: sie fiel aus den jüngsten ${MAX_MESSAGES} heraus. Im Zweifel bleibt sie beim Absender liegen (**P16**).`,
  trimmed:
    'Der Verlauf ist voll: gekürzt passte nur ein Teil, und diese Nachricht war nicht dabei. Der Speicher kann wieder frei werden — darum keine Quittung, die Nachricht soll wiederkommen (**P16**).',
  unsaved:
    'Der Verlauf ist voll: nicht einmal diese Nachricht allein passte hinein. Der Speicher kann wieder frei werden — darum keine Quittung, die Nachricht soll wiederkommen (**P16**).',
  'not-storable':
    'Diesen Raum speichert dieses Gerät nicht (`isStorableRoom`), die Nachricht liegt hier also nirgends. Im Zweifel bleibt sie beim Absender liegen (**P16**).',
  forged:
    'Dieser „Schreibvorgang" stammt nicht von `saveHistory` — ein von Hand gebauter Beleg beweist keine Ablage. Im Zweifel bleibt die Nachricht beim Absender liegen (**P16**).',
  gone:
    'Die Kennung stand eben noch im Verlauf, jetzt nicht mehr (gleichzeitig gekürzt oder gelöscht). Im Zweifel bleibt die Nachricht beim Absender liegen (**P16**).',
};

/**
 * Speichert bis zu MAX_MESSAGES Nachrichten pro Room — quota-sicher.
 *
 * Der Schreibvorgang ist alles-oder-nichts pro Raum-Schlüssel: reißt das
 * localStorage-Kontingent (~5 MB, geteilt mit dem ganzen Origin), wirft
 * `setItem`. Ungefangen war das je nach Aufrufer verschieden schlimm — im
 * Sende-Pfad flog es bis in die `AppErrorBoundary` (Vollbild-Absturz), im
 * P2P-Empfang (außerhalb von React, ohne Fangnetz) verschwand die Nachricht
 * spurlos. Und danach scheiterte JEDER weitere Schreibversuch dieses Raums,
 * auch reiner Text: der Chat nahm gar nichts mehr an.
 *
 * Darum wie beim Anruf-Log (`calls.ts`): kürzen und erneut versuchen, statt zu
 * werfen. Anders als dort NICHT still — ein Chat-Verlauf liegt nur hier, den
 * holt kein Server zurück (eiserne Regel). Verschwindet etwas, muss der Nutzer
 * es erfahren, sonst merkt er den Verlust erst, wenn er die Nachricht sucht.
 *
 * Seit die Medien im Medien-Speicher liegen (`chat-media.ts`) ist das der
 * Notfall und nicht mehr der Normalfall: es trifft noch Verläufe aus der Zeit
 * davor, den Fall „Medien-Speicher nicht verfügbar" (dann bleiben die Bytes
 * inline) und einen von anderer Stelle vollgeschriebenen Origin.
 *
 * Gibt zurück, was wirklich steht ({@link HistoryWrite}) — ein Empfangs-Zweig
 * leitet seine Quittung daraus ab ({@link receiptFromWrite}), nie aus der
 * Annahme, der Aufruf habe geklappt.
 */
export function saveHistory(
  roomId: string,
  messages: StoredMessage[],
  opts?: {
    /**
     * `false` = dieser Schreibvorgang geht NICHT an die eigenen Geräte. Nur für
     * Schreiber, bei denen der Spiegel falsch wäre: der Spiegel-Empfang selbst
     * (der Eintrag KOMMT von dort, und der Verteiler hat ihn schon in seiner
     * Änderungs-Historie) und die Verlaufs-Rückholung (ein ganzer Block vom
     * Kontakt, der drüben nichts zu suchen hat).
     */
    mirror?: boolean;
  },
): HistoryWrite {
  if (!isStorableRoom(roomId) || messages.length === 0) return historyWrite(roomId, 'not-storable', []);
  warnInlineMedia(roomId, messages);

  // The cap, the „already stands" check (3796), the write, the trim search on
  // a full store and what is NEW to this history (the store is asked, not a
  // flag) — all the core's. Here: the storage state's note, and the mirror,
  // which runs AFTER the write and never brings the saving down.
  const mirror = opts?.mirror === false ? null : historyMirror;
  // 4340: the saved list is the newest word on its messages — it was read
  // with the waiting statuses (`loadHistory`) or is the open chat's own state,
  // which every status change reaches at once. A waiting status of a saved
  // message would only turn a later one back.
  const waiting = waitingStatuses.get(roomId);
  if (waiting) {
    for (const m of messages) waiting.delete(m.id);
    if (waiting.size === 0) waitingStatuses.delete(roomId);
  }
  const r = peopleAct<SavedHistory>("history", { op: "save", room: roomId, messages: JSON.stringify(messages), mirror: mirror !== null });
  return afterSave(roomId, r, messages, mirror);
}

/**
 * The mirror's receiving side (`chat-mirror-sync.ts`): a message from an own
 * device goes in once (by id) and is not mirrored on. True only when the
 * history now really holds it (2013).
 */
export function mergeMirroredMessage(roomId: string, message: StoredMessage): boolean {
  if (isStorableRoom(roomId)) warnInlineMedia(roomId, [message]);
  const r = peopleAct<{ taken: boolean; saved: SavedHistory | null }>("history", { op: "merge", room: roomId, message: JSON.stringify(message) });
  if (r.saved) afterSave(roomId, r.saved, [], null);
  return r.taken;
}

function warnInlineMedia(roomId: string, messages: readonly StoredMessage[]): void {
  // Laut werden, wenn Medien-Bytes inline durchrutschen. Anders als der
  // Haus-Chat (`saveSpaceChatMessage`), der `externalizeMedia` INTERN erzwingt,
  // ist dieser Pfad synchron und verlässt sich darauf, dass jeder Aufrufer die
  // Bytes vorher auslagert. Vergisst ein künftiger Aufrufer das Auslagern,
  // landete STILL ein mehrere MB großes Bild im ~5-MB-localStorage. Nicht
  // geworfen und nichts gekürzt — es geht ums Bescheidwissen.
  if (!inlineMediaWarnedRooms.has(roomId) && messages.some((m) => m.fileData && !m.mediaId)) {
    inlineMediaWarnedRooms.add(roomId);
    console.warn(
      `[chat] saveHistory(${roomId}): Nachricht mit fileData aber ohne mediaId — ` +
      `das Medium landet inline im localStorage. Vor saveHistory externalizeMedia() ` +
      `aufrufen (chat-media.ts); rutscht es doch durch, ist entweder der Aufruf ` +
      `vergessen oder der Medien-Speicher war nicht verfügbar.`,
    );
  }
}

/** What the core's save answers. */
interface SavedHistory {
  outcome: HistoryWrite['outcome'];
  /** The ids that stand after the write (JSON text). */
  held: string;
  /** The ids NEW to the history among those — they go to the own devices. */
  mirror: unknown[];
}

/** 7137: grows with every write of a history on this page — `chat-removals.ts` keeps its id index by it. */
let historyWrites = 0;
export function historyWriteCount(): number {
  return historyWrites;
}

function afterSave(roomId: string, r: SavedHistory, messages: readonly StoredMessage[], mirror: HistoryMirror | null): HistoryWrite {
  historyWrites += 1;
  // Der Zustand wird gemerkt, nicht eingeblendet: angezeigt wird er über dem
  // betroffenen Verlauf und bleibt dort stehen (`chat-storage-state.ts`).
  if (r.outcome === 'written') clearChatStorageState(roomId);
  else if (r.outcome === 'trimmed') noteChatStorageTrimmed(roomId);
  // 3546f: 'unsaved' — the refused stand lies on the shelf and `loadHistory`
  // reads it, but no receipt: the sender keeps it and sends again (**P16**).
  else if (r.outcome === 'unsaved') noteChatStorageUnsaved(roomId);
  if (mirror) {
    for (const id of r.mirror) {
      const m = [...messages].reverse().find((x) => x.id === id);
      if (!m) continue;
      try { mirror(roomId, m); } catch { /* Spiegeln ist best-effort */ }
    }
  }
  return historyWrite(roomId, r.outcome, JSON.parse(r.held) as unknown[]);
}

/** Löscht den Verlauf eines Rooms (Chatverlauf löschen) */
export function clearHistory(roomId: string): void {
  historyWrites += 1;
  waitingStatuses.delete(roomId);
  peopleAct("history", { op: "clear", room: roomId });
}

/**
 * Multi-Device (506, Phase 4c): alle Rooms, für die lokal ein Nachrichtenverlauf
 * existiert. Quelle für den Chat-Spiegel-Snapshot (chat-mirror-sync.ts), der einem
 * neu verknüpften / offline gewesenen eigenen Gerät die jüngste Historie nachreicht.
 */
export function listHistoryRoomIds(): string[] {
  return peopleAsk<string[]>("history", { q: "rooms" });
}

/**
 * 4340: status changes wait a moment and are written once per room. The
 * page-load measuring named it on kind (Android): in the first minute after a
 * start one conversation (~90 000 characters) was written ~260 times, mostly
 * by receipts (`onDeliveryAck` → this), each one rewriting the whole history
 * for one tick; the page blocked up to 3.1 s. The status is only what the
 * chat shows — whether a sending arrived is the sending ledger's fact (1834,
 * Card 0.89), never read from here — so a page ending inside the wait loses
 * at most a tick, which the next receipt or resend sets again. Every read sees
 * a waiting status at once ({@link loadHistory}). Switched on by the app's
 * start ({@link holdStatusWrites}); a smoke without it writes at once.
 */
export const STATUS_SAVE_DELAY_MS = 1000;
/** Per room: message id → its newest status, not yet written. */
const waitingStatuses = new Map<string, Map<string, StoredMessage['status']>>();
let holdingStatusWrites = false;
let statusSaveTimer: ReturnType<typeof setTimeout> | null = null;

/** 4340: the app's start — from here on status changes wait and are written once per room. */
export function holdStatusWrites(): void {
  holdingStatusWrites = true;
}

/** 4340: write the waiting status changes now (page going away; tests). */
export function flushMessageStatuses(): void {
  if (statusSaveTimer) { clearTimeout(statusSaveTimer); statusSaveTimer = null; }
  const rooms = [...waitingStatuses];
  waitingStatuses.clear();
  for (const [roomId, byId] of rooms) {
    // One write per status a message waits for — normally just one.
    const byStatus = new Map<StoredMessage['status'], string[]>();
    for (const [id, status] of byId) byStatus.set(status, [...(byStatus.get(status) ?? []), id]);
    for (const [status, ids] of byStatus) {
      try { writeMessagesStatus(roomId, ids, status); } catch (err) { console.warn('[chat] Status nicht geschrieben', err); }
    }
  }
}

if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
  window.addEventListener("pagehide", flushMessageStatuses);
  window.addEventListener("visibilitychange", () => {
    if (typeof document !== "undefined" && document.visibilityState === "hidden") flushMessageStatuses();
  });
}

/** Aktualisiert den Status bestimmter Nachrichten in der History */
export function updateMessagesStatus(
  roomId: string,
  msgIds: string[],
  newStatus: StoredMessage['status'],
): void {
  if (!holdingStatusWrites || !isStorableRoom(roomId)) { writeMessagesStatus(roomId, msgIds, newStatus); return; }
  if (msgIds.length === 0) return;
  let byId = waitingStatuses.get(roomId);
  if (!byId) { byId = new Map(); waitingStatuses.set(roomId, byId); }
  // The newest status of a message wins — the same as writing them in turn.
  for (const id of msgIds) byId.set(id, newStatus);
  if (!statusSaveTimer) {
    statusSaveTimer = setTimeout(flushMessageStatuses, STATUS_SAVE_DELAY_MS);
    (statusSaveTimer as { unref?: () => void }).unref?.();
  }
}

function writeMessagesStatus(
  roomId: string,
  msgIds: string[],
  newStatus: StoredMessage['status'],
): void {
  // 3796: only a status that really changes — a receipt for a message
  // already „delivered" writes nothing (the core's rule).
  const r = peopleAct<{ saved: SavedHistory | null }>("history", { op: "status", room: roomId, ids: JSON.stringify(msgIds), status: newStatus });
  // 4030: the messages are only read for what goes to the mirror — a status
  // change brings nothing new, so the history is not loaded and parsed again
  // (the freund PC did that 941 times in a minute of receipts, 98 M characters).
  if (r.saved) afterSave(roomId, r.saved, r.saved.mirror.length > 0 ? loadHistory(roomId) : [], historyMirror);
}

// ── Pending-Queue (Sender-seitige Offline-Warteschlange) ─────────────────────
//
// 1817: SIE LIEGT NICHT MEHR HIER. Die wartenden Text-Sendungen stehen im Topf
// `delivery_order` (`delivery-queue.ts`) und reisen damit auf die eigenen
// anderen Geräte — jedes davon kann zustellen, und die Quittung räumt sie
// überall. Die Funktionen hier bleiben unverändert, sie übersetzen nur noch:
// der Aufrufer denkt in Paar-RÄUMEN, der Topf trägt das Ziel-GERÄT (ein Raum
// enthält die eigene Geräte-Kennung und kann darum nicht reisen).
//
// Der alte Schlüssel `aregoland_pend_<Raum>` wird beim Start EINMAL geleert und
// in den Topf gehoben ({@link migrateLegacyTextQueue}) — ein Umbau bringt den
// Weg für die alten Daten mit (**S15**).

const PENDING_PREFIX = 'aregoland_pend_';

/**
 * Das Ziel-GERÄT eines Paar-Raums — die Adresse, unter der der Topf den Auftrag
 * führt. `null`, wenn der Raum keiner ist (Gruppen-Kennung, fehlende Identität):
 * dann gibt es hier nichts zu holen und nichts abzulegen.
 */
function targetOfRoom(roomId: string): string | null {
  // 3301 (H4c): one rule for every queue — a further own identity's room has
  // its own address (`delivery-queue.ts`).
  return queueTargetOfRoom(roomId);
}

/** Topf-Eintrag → das, was die Aufrufer seit jeher lesen. */
function asPendingMessage(o: DeliveryOrder): PendingMessage {
  const ord = o.order as Partial<PendingMessage>;
  const out: PendingMessage = { msgId: o.receipt, text: String(ord.text ?? '') };
  if (ord.groupId) out.groupId = ord.groupId;
  if (ord.relatedTaskId) {
    out.relatedTaskId = ord.relatedTaskId;
    out.relatedTaskTitle = ord.relatedTaskTitle;
  }
  const n = Object.values(o.attemptsBy ?? {}).reduce((a, b) => a + (b || 0), 0);
  if (n > 0) out.attempts = n;
  if (typeof o.triesUntil === 'number') out.triesUntil = o.triesUntil;
  const sentAt = typeof ord.sentAt === 'number' ? ord.sentAt : Date.parse(o.queuedAt);
  if (Number.isFinite(sentAt) && sentAt > 0) out.sentAt = sentAt;
  const reply = readWireReply(ord.reply);
  if (reply) out.reply = reply;
  if (ord.callback === true) out.callback = true;
  return out;
}

/** Nur die Text-Sorten — im Topf liegen auch die anderen Warteschlangen. */
function textOrders(target: string): DeliveryOrder[] {
  return loadOrdersOf(target, 'text');
}

/**
 * Die alten, geräte-lokalen Text-Warteschlangen in den Topf heben — einmal, beim
 * Start. Was sich nicht zuordnen lässt (kein Paar-Raum), bleibt liegen, statt
 * still verworfen zu werden.
 */
export function migrateLegacyTextQueue(): number {
  const keys: string[] = [];
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    // 2912w: `aregoland_pend_clear_<room>` shares the prefix but is the
    // "delete for both" flag ('1'), not a text queue — never touch it here.
    if (k?.startsWith(PENDING_PREFIX) && !k.startsWith(PENDING_CLEAR_PREFIX)) keys.push(k);
  }
  let moved = 0;
  for (const key of keys) {
    try {
      const roomId = key.slice(PENDING_PREFIX.length);
      const target = targetOfRoom(roomId);
      if (!target) continue;
      let alt: unknown = [];
      try { alt = JSON.parse(readLocal(key) ?? '[]'); } catch { alt = []; }
      // 2912w: anything that is not a list stays where it is (no throw at start).
      if (!Array.isArray(alt)) continue;
      let allStored = true;
      for (const m of alt as PendingMessage[]) {
        if (!m?.msgId) continue;
        // 1817p (Fund 2): Der ZÄHLER muss mit. Er lag im alten Eintrag als
        // `attempts`; wanderte er als Teil des Auftrags mit, wäre er tote Fracht
        // (gelesen wird er aus `attemptsBy`) und jeder wartende Eintrag bekäme
        // beim Umstieg acht frische Versuche — genau der Deckel, der ein endloses
        // Senden gegen eine blockierende Gegenseite beendet.
        const { attempts, triesUntil, ...auftrag } = m;
        if (!enqueueOrder('text', m.groupId ? 'group-message' : 'message', target, m.msgId, auftrag, attempts ?? 0)) {
          // 2912w: not stored in the pot ⇒ the legacy key is the only copy, keep it.
          allStored = false;
          continue;
        }
        // 1831t: UND DIE FRIST MUSS MIT, aus demselben Grund und mit mehr Gewicht.
        // Ein Umzug ist kein neuer Versand — neu gestempelt wird nur, was ein
        // MENSCH neu abschickt (erneut senden, eine Bearbeitung). Schenkte ein
        // Umbau der Uhr sieben frische Tage, hiesse die öffentliche Zusage in
        // Wahrheit „sieben Tage, plus sieben bei jedem Umbau" (**R6**, **P16**).
        // Gezogen wird über denselben Setzer wie überall, und der zieht nur
        // herunter, nie darüber hinaus (`Math.min`): ein mitgezogener Eintrag
        // wartet nie länger als vorher. Ein Bestands-Eintrag OHNE Frist bekommt
        // seine weiterhin ab jetzt — dafür gibt es hier nichts mitzunehmen (S15).
        if (typeof triesUntil === 'number') setOrderDeadlines(target, triesUntil, m.msgId);
        moved++;
      }
      if (allStored) localStorage.removeItem(key);
    } catch (e) {
      // 2912w: one broken legacy key must not abort the start (the next key and
      // the inbox listener behind this call still run).
      console.warn('[2912w] legacy text queue skipped', key, e);
    }
  }
  return moved;
}

/**
 * Alle room-gekeyten P2P-Pending-Präfixe (außer der Text-Queue oben + der IDB-
 * Datei-Queue). Quelle für den zentralen Wieder-Online-Flush, damit JEDE wartende
 * P2P-Nachricht einen Reconnect-Anstoß bekommt — nicht nur Text/Datei (757be/757bh).
 * Ein neuer Pending-Typ MUSS hier eingetragen werden, sonst hängt er auf einem noch
 * nie per Chat aktiven Room fest.
 */
const ROOM_PENDING_PREFIXES = [
  // 4350e: the family round waits in the travelling pot — its rooms come from the orders.
  // 4350d: pocket money waits in the travelling pot — its rooms come from the orders above.
  // 4348: Pinnwand, Bringliste, Essen, Abstimmung, Kosten, Budget, the group
  // timeline, the area switch, the moments (and the timetable and shared
  // meals, never listed here) wait in the travelling pot — their rooms come from the
  // orders above.
  'aregoland_tasks_pending_',
  'aregoland_attachment_pending_',
  'aregoland_calendar_pending_',
  'aregoland_mls_welcome_pending_',
  // 4350a: a Haus's booking and absence wait in the travelling pot
  // (`house-relay-pending.ts`) — their rooms come from the orders above;
  // since 4350b the room tasks too (`room-task-pending.ts`).
  // 4350c: the shopping list waits in the travelling pot (`shopping-list.ts`) —
  // its rooms come from the orders above.
  // 4349: the corrections, the deleted messages and a pending „delete for
  // both" wait in the travelling pot (`chat-signals.ts`) — their rooms come
  // from the orders above.
  // 901 (Chat-Rückholung): die eigene Frage nach dem Verlauf und das schon
  // erteilte „Ja" warten wie jede andere P2P-Sache lokal, bis der Gegenüber
  // erreichbar ist (kein Server-Puffer).
  'aregoland_history_restore_ask_',
  // 4349b: an old yes (`aregoland_history_restore_grant_`) moves into the pot at start; its room comes from the orders.
  // 4349c: an old resync order (`aregoland_calendar_resync_grant_`) moves into the pot at start; its room comes from the orders.
  // 2912w: flushed by the 'connected' branch too (flushAllPendingTypes), so a
  // room whose only waiting item is one of these must get the wake as well.
  'aregoland_group_timetable_pending_',
];

export interface PendingMessage {
  msgId: string;
  text: string;
  /**
   * 664: gesetzt bei einer Gruppen-Nachricht — der Flush schickt sie dann als
   * `group_msg` (sendGroupText an genau diesen Peer) statt als 1:1-`msg`,
   * damit sie beim Empfänger im Gruppen-Verlauf landet.
   */
  groupId?: string;
  /**
   * Gesetzt bei einem Container-Diskussions-Kommentar (5.51): der Flush schickt
   * ihn dann als `task_discussion` (mit Container-Bezug) statt als nackten
   * 1:1-Text — sonst käme er beim Empfänger ohne Aufgaben-Pille als normale
   * Chat-Nachricht an. `relatedTaskTitle` ist nur die Beschriftung der Pille.
   */
  relatedTaskId?: string;
  relatedTaskTitle?: string;
  /**
   * 802 (4.77): Zahl der ERFOLGREICHEN Sende-Durchläufe ohne Empfangs-Quittung.
   * Am Deckel der Frist-Spalte (`expiry.quietAfter`) endet das Versuchen — der
   * Eintrag bleibt seit 1831 liegen, statt aus der Queue zu fliegen.
   * Offline-Fehlversuche zählen NICHT — nur der `ok`-Zweig des Flushs bumpt.
   */
  attempts?: number;
  /**
   * 1831: Bis wann diese Sendung versucht wird — die Frist-Spalte der
   * Zustell-Tür. Danach wird nicht mehr gesendet, der Eintrag bleibt aber
   * liegen: er steht beim Absender als „nicht zugestellt" und kann erneut
   * gesendet werden (**P16**). Kommt aus dem Topf-Eintrag, wird hier nur
   * durchgereicht.
   */
  triesUntil?: number;
  /**
   * When the text was first sent (ms epoch) — every resend carries this, not
   * its own moment, so the receiver shows the time the text was written. An
   * order parked before the field existed falls back to its `queuedAt`.
   */
  sentAt?: number;
  /** 3382y: the quote of a reply — every resend carries it (`reply-quote.ts`). */
  reply?: WireReply;
  /** 1827: a request to call back — every resend carries the marker (`callback-request.ts`). */
  callback?: boolean;
}

/** Lädt die Pending-Queue für einen Room — aus dem reisenden Topf (1817). */
export function loadPendingMessages(roomId: string): PendingMessage[] {
  const target = targetOfRoom(roomId);
  if (!target) return [];
  return textOrders(target).map(asPendingMessage);
}

/**
 * Fügt eine Nachricht zur Pending-Queue hinzu — `false` heißt „nicht vorgemerkt".
 * 802 (4.77): idempotent pro msgId —
 * die Outbox-first-Ablage (vor dem Senden) und ein etwaiger Timeout-Re-Aufruf legen
 * KEIN Doppel an. Der bestehende Eintrag bleibt (inkl. seines `attempts`-Zählers).
 */
export function savePendingMessage(
  roomId: string,
  msgId: string,
  text: string,
  groupId?: string,
  /** Container-Bezug eines Diskussions-Kommentars (5.51) — siehe {@link PendingMessage.relatedTaskId}. */
  discussion?: { relatedTaskId: string; relatedTaskTitle?: string },
  /** When the text was first sent — see {@link PendingMessage.sentAt}. */
  sentAt?: number,
  /** The quote of a reply — see {@link PendingMessage.reply}. */
  reply?: WireReply,
  /** A request to call back — see {@link PendingMessage.callback}. */
  callback?: boolean,
): boolean {
  const target = targetOfRoom(roomId);
  if (!target) {
    // 1817: Der Topf führt Aufträge je ZIEL-Gerät. Ein Raum, der keiner ist
    // (keine Identität, Gruppen-Kennung), hat kein Ziel — dann wird hier nichts
    // vorgemerkt, und das wird gesagt statt verschwiegen: ein stilles Ja an
    // dieser Stelle wäre eine Nachricht, die niemand mehr sucht (**P16**).
    console.error(`[1817] savePendingMessage: "${roomId}" ist kein Paar-Raum dieses Kontos — nichts vorgemerkt`);
    return false;
  }
  const entry: Record<string, unknown> = { msgId, text };
  if (groupId) entry.groupId = groupId;
  if (discussion?.relatedTaskId) {
    entry.relatedTaskId = discussion.relatedTaskId;
    entry.relatedTaskTitle = discussion.relatedTaskTitle;
  }
  if (typeof sentAt === 'number') entry.sentAt = sentAt;
  if (reply) entry.reply = reply;
  if (callback) entry.callback = true;
  // `enqueueOrder` ist selbst idempotent je (Ziel, Kennung) — die
  // Outbox-first-Ablage und ein Zeitablauf-Wiederaufruf legen kein Doppel an,
  // und der Zähler eines schon stehenden Eintrags bleibt stehen.
  // 1834 (Card 0.89): the sending ledger learns this target — the receipt of a
  // chat sending is its `msgId`, for every target. Noted before the order, not
  // after it: the target is a recipient whether or not its order could be
  // stored, and leaving it out would let a check through for the others.
  noteSendingParked(chatSending(msgId), target, msgId);
  return enqueueOrder('text', groupId ? 'group-message' : 'message', target, msgId, entry);
}

/**
 * 802 (4.77): zählt einen ERFOLGREICHEN Sende-Durchlauf ohne Quittung für eine
 * wartende 1:1-Nachricht und gibt den neuen Stand zurück (0, wenn nicht gefunden).
 * Am Deckel seiner Zeile (`expiry.quietAfter`) beendet der Aufrufer das
 * Versuchen ({@link endPendingMessageTrying}) — weggeworfen wird nichts.
 */
export function bumpPendingMessageAttempts(roomId: string, msgId: string): number {
  const target = targetOfRoom(roomId);
  if (!target) return 0;
  // 1817: der Zähler zählt jetzt KONTOWEIT. Acht war immer als Gesamtzahl
  // gemeint; acht je Gerät wären bei zehn Geräten achtzig Versuche gegen eine
  // Gegenseite, die vielleicht gesperrt hat. Jedes Gerät schreibt nur sein
  // eigenes Fach, gezählt wird die Summe — so geht beim gleichzeitigen
  // Zustellen kein Versuch verloren.
  return noteAttempt(target, msgId);
}

/**
 * 802 (4.77): zieht einen bearbeiteten Text in einen noch wartenden Queue-Eintrag
 * nach (ein Edit vor der Zustellung soll die NEUE Fassung nachliefern, nicht die alte).
 */
export function updatePendingMessageText(roomId: string, msgId: string, newText: string): void {
  const target = targetOfRoom(roomId);
  if (!target) return;
  updateOrder(target, msgId, (o) => ({ ...o, text: newText }));
}

/**
 * 1831: Setzt die Frist der Aufträge, die im Topf zu diesem Raum warten.
 *
 * Übersetzt wie alles hier nur den Raum in das Ziel-GERÄT; gesetzt wird im Topf
 * ({@link setOrderDeadlines}), damit die Änderung auf die eigenen anderen
 * Geräte mitreist — ein Schwestergerät, das den Auftrag auch halten könnte,
 * hört sonst nicht auf. Im Topf liegen heute die Text-Sorten; die Funktion
 * fragt NICHT nach der Sorte, damit eine später hinzukommende nicht stumm
 * danebenliegt.
 */
export function setPendingOrderDeadlines(roomId: string, until?: number): void {
  const target = targetOfRoom(roomId);
  if (!target) return;
  setOrderDeadlines(target, until);
}

/**
 * 1831: Beendet das Versuchen für GENAU EINE wartende Text-Sendung — der Weg
 * des Deckels, der je Eintrag gilt und nicht je Raum.
 */
export function endPendingMessageTrying(roomId: string, msgId: string, until: number = Date.now()): void {
  const target = targetOfRoom(roomId);
  if (!target) return;
  setOrderDeadlines(target, until, msgId);
}

/**
 * Entfernt zugestellte Nachrichten aus der Pending-Queue und gibt die WIRKLICH
 * entfernten Einträge zurück.
 *
 * 1758: Der Rückgabewert ist nicht Bequemlichkeit, sondern die einzige Stelle,
 * an der die Quittung erfährt, wozu sie gehört. Eine Kreis-Nachricht liegt im
 * Paar-Raum ihres Mitglieds, ihr VERLAUF aber unter der Gruppen-Kennung — und
 * die Quittung trägt nur die `msgId`. Der entfernte Eintrag bringt seine
 * `groupId` mit; ohne ihn müsste sie im Paket mitreisen oder erraten werden.
 */
/**
 * 1827: „Zurücknehmen" of a request to call back — the text sending goes out of
 * the queue for EVERY target it was parked for, so one not yet delivered never
 * goes. Through the queue's own removal: the deletion note clears it on my
 * other devices too. Returns how many orders went.
 */
export function withdrawTextSending(msgId: string): number {
  let n = 0;
  for (const target of targetsWithOrders()) {
    if (!textOrders(target).some((o) => o.receipt === msgId)) continue;
    n += removeOrders(target, [msgId]).length;
  }
  return n;
}

export function removePendingMessages(roomId: string, deliveredIds: string[]): PendingMessage[] {
  const target = targetOfRoom(roomId);
  if (!target) return [];
  // 1817: das Entfernen geht als Lösch-Notiz über den Abgleich hinaus und räumt
  // den Eintrag damit auf ALLEN eigenen Geräten — genau das, was die Quittung
  // tun soll, ohne dass es dafür einen neuen Weg braucht.
  // 4352b: every order of these receipts EXCEPT the file orders — the same
  // receipt call reaches the file queue, which now lies in the same pot and
  // clears its own (its removed entries tell the circle tick what went).
  const ids = new Set(deliveredIds);
  const mine = loadOrders(target).filter((o) => ids.has(o.receipt) && o.family !== 'file').map((o) => o.receipt);
  if (mine.length === 0) return [];
  return removeOrders(target, mine)
    .filter((o) => o.kind === 'message' || o.kind === 'group-message')
    .map(asPendingMessage);
}

/**
 * 1758: LIEGT DIESE KREIS-SENDUNG NOCH BEI MIR? — die eine Frage, die der Haken
 * einer Kreis-Nachricht beantwortet.
 *
 * Ein Kreis-Text an fünf Mitglieder hat fünf Warteschlangen-Einträge, je einen
 * im Paar-Raum eines Mitglieds, und jeder wird von der Quittung SEINES Mitglieds
 * geräumt. Der Haken sagt darum nicht, wer sie hat — er sagt den Zustand des
 * eigenen Geräts: „liegt noch bei mir" (irgendein Eintrag steht noch) oder „ist
 * von mir weg" (keiner mehr). Kein Zähler, keine Namensliste, keine Aussage über
 * ein fremdes Gerät (**P9**); wer „drei von fünf" anzeigen wollte, baute eine
 * Anwesenheits-Anzeige durch die Hintertür.
 *
 * Gefragt werden ALLE Leitungen mit Wartendem, nicht die heutige
 * Mitgliederliste: ein inzwischen ausgetretenes Mitglied hat seinen Eintrag noch
 * so lange, bis der Nachsende-Lauf ihn verfallen lässt — und solange ist die
 * Sendung nicht von mir weg.
 */
export function isGroupMessageQueued(groupId: string, msgId: string): boolean {
  // 1817: Die Schlüssel-Schleife über `length`/`key(i)` ist weg, weil die
  // Einträge nicht mehr je Raum unter einem eigenen Schlüssel liegen — der Topf
  // führt sie je ZIEL-Gerät. Die Lehre von damals (eine Speicher-Attrappe
  // liefert bei `Object.keys` ihre Methoden statt ihrer Einträge, und dann
  // meldete diese Funktion „liegt nichts mehr" für eine volle Warteschlange)
  // erledigt sich damit; gefragt wird der Bestand selbst.
  return targetsWithOrders().some((target) =>
    textOrders(target).some((o) => o.receipt === msgId && (o.order as { groupId?: string }).groupId === groupId),
  );
}

/** 1758: dasselbe für die Kreis-DATEI — seit 4352b ebenfalls im reisenden Topf. */
export async function isGroupFileQueued(groupId: string, msgId: string): Promise<boolean> {
  return targetsWithOrders().some((target) =>
    fileOrders(target).some((o) => o.receipt === msgId && (o.order as { groupId?: string }).groupId === groupId),
  );
}

/**
 * Umzug einer Gruppe (1414): den GESAMTEN Chat-Bestand einer Gruppen-Kennung auf
 * eine neue umschreiben — Verlauf, Karte in der Liste und die noch wartenden
 * Nachrichten. Liefert die Zahl der bewegten Stücke.
 *
 * Zwei Töpfe, und der zweite steckt woanders als man denkt:
 *
 *  1. Der VERLAUF liegt unter der Gruppen-Kennung (`aregoland_msg_<groupId>`) —
 *     ein Umbenennen des Schlüssels. Die Bytes der Bilder und Sprachnachrichten
 *     hängen an der `mediaId` der einzelnen Nachricht, nicht am Raum; sie
 *     bleiben liegen und gehören danach zum umgezogenen Verlauf.
 *  2. Die WARTENDEN Nachrichten liegen NICHT unter der Gruppen-Kennung, sondern
 *     je 1:1-Leitung (`aregoland_pend_<pairRoom>`) mit der Gruppe als Feld. Wer
 *     nur den Verlauf umzieht, lässt sie zurück: der nächste Reconnect schickte
 *     sie an eine Gruppe, die es nicht mehr gibt. Sie ziehen darum mit — und das
 *     ist hier gefahrlos, weil der Nachreiche-Lauf die Gruppen-Stammdaten samt
 *     Gründer-Nachweis zur SENDEZEIT frisch dazulegt (`use-p2p-handlers`,
 *     `sendGroupText`). Die Nachricht bringt ihre neue Gruppe also selbst mit
 *     und braucht die Einladung nicht abzuwarten.
 */
export function moveGroupChatLocal(from: string, to: string): number {
  if (!from || !to || from === to) return 0;
  let moved = 0;

  // (1) Verlauf. Über die öffentliche Schreib-Stelle, damit die Auslagerung der
  // Medien-Bytes und die Deckel-Regel dieselben bleiben wie sonst.
  //
  // Der alte Block landet VOR dem, was unter der neuen Kennung schon liegt —
  // dieselbe Regel wie bei der Rückholung des Verlaufs (4.83). Unter der neuen
  // Kennung KANN schon etwas liegen: die Gründerin schreibt gleich nach dem
  // Umzug, und ein Mitglied bekommt ihre Nachricht womöglich vor der Einladung,
  // der es dann folgt. Eine Chat-Nachricht trägt nur die Uhrzeit — die
  // Reihenfolge IST die Zeitangabe, und angehängt stünde der alte Verlauf als
  // der neueste da.
  //
  // Zusammengelegt wird ÜBER DIE NACHRICHTEN-ID, nicht stumpf aneinander: das
  // Schreiben des neuen Verlaufs und das Leeren des alten sind zwei Schritte,
  // und stirbt die App genau dazwischen, liegt der Verlauf danach unter beiden
  // Kennungen. Der nächste Start nimmt den Umzug wieder auf — und legte den
  // alten Block ohne diese Zeile ein ZWEITES Mal davor, jede Nachricht stünde
  // dann doppelt im Chat (Befund des Testers, 1414g: der eine von 27
  // Absturzpunkten, der nicht sauber heilte). Umgekehrt geht nichts verloren:
  // was schon drüben liegt, ist dieselbe Nachricht unter derselben Id.
  //
  // NICHT an die eigenen Geräte spiegeln (1649n, Befund des Testers). Hier wird
  // keine Nachricht GESCHRIEBEN, hier wechselt ein vorhandener Block die
  // Kennung — unter `to` liegt in der Regel noch nichts, der Spiegel am
  // Speicher-Punkt sähe also jede einzelne Nachricht als neu. Gemessen: ein
  // Verlauf mit 40 Nachrichten ergab 40 Pakete, ein Verlauf mit drei Bildern
  // drei Pakete MIT den vollen Bytes; der Deckel liegt bei MAX_MESSAGES (500).
  //
  // Verloren geht dabei nichts: jedes Gerät zieht seinen eigenen Bestand selbst
  // um (`group-move.ts` → `followGroupMove`, ausgelöst über `movedFrom` an der
  // Meta aus dem Geräte-Abgleich). Was hier losführe, hat das andere Gerät also
  // ohnehin — und schickte beim eigenen Umzug denselben Block zurück.
  //
  // Dieselbe Absage aus demselben Grund wie bei der Rückholung des Verlaufs
  // (`history-restore.ts`, dort bis zu RESTORE_LIMITS.maxMessages = 200). Sie trägt
  // hier zusätzlich die Zusage aus dem Kopf von `group-move.ts`: „Es wird nichts
  // kopiert und nichts verschickt."
  const history = loadHistory(from);
  if (history.length > 0) {
    const kommtMit = new Set(history.map((m) => m.id));
    const write = saveHistory(to, [...history, ...loadHistory(to).filter((m) => !kommtMit.has(m.id))], { mirror: false });
    moved += history.length;
    // 2912w: the old history goes only once every moved message stands under
    // the new id; on a full store it stays and the next start resumes the move
    // (the id-merge above makes the retry safe).
    if (history.every((m) => write.holds(m.id))) clearHistory(from);
  } else {
    clearHistory(from);
  }

  // (2) Karte in der Chat-Liste: Name/Bild kommen aus der Gruppen-Meta, der
  // Verlaufs-Zustand (Vorschau, Ungelesen, Sortierung) hängt hier.
  //
  // Gibt es die Ziel-Karte schon, ist SIE die jüngere (sie entstand aus einer
  // Nachricht in der neuen Gruppe): ihre Vorschau, Zeit und Sortierung bleiben
  // stehen, nur die ungelesenen der alten Karte kommen dazu. Die alte Vorschau
  // darüberzuschreiben hieße, in der Liste eine ältere Nachricht als die letzte
  // auszugeben.
  const chats = loadPersistedChats();
  const old = chats.find((c) => c.id === from);
  if (old) {
    const target = chats.find((c) => c.id === to);
    let cardStored = true;
    if (target) {
      // Der Ungelesen-Zähler gehört NICHT in `savePersistedChat` — die Funktion
      // fasst ihn bei einem vorhandenen Eintrag bewusst nicht an (sonst nullte
      // sie ihn als versteckte Nebenwirkung, siehe dort). Er wird darum über
      // seinen eigenen Weg nachgetragen: die alten Nachrichten liegen jetzt im
      // selben Verlauf und sind weiterhin ungelesen.
      for (let i = 0; i < (old.unreadCount ?? 0); i++) incrementChatUnread(to);
    } else {
      // 2912w: keep the old card when the new one could not be stored.
      cardStored = savePersistedChat({ ...old, id: to, roomId: to });
    }
    if (cardStored) {
      removePersistedChat(from);
      moved++;
    }
  }

  // (3) Wartende Nachrichten je 1:1-Leitung. 1817: sie liegen im reisenden Topf
  // je ZIEL-Gerät, nicht mehr je Raum unter einem eigenen Schlüssel — die
  // Schlüssel-Schleife entfällt, gefragt wird der Bestand.
  for (const target of targetsWithOrders()) {
    for (const o of textOrders(target)) {
      if ((o.order as { groupId?: string }).groupId !== from) continue;
      updateOrder(target, o.receipt, (ord) => ({ ...ord, groupId: to }));
      moved++;
    }
  }

  // (4) 4349: a „Verlauf geleert" mark is only ever laid for a 1:1 pair room
  // (`savePendingChatClear` refuses a group id) — a group move has none to take along.
  return moved;
}

/**
 * Everything of ONE circle that still waits in a pair room — circle text in the
 * pot and circle files — on my own exit from that circle (1875f).
 *
 * A circle post goes to each member through the pair room with that member, so
 * it waits under the MEMBER's device, not under the circle id; clearing the
 * circle room (`clearChatLocal(groupId)`) never reaches it. Without this, the
 * entries stayed for good: the resend run finds no members any more and only
 * ends the trying (**P16**), so text and file bytes outlived every relation
 * they had (**R6**).
 *
 * Only this circle: a second circle with the same person and the 1:1 queue to
 * them stay. Writes only where something of this circle waited.
 */
export async function removeGroupPendingLocal(groupId: string): Promise<void> {
  if (!groupId) return;
  for (const target of targetsWithOrders()) {
    const weg = textOrders(target).filter((o) => (o.order as { groupId?: unknown }).groupId === groupId);
    if (weg.length > 0) removeOrders(target, weg.map((o) => o.receipt));
  }
  // 4352b: the circle files lie in the pot too.
  for (const target of targetsWithOrders()) {
    const weg = fileOrders(target).filter((o) => (o.order as { groupId?: unknown }).groupId === groupId);
    if (weg.length > 0) removeOrders(target, weg.map((o) => o.receipt));
  }
}

/**
 * Umzug einer Gruppe (1414), Datei-Hälfte: die wartenden ANHÄNGE tragen die
 * Gruppe ebenfalls als Feld. 4352b: they lie in the travelling pot like the
 * text — rewritten through the pot, so the move reaches my other devices.
 * Async only by its old signature.
 */
export async function moveGroupPendingFilesLocal(from: string, to: string): Promise<number> {
  if (!from || !to || from === to) return 0;
  let moved = 0;
  for (const target of targetsWithOrders()) {
    for (const o of fileOrders(target)) {
      if ((o.order as { groupId?: string }).groupId !== from) continue;
      updateOrder(target, o.receipt, (ord) => ({ ...ord, groupId: to }));
      moved++;
    }
  }
  return moved;
}

/**
 * Clears the waiting 1:1 texts of a pair room — the circle texts to the same
 * device stay (1875e): they belong to the circle, whose history lives under
 * the circle id and is not touched by clearing a pair room.
 */
export function clearPendingMessages(roomId: string): void {
  const target = targetOfRoom(roomId);
  if (!target) return;
  removeOrders(target, textOrders(target).filter((o) => !isCircleOrder(o)).map((o) => o.receipt));
}

/**
 * Alle Rooms mit wartenden (noch nicht zugestellten) Nachrichten. Quelle der
 * Wahrheit ist localStorage — überlebt App-Neustart und Frieren im Hintergrund.
 * Genutzt vom zentralen Wieder-Online-Flush (use-p2p-handlers), damit beim
 * Zurückkehren der Verbindung JEDE wartende Nachricht rausgeht, nicht nur die
 * Rooms, die zufällig gerade ein Status-Ereignis feuern.
 */
export async function getRoomsWithPending(opts: { live?: boolean } = {}): Promise<string[]> {
  const rooms = new Set<string>();
  // 3886b: `live` leaves out what only ended entries hold — an order or a file
  // whose trying is over (deadline, cap or a No) stays as „nicht zugestellt"
  // (**P16**), but it sends nothing more. Without this the return wave joined
  // such a room on every start, forever, and counted it as „mit Wartendem"
  // (#142/#143: the same 7–9 absent rooms for days). The room queues below
  // carry no common deadline and stay in.
  const now = Date.now();
  // Der reisende Topf (1817). Das Ziel ist ein GERÄT, der Raum wird hier
  // abgeleitet — und zwar mit MEINER Kennung, also auf jedem eigenen Gerät zu
  // seinem eigenen Raum. Genau deshalb trägt der Eintrag das Ziel und nicht den
  // Raum.
  //
  // 2076aq: JEDE Familie, nicht nur Text. Hier stand `textOrders(target)`, aus
  // der Zeit, als nur Text im Topf lag; Termin und Aufgabe zogen später ein
  // (1817ag) und ihre alten Schlüssel werden nur noch zum Umzug gelesen. Damit
  // erreichte die Welle einen Raum, in dem nur eine Absage, ein Aufgaben-Rückzug
  // oder ein Termin wartete, gar nicht — und der Weckruf beim Nachsenden auch
  // nicht (gemessen 2076aq: 0 Anläufe in 36 min). Der 'connected'-Flush reicht
  // alle drei Familien nach (`flushAllPendingTypes`).
  // 3301 (H4c): each target back to its own room — an identity's order to the
  // room of that identity (`roomOfTarget`).
  for (const target of targetsWithOrders()) {
    if (opts.live && loadOrders(target).every((o) => tryingEndedFor(knownKind(o.kind), target, o.triesUntil, attemptsOf(o), now))) continue;
    const room = roomOfTarget(target);
    if (room) rooms.add(room);
  }
  // 757bh: ALLE room-gekeyten P2P-Pending-Warteschlangen mit aufnehmen — nicht nur
  // Text + Dateien. Ein frisch verknüpfter Guardian↔Kind-Room hat keine Chat-
  // Aktivität, verbindet ohne diesen zentralen Anstoß also nie von selbst neu; ein
  // wartender Familien-Moment / eine Familien-Gruppe / Taschengeld / Gruppen-Inhalt
  // auf dieser Leitung hinge sonst fest (757be war der Familien-Gruppen-Fall, 757bh
  // der Moment-Fall — dieselbe Lücke). Die Queues entfernen ihren Key beim Leeren, ein
  // vorhandener Key mit nicht-leerem Wert = echtes Wartendes. Verbindet der Room neu,
  // reicht der 'connected'-Flush (use-p2p-handlers) ohnehin ALLE Typen nach.
  // Über die Speicher-Tür (`listLocalKeys`/`readLocal`): eine Warteschlange, die der
  // volle Speicher abgelehnt hat, liegt auf dem Nachhol-Brett — ein roher Blick in
  // den `localStorage` übersähe genau die.
  for (const prefix of ROOM_PENDING_PREFIXES) for (const key of listLocalKeys(prefix)) {
    const raw = readLocal(key);
    if (!raw || raw === '[]' || raw === '{}') continue;
    rooms.add(key.slice(prefix.length));
  }
  // 4352b: the file queue lies in the pot — its targets came with the loop above.
  // 3886b: the house placeholder member „aregoland" is no device and never
  // comes on a line — #143 named it among the absent rooms of every wave.
  if (opts.live) for (const r of rooms) if (r.split(':').includes(HOUSE_PLACEHOLDER_MEMBER)) rooms.delete(r);
  return [...rooms];
}

/** The placeholder member id of the Aregoland house (filtered out of every member fan-out). */
const HOUSE_PLACEHOLDER_MEMBER = 'aregoland';

// ── Pending-Datei-Queue (Sender-seitige Offline/blockiert-Warteschlange, 454br) ──
// Wie die Text-Queue, aber für Dateien/Bilder/Sprachnachrichten. Greift, wenn
// `sendFile` `false` liefert — P2P gerade nicht verbunden ODER Kind-fail-closed
// (Datei über die ungeprüfte ECDH-Leitung blockiert). Ohne diese Queue ginge eine
// vom Kind-Schutz blockierte Datei still verloren (kein Nachsenden, keine Anzeige).
//
// 4352b: THE FILE QUEUE TRAVELS. Until now it lay in IndexedDB on the device
// that sent (`pending-file-store.ts`, 454by) — a phone in the cupboard held
// every waiting file. Now each waiting file is an order of the travelling pot
// (`delivery-queue.ts`, family `file`), exactly as the text beside it: the
// TARGET DEVICE is the address, the `msgId` is the receipt and is never
// re-minted, counter and deadline are the pot's.
//
// WHAT TRAVELS IS THE REFERENCE, NEVER THE BYTES: `{ mediaId, fileName,
// fileMime, size, hash, groupId?, sentAt }`. The bytes lie in the media store
// (`chat-media.ts`) under the `mediaId` — the same id on every own device
// (the chat mirror carries it with the message). An entry that still came
// with bare bytes (`fileData`, a caller without a medium) is filed into the
// media store first, so the pot stays small whatever the file's size. A sister
// device that lacks the bytes leaves the order lying — missing bytes THERE are
// no „bytes gone" (cover 4352 slice 2 lets it fetch them).
//
// The old IndexedDB queue is read once at start and moved
// ({@link migrateLegacyFileQueue}); afterwards nothing writes it.

export interface PendingFile {
  msgId: string;
  /**
   * 879 / 4352b: where the bytes lie in the media store — the only way a
   * waiting file names its bytes. The order never carries them.
   */
  mediaId?: string;
  /**
   * Bare base64 bytes (no `data:` prefix) — ONLY on the way in
   * ({@link savePendingFile} files them into the media store) and in entries
   * of the old IndexedDB queue. Never stored in the pot.
   */
  fileData?: string;
  fileName: string;
  fileMime: string;
  /** 664: gesetzt bei einer Gruppen-Datei — Flush über `sendGroupFile`. */
  groupId?: string;
  /** 4352b: the file's size in bytes, as parked (a sister checks fetched bytes against it). */
  size?: number;
  /** 4352b: SHA-256 (hex) of the bytes, written a moment after parking (hashing a big file takes time). */
  hash?: string;
  /** 802 (4.77): erfolgreiche Sende-Durchläufe ohne Datei-Quittung — kontoweit (1817). */
  attempts?: number;
  /**
   * 1831: Bis wann diese Datei versucht wird (siehe {@link PendingMessage.triesUntil}).
   * Danach endet nur das Versuchen; die Bytes im Medien-Speicher bleiben
   * liegen, weil „erneut senden" sie braucht. 5743: der Auftrag selbst geht
   * nach der Haltezeit wie ein Text (`ended-orders.ts`); „erneut senden"
   * legt ihn dann aus dem Medium der Nachricht neu an (`sending-resend.ts`).
   */
  triesUntil?: number;
  /**
   * When the file was first sent (ms epoch) — every resend puts this on the
   * file head (`at` on `file_start`/`group_file_start`), so the receiver shows
   * when it was sent.
   */
  sentAt?: number;
  /**
   * 4352b: `true` when THIS device parked the order. Only there does a
   * missing medium mean „the bytes are gone" — on a sister device it means
   * „not fetched yet".
   */
  parkedHere?: boolean;
}

/** Nur die Datei-Sorten — im Topf liegen auch die anderen Warteschlangen. */
function fileOrders(target: string): DeliveryOrder[] {
  return loadOrdersOf(target, 'file');
}

/** Topf-Eintrag → das, was die Aufrufer der Datei-Queue seit jeher lesen. */
function asPendingFile(o: DeliveryOrder): PendingFile {
  const ord = o.order as Partial<PendingFile>;
  const out: PendingFile = {
    msgId: o.receipt,
    fileName: String(ord.fileName ?? ''),
    fileMime: String(ord.fileMime || 'application/octet-stream'),
  };
  if (typeof ord.mediaId === 'string' && ord.mediaId) out.mediaId = ord.mediaId;
  if (typeof ord.groupId === 'string' && ord.groupId) out.groupId = ord.groupId;
  if (typeof ord.size === 'number' && Number.isFinite(ord.size) && ord.size >= 0) out.size = ord.size;
  if (typeof ord.hash === 'string' && /^[0-9a-f]{64}$/.test(ord.hash)) out.hash = ord.hash;
  const n = attemptsOf(o);
  if (n > 0) out.attempts = n;
  if (typeof o.triesUntil === 'number') out.triesUntil = o.triesUntil;
  const sentAt = typeof ord.sentAt === 'number' ? ord.sentAt : Date.parse(o.queuedAt);
  if (Number.isFinite(sentAt) && sentAt > 0) out.sentAt = sentAt;
  out.parkedHere = !!o.createdBy && o.createdBy === (loadIdentity()?.deviceId ?? '');
  return out;
}

/**
 * The bytes of an entry that came with bare `fileData` — filed into the media
 * store so the order can name them. `null`: the store refused, nothing parked.
 */
async function fileBytesAsMedium(file: PendingFile): Promise<string | null> {
  if (file.mediaId) return file.mediaId;
  if (typeof file.fileData !== 'string' || !file.fileData) return null;
  const mediaId = newChatMediaId();
  const mime = file.fileMime || 'application/octet-stream';
  try {
    await putChatMedia({
      id: mediaId,
      kind: chatMediaKindOf('file', mime),
      origin: 'direct',
      dataUrl: `data:${mime};base64,${file.fileData}`,
      storedAt: new Date().toISOString(),
    });
    return mediaId;
  } catch {
    return null;
  }
}

/** The order's payload — the reference, never the bytes. */
function fileOrderPayload(file: PendingFile, mediaId: string, size: number | null): Record<string, unknown> {
  const entry: Record<string, unknown> = { mediaId, fileName: file.fileName, fileMime: file.fileMime };
  if (file.groupId) entry.groupId = file.groupId;
  if (typeof file.sentAt === 'number') entry.sentAt = file.sentAt;
  if (size !== null) entry.size = size;
  if (file.hash) entry.hash = file.hash;
  return entry;
}

/**
 * 4352b: the hash of a parked file, written into its order a moment later —
 * hashing a big file reads all of it (piecewise, `sha256-stream.ts`), and the
 * parking must not wait for that. Every own device gets it with the order.
 */
function noteFileHashLater(target: string, msgId: string, mediaId: string): void {
  void (async () => {
    const blob = await getChatMediaBlob(mediaId);
    if (!blob) return;
    const hash = await sha256HexOfBlob(blob);
    if (!fileOrders(target).some((o) => o.receipt === msgId)) return;
    updateOrder(target, msgId, (o) => (o.hash === hash ? o : { ...o, hash, size: blob.size }));
  })().catch(() => { /* no hash: a sister device then checks the size only */ });
}

/** Lädt die Datei-Wiederhol-Queue für einen Room — aus dem reisenden Topf (4352b). */
export async function loadPendingFiles(roomId: string): Promise<PendingFile[]> {
  const target = targetOfRoom(roomId);
  if (!target) return [];
  return fileOrders(target).map(asPendingFile);
}

/**
 * Legt eine Datei in die Wiederhol-Queue (454br). Gibt true zurück, wenn das
 * Vormerken geklappt hat. 802 (4.77): idempotent pro msgId — die
 * Outbox-first-Ablage (vor dem Senden) legt kein Doppel an. 4352b: in den
 * reisenden Topf, als Verweis auf den Medien-Speicher; bloße Bytes werden
 * vorher dort abgelegt.
 */
export async function savePendingFile(roomId: string, file: PendingFile): Promise<boolean> {
  // 1834 (Card 0.89): noted before the write, not after it. The target is a
  // recipient of this sending whether or not its entry could be stored.
  const target = targetOfRoom(roomId);
  if (!target) {
    console.error(`[4352b] savePendingFile: "${roomId}" ist kein Paar-Raum dieses Kontos — nichts vorgemerkt`);
    return false;
  }
  if (file.msgId) noteSendingParked(chatSending(file.msgId), target, file.msgId);
  if (fileOrders(target).some((o) => o.receipt === file.msgId)) return true;
  const mediaId = await fileBytesAsMedium(file);
  if (!mediaId) return false;
  let size: number | null = typeof file.size === 'number' ? file.size : null;
  if (size === null) {
    try { size = (await getChatMediaBlob(mediaId))?.size ?? null; } catch { size = null; }
  }
  // 1831: the deadline is stamped by the pot when the order arises.
  const ok = enqueueOrder('file', file.groupId ? 'group-file' : 'file', target, file.msgId, fileOrderPayload(file, mediaId, size), file.attempts ?? 0);
  if (ok && typeof file.triesUntil === 'number') setOrderDeadlines(target, file.triesUntil, file.msgId);
  if (ok && !file.hash) noteFileHashLater(target, file.msgId, mediaId);
  return ok;
}

/**
 * 802 (4.77): zählt einen erfolgreichen Sende-Durchlauf ohne Datei-Quittung und gibt
 * den neuen kontoweiten Stand zurück (0, wenn nicht gefunden).
 *
 * 6369: for the resend run that read this file from the file queue itself
 * ({@link loadPendingFiles}) — it no longer reads all file orders again to
 * find it. Each such read re-sent the whole list out of the core and parsed it
 * anew (the held counter had changed it), once per file. An order gone
 * meanwhile counts nothing (the core answers 0).
 */
export function bumpQueuedFileAttempts(roomId: string, msgId: string): number {
  const target = targetOfRoom(roomId);
  return target ? noteAttempt(target, msgId) : 0;
}

/**
 * 1831: Setzt die Frist der wartenden Dateien eines Raums — ohne `until` nur
 * für Einträge ohne Frist (**S15**), mit `until` alle darauf herunter (**S2**).
 * Through the pot, so the change reaches my other devices with the order.
 */
export async function setPendingFileDeadlines(roomId: string, until?: number): Promise<void> {
  const target = targetOfRoom(roomId);
  if (!target) return;
  // 6369: without `until` only orders WITHOUT a deadline get one, from their
  // own row — the same for every family, so one pass over the target does it
  // (as `setPendingOrderDeadlines`). One pass per file read and copied the
  // whole queue once per waiting file, on every resend run.
  if (until === undefined) { setOrderDeadlines(target); return; }
  for (const o of fileOrders(target)) setOrderDeadlines(target, until, o.receipt);
}

/** 1831: Beendet das Versuchen für GENAU EINE wartende Datei. */
export async function endPendingFileTrying(roomId: string, msgId: string, until: number = Date.now()): Promise<void> {
  const target = targetOfRoom(roomId);
  if (!target || !fileOrders(target).some((o) => o.receipt === msgId)) return;
  setOrderDeadlines(target, until, msgId);
}

/**
 * 6369: {@link endPendingFileTrying} for the resend run that read this file
 * from the file queue itself — no second read of all file orders per file.
 * (A refusal from the other side keeps the checked form: it names an id the
 * peer chose, and only a FILE of this room may end by it.)
 */
export function endQueuedFileTrying(roomId: string, msgId: string, until: number = Date.now()): void {
  const target = targetOfRoom(roomId);
  if (target) setOrderDeadlines(target, until, msgId);
}

/**
 * Entfernt zugestellte Dateien aus der Wiederhol-Queue und gibt die WIRKLICH
 * entfernten Einträge zurück (1758). Only the file orders: the same receipt
 * call also reaches the text queue, and each clears its own.
 */
export async function removePendingFiles(roomId: string, deliveredIds: string[]): Promise<PendingFile[]> {
  const target = targetOfRoom(roomId);
  if (!target || deliveredIds.length === 0) return [];
  const ids = new Set(deliveredIds);
  const mine = fileOrders(target).filter((o) => ids.has(o.receipt)).map((o) => o.receipt);
  if (mine.length === 0) return [];
  return removeOrders(target, mine).filter((o) => o.family === 'file').map(asPendingFile);
}

/**
 * 1834 (Card 0.89): send a waiting file again — a new deadline and a fresh
 * counter, only if its trying has ENDED. Since 4352b through the pot's round,
 * so „send again" reaches my other devices as well.
 */
export async function resendPendingFile(roomId: string, msgId: string, now: number = Date.now()): Promise<boolean> {
  const target = targetOfRoom(roomId);
  if (!target) return false;
  const o = fileOrders(target).find((x) => x.receipt === msgId);
  if (!o || typeof o.triesUntil !== 'number' || now < o.triesUntil) return false;
  return resendOrder(target, msgId, now);
}

/** 1834 (Card 0.89): every waiting file, over all targets — each under MY room to it. */
export async function loadAllPendingFiles(): Promise<Array<{ roomId: string; file: PendingFile }>> {
  const out: Array<{ roomId: string; file: PendingFile }> = [];
  for (const target of targetsWithOrders()) {
    const room = roomOfTarget(target);
    if (!room) continue;
    for (const o of fileOrders(target)) out.push({ roomId: room, file: asPendingFile(o) });
  }
  return out;
}

/**
 * Are the bytes of a waiting file still on this device? (1831n, 1834w)
 *
 * The same question the resend branch asks before it gives up on an entry
 * (`pendingFileSource` in `use-p2p-handlers.ts`), and the same answer: a
 * `mediaId` whose blob does not resolve counts as gone. An unreadable media
 * store answers „still there": a reason shown in doubt would be a false one.
 * 4352b: on a sister device (`parkedHere` false) missing bytes are „not here
 * yet", never „gone" — the answer is `true` there.
 */
export async function pendingFileHasBytes(f: Pick<PendingFile, 'fileData' | 'mediaId' | 'parkedHere'>): Promise<boolean> {
  if (f.mediaId) {
    try { return (await getChatMediaBlob(f.mediaId)) !== null || f.parkedHere === false; } catch { return true; }
  }
  return !!f.fileData;
}

/**
 * Only the DIRECT files of a pair room — the circle files to the same device
 * stay (1875). Writes only when there was a direct file to take away.
 */
export async function clearDirectPendingFiles(roomId: string): Promise<void> {
  const target = targetOfRoom(roomId);
  if (!target) return;
  const direct = fileOrders(target).filter((o) => !(o.order as { groupId?: unknown }).groupId).map((o) => o.receipt);
  if (direct.length > 0) removeOrders(target, direct);
}

/**
 * 4352b: the old device-local file queue (`pending-file-store.ts`, IndexedDB)
 * moved into the pot — once, at start. Counter and deadline go along (1817p,
 * 1831t: a move is no new sending). An entry with bare bytes gets its medium
 * first; one whose bytes are gone moves without (it then shows as „nicht
 * zugestellt", as before). Only a room whose every entry moved is emptied —
 * whatever could not move stays the only copy.
 */
export async function migrateLegacyFileQueue(): Promise<number> {
  let moved = 0;
  let rooms: string[];
  try { rooms = await idbAllRoomIdsWithFiles(); } catch { return 0; }
  for (const roomId of rooms) {
    try {
      const target = targetOfRoom(roomId);
      if (!target) continue;
      const left: PendingFile[] = [];
      for (const f of await idbGetFiles(roomId)) {
        if (!f?.msgId) continue;
        if (fileOrders(target).some((o) => o.receipt === f.msgId)) continue;
        const mediaId = await fileBytesAsMedium(f);
        if (!mediaId && typeof f.fileData === 'string' && f.fileData) { left.push(f); continue; }
        const payload = mediaId
          ? fileOrderPayload(f, mediaId, null)
          : { fileName: f.fileName, fileMime: f.fileMime, ...(f.groupId ? { groupId: f.groupId } : {}), ...(typeof f.sentAt === 'number' ? { sentAt: f.sentAt } : {}) };
        if (!enqueueOrder('file', f.groupId ? 'group-file' : 'file', target, f.msgId, payload, f.attempts ?? 0)) { left.push(f); continue; }
        if (typeof f.triesUntil === 'number') setOrderDeadlines(target, f.triesUntil, f.msgId);
        if (mediaId) noteFileHashLater(target, f.msgId, mediaId);
        moved++;
      }
      await idbPutFiles(roomId, left);
    } catch (e) {
      console.warn('[4352b] legacy file queue skipped', roomId, e);
    }
  }
  return moved;
}

// ── Pending-Chat-Clear (Outbox für 'Für beide löschen' wenn Peer offline) ────

const PENDING_CLEAR_PREFIX = 'aregoland_pend_clear_';
const pendingClearKey = localKeyFamily(PENDING_CLEAR_PREFIX, {
  stays: "transport",
  why: "4349: alte Marke für einen ausstehenden „für beide löschen“-Befehl — wird beim Start einmal in den reisenden Topf (`delivery_order`) gelegt und dann entfernt.",
});

// Declared here for the door list (card 0.78); the core names the key itself.
// 4349: the waiting „delete for both" lies in the travelling pot
// (`chat-signals.ts`, queue `clear`); the old mark is only read once to move it.
void pendingClearKey;

/**
 * Lokales Aufräumen beim Chatverlauf-Löschen.
 * Entfernt History und alle ausstehenden Nachrichten für diesen Room.
 * Wird sowohl beim eigenen „Nur lokal/Für beide löschen" als auch beim
 * Empfang eines `chat_clear`-Signals vom Peer aufgerufen.
 *
 * 1875e: THE CIRCLE ENTRIES OF A PAIR ROOM STAY — circle text and circle
 * files waiting for this device. None of the pair-room callers acts on a
 * circle: removing a contact (`person-purge.ts`, `contact-tombstone-prune.ts`)
 * ends the 1:1 relation, and deleting the 1:1 history (`ChatScreen.tsx`, or the
 * peer's `chat_clear` in `use-p2p-handlers.ts`) deletes the 1:1 conversation —
 * the circle post's history lives under the circle id. For the peer's
 * `chat_clear` it is sharper still: the other person would decide over MY
 * circle post (**P9**). A circle room passed in (`group-teardown.ts`) finds no
 * pair-room entries at all.
 *
 * Die Bytes der Bilder und Sprachnachrichten liegen NICHT im Verlauf, sondern
 * im Medien-Speicher (`chat-media.ts`) — den Verlauf zu löschen räumt sie also
 * nicht mit weg. Ohne diesen Griff bliebe von einem gelöschten Chat genau das
 * liegen, was man am wenigsten liegen lassen will: die Bilder. Sie wandern
 * sonst sogar weiter in die Sicherung (`chatMediaBinarySource`). Darum werden
 * die Medien-Ids VOR dem Löschen eingesammelt — danach ist der Verlauf weg und
 * mit ihm der einzige Verweis auf sie.
 */
export function clearChatLocal(roomId: string): void {
  const mediaIds = loadHistory(roomId)
    .map((m) => m.mediaId)
    .filter((id): id is string => !!id);
  clearHistory(roomId);
  clearPendingMessages(roomId);
  clearEditPending(roomId);        // wartende Text-Korrekturen mit-räumen
  // 2912w: IndexedDB may be unavailable — swallow, the sweeper picks up leftovers.
  void clearDirectPendingFiles(roomId).catch(() => {});  // 454br/454by — async (IndexedDB); 1875e: circle files stay
  clearContactHistory(roomId);     // 802 (4.77): Sende-Historie mit-räumen
  void deleteChatMedia(mediaIds).catch(() => {});
}

/**
 * 3301 (H4c): a further own identity ended here (`forgetProfileHere`) — its
 * conversations go with it: rows, histories, waiting sends.
 */
export function forgetIdentityChats(identityId: string): void {
  if (!identityId) return;
  const r = peopleAct<{ rooms: string[]; changed: boolean }>("chats", { op: "forget", identity: identityId });
  for (const room of r.rooms) clearChatLocal(room);
  if (r.changed) notifyChatsChanged();
}

/** Prüft, ob ein Room speicherbar ist (1:1 oder Gruppe). */
export function isPersistableRoom(roomId: string): boolean {
  return isStorableRoom(roomId);
}

// ── Contact-Status (Berechtigungssystem) ─────────────────────────────────────
//
//  'mutual'  — beide haben sich gegenseitig hinzugefügt → voller Chat
//  'pending' — nur der andere hat mich hinzugefügt, ich muss zurück hinzufügen → lesen, nicht schreiben
//  'removed' — der andere hat mich entfernt → Chat sichtbar aber gesperrt
//

const STATUS_KEY = localKey("aregoland_contact_status", {
  stays: "cache",
  why: "Beziehungs-Stand je Kontakt, der aus eigenem Hinzufügen und den Rückmeldungen des Kontakts auf jedem Gerät entsteht.",
});

export type ContactStatus = 'mutual' | 'pending' | 'removed';

// Declared here for the door list (card 0.78); the core names the key itself.
void STATUS_KEY;

export function loadContactStatuses(): Record<string, ContactStatus> {
  return JSON.parse(peopleAsk<string>("chats", { q: "statuses" })) as Record<string, ContactStatus>;
}

export function getContactStatus(deviceId: string): ContactStatus | null {
  const t = peopleAsk<string | null>("chats", { q: "status", id: deviceId });
  return t === null ? null : (JSON.parse(t) as ContactStatus);
}

export function setContactStatus(deviceId: string, status: ContactStatus): void {
  peopleAct("chats", { op: "setStatus", id: deviceId, status });
}

export function deleteContactStatus(deviceId: string): void {
  peopleAct("chats", { op: "deleteStatus", id: deviceId });
}

/** Entfernt einen einzelnen Chat aus der persistierten Chat-Liste */
export function removePersistedChat(chatId: string): void {
  if (!peopleAct<{ changed: boolean }>("chats", { op: "remove", id: chatId }).changed) return;
  // Ohne dieses Ereignis bliebe die entfernte Karte in jeder offenen Liste
  // stehen, bis irgendetwas anderes sie neu aufbaut — im Kreis (11.26) und beim
  // Abgleich von einem Zweitgerät ist das der Normalfall, nicht die Ausnahme.
  notifyChatsChanged();
}
