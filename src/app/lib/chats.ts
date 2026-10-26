/** Persistente Chat-Liste + Nachrichtenverlauf — localStorage, kein Server */

import { clockStamp } from "@/app/lib/clock-format";
import { idbGetFiles, idbPutFiles, idbAllRoomIdsWithFiles } from './pending-file-store';
import { isMovedAwayGroupId } from '@/app/lib/group-move-log';
import { groupRemovedByMe } from '@/app/lib/group-removal';
import { isGroupRoomId } from '@/app/lib/room-id';
import { readWireReply, type WireReply } from "@/app/lib/reply-quote";
import { deleteChatMedia } from '@/app/lib/chat-media';
import { clearContactHistory } from '@/app/lib/contact-delivery';
import { clearEditPending } from '@/app/lib/edit-pending';
import { noteChatStorageTrimmed, noteChatStorageUnsaved, clearChatStorageState } from '@/app/lib/chat-storage-state';
import { claimStoredYesIssuer, notYetFiled, type NotFiledVerdict } from '@/app/lib/receipt-verdict';
import { writeLocal, localKey, localKeyFamily, type LocalKey, localStorageKeys, listLocalKeys, readLocal, storedUnchanged } from "@/app/lib/local-store";
import {
  enqueueOrder, loadOrdersOf, noteAttempt, removeOrders, setOrderDeadlines,
  targetsWithOrders, updateOrder, isCircleOrder, type DeliveryOrder,
  targetOfRoom as queueTargetOfRoom, roomOfTarget, attemptsOf, loadOrders,
} from "@/app/lib/delivery-queue";
import { knownKind, missingTriesUntil, triesUntilFor, tryingEndedFor } from "@/app/lib/delivery-pipeline";
import { chatSending, noteSendingParked } from "@/app/lib/sending-ledger";
import { getChatMediaBlob } from '@/app/lib/chat-media';
import { loadIdentity } from "@/app/auth/identity";
import { ownIdentityForRoom } from "@/app/lib/identities/haus-identity";
import { furtherIdentityOfDevice } from "@/app/lib/identities/keys";
import { findIdentityContact } from "@/app/lib/identities/identity-contacts";
import { isHiddenConversation } from "@/app/lib/identities/hidden-identities";
import { cardsReady, CoreCard, CoreRefused, queryCard } from "@/app/lib/core/app-core";
import { kreisIdentityId } from "@/app/lib/identities/kreis-identity";
import { listIdentities } from "@/app/lib/identities/registry";
import { loadContacts } from "@/app/auth/contacts";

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

function notifyChatsChanged(): void {
  try {
    window.dispatchEvent(new CustomEvent(CHATS_CHANGED_EVENT));
  } catch { /* kein window (Test/Worker) */ }
}

export function loadPersistedChats(): PersistedChat[] {
  try {
    return JSON.parse(readLocal(CHATS_KEY) ?? '[]');
  } catch {
    return [];
  }
}

/**
 * Returns `false` only when the list did not land in the key store (2117) — a
 * caller that removes something on the strength of this call has to know. A
 * chat that is deliberately turned away (moved or removed group) counts as
 * done: there is nothing to keep for it.
 */
export function savePersistedChat(chat: PersistedChat): boolean {
  // 1414: Eine umgezogene Gruppen-Kennung bekommt keine Karte mehr. Dritter und
  // letzter Weg zurück (nach Meta und Mitgliedern): ein spätes Paket legte sonst
  // eine sichtbare Zeile in der Liste an, die zu einer Gruppe gehört, die es
  // hier nicht mehr gibt — ein Chat, in dem nichts geht und der nichts erklärt.
  if (isMovedAwayGroupId(chat.id)) return true;
  // 1599: Und dasselbe für die ENTFERNTE Gruppe, aus demselben Grund. Meta und
  // Mitglieder weisen sie schon ab; ohne diese Zeile bliebe die Karte übrig —
  // im Kreis steht die Gruppe damit weiter in der Liste (`loadKreisGroupChats`
  // filtert nur System-Gruppen), und genau das war zu sehen.
  if (groupRemovedByMe(chat.id)) return true;
  const all = loadPersistedChats();
  const idx = all.findIndex((c) => c.id === chat.id);
  // 3301 (H5c): a group row carries the own identity the group knows, from its
  // member list — the tag outlives my entry when I am taken out, so the group
  // never falls back to the page (`kreisIdentity`).
  const tag = chat.isGroup && !chat.identityId && !all[idx]?.identityId ? kreisIdentityId(chat.id) : null;
  if (idx >= 0) {
    all[idx] = { ...all[idx], name: chat.name, avatarUrl: chat.avatarUrl, roomId: chat.roomId, ...(tag ? { identityId: tag } : {}) };
  } else {
    all.unshift(tag ? { ...chat, identityId: tag } : chat);
  }
  // 2831i: the Kreis reads its groups from this list. A group taken in while the
  // Kreis stood open wrote its meta (which does announce) before this row, so
  // the screen redrew without the group and only showed it after a reload.
  const stored = writeLocal(CHATS_KEY, JSON.stringify(all));
  if (stored) notifyChatsChanged();
  return stored;
}

/**
 * **2098y — die fehlende Zeile zu einem Kontakt, der schon hier steht.**
 *
 * Nach der Geräte-Kopplung liegt auf dem neuen Gerät der VERLAUF (er reist, und
 * er wird sogar auf den eigenen Paar-Raum umgeschlüsselt) — die Zeile in
 * `aregoland_chats` aber nicht: sie trägt Vorschau, Sortierung und den
 * Ungelesen-Zähler, und die sind GERÄTE-Sache. Dann steht in Menschen ein „—",
 * während die Nachricht im Chat darunter lesbar ist.
 *
 * Und es heilt nicht (gemessen): `updateChatLastMessage` wie
 * {@link applyMirroredChatPreview} steigen bei fehlender Zeile beide sofort aus,
 * eine spätere Nachricht ändert daran nichts. Die Zeile entsteht sonst nur beim
 * VERKNÜPFEN eines Kontakts (`contact-link.ts`) — und das passiert auf dem
 * gekoppelten Gerät nie, dort kommen die Kontakte über ihren eigenen Kanal.
 *
 * **Nur für einen Kontakt, der lokal schon steht.** Das hält genau den Grund
 * ein, aus dem der Spiegel keine Chats anlegt: er soll keine KONTAKTE erfinden.
 * Hier wird keiner erfunden — ein vorhandener bekommt seine Zeile. Ohne Kontakt
 * passiert weiterhin nichts, ein fremder Absender läuft also unverändert über
 * `menschen-unknown.ts`.
 */
function rowForKnownContact(id: string, roomId: string): PersistedChat | null {
  const kontakt = loadContacts().find((c) => c.deviceId === id);
  if (!kontakt) return null;
  return {
    id,
    name: kontakt.displayName,
    avatarUrl: "",
    isGroup: false,
    lastMessage: "",
    time: "",
    sortKey: 0,
    unreadCount: 0,
    roomId,
  };
}

/** Der Paar-Raum dieses Geräts mit einem Gegenüber (dieselbe Ableitung wie überall). */
function pairRoomWith(id: string): string | null {
  const me = loadIdentity()?.deviceId;
  return me ? [me, id].sort().join(":") : null;
}

/**
 * `at` — the moment the newest message stands for (its stored `at`: a contact's
 * send time, clamped by `message-time.ts`). The row shows that time instead of
 * the arrival, and sorts by it; it never moves back behind the row's own last
 * moment, so a late message cannot push its chat below where it stood. Without
 * `at` the row takes this device's now, as before.
 */
export function updateChatLastMessage(id: string, text: string, at?: number): void {
  const all = loadPersistedChats();
  let idx = all.findIndex((c) => c.id === id);
  if (idx < 0) {
    // 2098y: fehlt die Zeile, aber der Kontakt steht hier — dann anlegen.
    const raum = pairRoomWith(id);
    const neu = raum ? rowForKnownContact(id, raum) : null;
    if (!neu) return;
    all.push(neu);
    idx = all.length - 1;
  }
  const shown = typeof at === "number" && Number.isFinite(at) && at > 0
    ? Math.max(at, all[idx].sortKey || 0)
    : Date.now();
  const updated: PersistedChat = {
    ...all[idx],
    lastMessage: text,
    time: clockStamp(shown),
    sortKey: shown,
  };
  all.splice(idx, 1);
  all.unshift(updated);
  writeLocal(CHATS_KEY, JSON.stringify(all));
  notifyChatsChanged();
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
function rowForMirroredRoom(roomId: string, identityId?: string): PersistedChat | null {
  // 3301 (H4c): a room of a further own identity gets its row only for a peer
  // that is that identity's contact — the same rule as below, its own list.
  const identityRow = identityChatRowFor(roomId);
  if (identityRow) {
    const contact = findIdentityContact(identityRow.identityId!, identityRow.peerId!);
    return contact ? { ...identityRow, name: contact.displayName } : null;
  }
  // 3301 (H5g): a profile's conversation that travelled to a device without
  // its keys — its row all the same (read here, sent from where its keys are).
  if (identityId) {
    const own = new Set(listIdentities().find((r) => r.id === identityId)?.deviceIds ?? []);
    const peerId = roomId.split(":").find((side) => !own.has(side));
    const contact = peerId ? findIdentityContact(identityId, peerId) : null;
    if (!peerId || !contact) return null;
    return {
      id: identityChatId(identityId, peerId), peerId, identityId,
      name: contact.displayName, avatarUrl: '', isGroup: false, lastMessage: '', time: '', sortKey: 0, unreadCount: 0, roomId,
    };
  }
  const me = loadIdentity()?.deviceId;
  const teile = roomId.split(":");
  const gegenueber = !isGroupRoomId(roomId) && me && teile.length === 2
    ? teile.find((t) => t !== me)
    : undefined;
  return gegenueber ? rowForKnownContact(gegenueber, roomId) : null;
}

/** Uhrzeit-Etikett einer Zeile. Ohne brauchbare Zeit lieber leer als 01:00. */
function timeLabel(at: number): string {
  return at > 0 ? clockStamp(at) : "";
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
  const all = loadPersistedChats();
  const idx = all.findIndex((c) => c.roomId === roomId);
  if (idx < 0) {
    const neu = rowForMirroredRoom(roomId, identityId);
    if (!neu) return;
    all.push({ ...neu, lastMessage: text, time: timeLabel(at), sortKey: at });
  } else {
    // Nur eine wirklich jüngere Nachricht darf eine bestehende Zeile bewegen.
    if (!(at > all[idx].sortKey)) return;
    all[idx] = { ...all[idx], lastMessage: text, time: timeLabel(at), sortKey: at };
  }
  // Die Reihenfolge im Array bleibt, wie sie war — sortiert wird an der Anzeige
  // über `sortKey` (`menschen.ts`, `KreisScreen`). Ein `unshift` wie im
  // Live-Weg würde hier eine Reihenfolge behaupten, die nicht gemeint ist.
  writeLocal(CHATS_KEY, JSON.stringify(all));
  notifyChatsChanged();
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
  const all = loadPersistedChats();
  let idx = all.findIndex((c) => c.roomId === roomId);
  if (idx < 0) {
    const neu = rowForMirroredRoom(roomId, identityId);
    if (!neu) return;
    all.push(neu);
    idx = all.length - 1;
  }
  const now = new Date();
  const updated: PersistedChat = {
    ...all[idx],
    lastMessage: text,
    time: clockStamp(now),
    sortKey: now.getTime(),
  };
  all.splice(idx, 1);
  all.unshift(updated);
  writeLocal(CHATS_KEY, JSON.stringify(all));
  notifyChatsChanged();
}

/** Ungelesene Nachrichten um 1 erhöhen (ohne lastMessage zu ändern) */
export function incrementChatUnread(id: string): void {
  const all = loadPersistedChats();
  const idx = all.findIndex((c) => c.id === id);
  if (idx < 0) return;
  all[idx] = { ...all[idx], unreadCount: all[idx].unreadCount + 1 };
  writeLocal(CHATS_KEY, JSON.stringify(all));
  notifyChatsChanged();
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
  const all = loadPersistedChats();
  const idx = all.findIndex((c) => c.id === id);
  if (idx < 0 || all[idx].unreadCount === 0) return;
  all[idx] = { ...all[idx], unreadCount: 0 };
  writeLocal(CHATS_KEY, JSON.stringify(all));
  notifyChatsChanged();
}

/**
 * 3495j: Read on another own device — at most `count` stay unread (the
 * contact's messages after the reader's newest). Never raises the count.
 */
export function lowerChatUnread(id: string, count: number): void {
  const all = loadPersistedChats();
  const idx = all.findIndex((c) => c.id === id);
  const next = Math.max(0, Math.floor(count));
  if (idx < 0 || all[idx].unreadCount <= next) return;
  all[idx] = { ...all[idx], unreadCount: next };
  writeLocal(CHATS_KEY, JSON.stringify(all));
  notifyChatsChanged();
}

/** Summe aller ungelesenen Nachrichten über alle Chats */
export function getTotalUnread(): number {
  // NUR 1:1 (Aras 1039e): Gruppen stehen nicht mehr in der Menschen-Liste, also
  // darf ihr Zähler auch nicht an der Menschen-Kachel hängen — er meldete sonst
  // Nachrichten, die unter Menschen gar nicht auffindbar sind. Die Gruppen zählt
  // {@link getGroupUnread} an der Kreis-Kachel.
  // 3301 (H5b): nor a hidden identity's — the tile counts what the list shows.
  return loadPersistedChats().reduce((sum, c) => (c.isGroup || isHiddenConversation(c) ? sum : sum + c.unreadCount), 0);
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
const historyKey = localKeyFamily(HISTORY_PREFIX, { travels: "pot", pot: "chat_message" });
const MAX_MESSAGES = 500;

/**
 * Ein speicherbarer Room ist entweder eine 1:1-Pair-Room (`id1:id2`) oder
 * ein Gruppen-Raum — was das ist, entscheidet die zentrale Weiche
 * (`room-id.ts`: `group-…` wie `fg-…`). Mock-/Ein-Wort-IDs werden weiterhin
 * nicht persistiert — das hält Demo-Daten aus dem lokalen History-Topf.
 */
function isStorableRoom(roomId: string): boolean {
  return roomId.includes(':') || isGroupRoomId(roomId);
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

/** Lädt den Nachrichtenverlauf eines speicherbaren Rooms (1:1-Pair oder Gruppen-Room). */
export function loadHistory(roomId: string): StoredMessage[] {
  if (!isStorableRoom(roomId)) return [];
  try {
    const raw = readLocal(HISTORY_PREFIX + roomId);
    if (raw === null) return [];
    let hit = parsedHistories.get(roomId);
    if (hit?.raw === raw) {
      // Newest last, so the oldest falls out first.
      parsedHistories.delete(roomId);
    } else {
      const parsed: unknown = JSON.parse(raw);
      hit = { raw, messages: Array.isArray(parsed) ? (parsed as StoredMessage[]) : [] };
      if (parsedHistories.size >= HISTORY_PARSED_KEEP) parsedHistories.delete(parsedHistories.keys().next().value!);
    }
    parsedHistories.set(roomId, hit);
    // Copies: callers change the entries they get (status, text) and the list.
    return hit.messages.map((m) => ({ ...m }));
  } catch {
    return [];
  }
}

/** Räume, für die schon vor inline-Medien gewarnt wurde — einmal je Sitzung genügt. */
const inlineMediaWarnedRooms = new Set<string>();

/**
 * Schreibt den größten Rest des Verlaufs, der noch ins Kontingent passt, und
 * meldet, wie viele Nachrichten das sind (0 = nicht einmal die jüngste passt).
 * Die jüngsten bleiben immer — sie sind der Grund für den Schreibvorgang.
 *
 * Warum gesucht und nicht einfach grob gekürzt: jede weggeworfene Nachricht ist
 * für IMMER weg, die holt kein Server zurück (eiserne Regel). Feste Stufen
 * (200 → 50 → 10) würden bei einem Verlauf, von dem 88 gepasst hätten, auf 50
 * springen und 38 Nachrichten ohne Not vernichten. Darum halbiert sich die
 * Suche an die Grenze heran: passt ein Rest, wird ein größerer versucht, sonst
 * ein kleinerer. Das kostet ein gutes Dutzend Versuche statt einer Handvoll —
 * im Notfall, in dem wir hier sind, ist das der bessere Tausch.
 *
 * Dass die Suche gilt, hängt daran, dass ein kürzerer Rest nie mehr Platz
 * braucht als ein längerer: sie ist eine Teilmenge derselben Nachrichten.
 * Der zuletzt erfolgreiche Schreibvorgang ist dabei immer der größte — nach
 * jedem Erfolg sucht die Schleife nur noch oberhalb davon weiter.
 */
function writeLargestFittingHistory(key: LocalKey, capped: StoredMessage[]): number {
  let lo = 1;
  let hi = capped.length - 1;
  let kept = 0;
  while (lo <= hi) {
    const mid = Math.floor((lo + hi) / 2);
    // 1445: Der ehrliche Schreibweg wirft nicht, er MELDET — die Suche hängt
    // jetzt am Rückgabewert. Am Verfahren ändert das nichts.
    if (writeLocal(key, JSON.stringify(capped.slice(-mid)))) {
      kept = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return kept;
}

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

/** Meldet den Geräte-Spiegel an (nur `chat-mirror-sync.ts`). */
export function setHistoryMirror(mirror: HistoryMirror | null): void {
  historyMirror = mirror;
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

function historyWrite(roomId: string, outcome: HistoryWrite['outcome'], stored: StoredMessage[]): HistoryWrite {
  const ids = new Set(stored.map((m) => m.id));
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
  return loadHistory(roomId).some((m) => m.id === messageId)
    ? stored(roomId, messageId)
    : notYetFiled(HISTORY_NOT_STORED_WHY.gone);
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

  // Laut werden, wenn Medien-Bytes inline durchrutschen. Anders als der
  // Haus-Chat (`saveSpaceChatMessage`), der `externalizeMedia` INTERN erzwingt,
  // ist dieser Pfad synchron und verlässt sich darauf, dass jeder Aufrufer die
  // Bytes vorher auslagert — der 1:1-Chat braucht dafür Aufrufer-Wissen
  // (Kontakt-Nachricht → `externalizeMedia`, eigenes gespiegeltes Gerät →
  // `internalizeMedia`), das hier drin nicht zu haben ist. Vergisst ein
  // künftiger Aufrufer das Auslagern, landete früher STILL ein mehrere MB großes
  // Bild im ~5-MB-localStorage — genau die Quota-Bombe, gegen die die Trennung
  // gebaut wurde. Ein `fileData` ohne `mediaId` ist dieser Fall (der seltene
  // IndexedDB-Ausfall-Rückfall trägt ebenfalls keines, ist dann aber zu Recht
  // laut). Nicht geworfen und nichts gekürzt: die Nachricht ginge sonst verloren
  // — den Verlauf holt kein Server zurück (eiserne Regel); es geht ums
  // Bescheidwissen, nicht ums Blockieren.
  if (!inlineMediaWarnedRooms.has(roomId) && messages.some((m) => m.fileData && !m.mediaId)) {
    inlineMediaWarnedRooms.add(roomId);
    console.warn(
      `[chat] saveHistory(${roomId}): Nachricht mit fileData aber ohne mediaId — ` +
      `das Medium landet inline im localStorage. Vor saveHistory externalizeMedia() ` +
      `aufrufen (chat-media.ts); rutscht es doch durch, ist entweder der Aufruf ` +
      `vergessen oder der Medien-Speicher war nicht verfügbar.`,
    );
  }

  const key = historyKey(roomId);
  const capped = messages.slice(-MAX_MESSAGES);

  // Was ist an diesem Schreibvorgang NEU? Gefragt wird der Speicher, nicht ein
  // Merker: der Aufrufer reicht immer den ganzen Verlauf herein, und was schon
  // dasteht, ist entweder alt oder gerade erst von einem eigenen Gerät
  // hereingespiegelt worden. Damit sät sich der Spiegel von selbst — ein
  // geöffneter alter Chat schickt nicht seine ganze Historie los, und ein
  // gespiegelter Eintrag kann nicht zurück-echoen, weil er beim Zurückschreiben
  // längst im Speicher steht.
  const mirror = opts?.mirror === false ? null : historyMirror;
  const knownIds = mirror ? new Set(loadHistory(roomId).map((m) => m.id)) : null;
  /**
   * Spiegelt, was wirklich geschrieben wurde — `kept` ist die Zahl der am Ende
   * stehenden Nachrichten. Was das Kürzen unten weggeworfen hat, liegt nicht da
   * und wird darum auch nicht behauptet (**P16**). Der Spiegel darf das
   * Speichern nie zu Fall bringen: er läuft NACH dem Schreiben und in einem
   * Fangnetz.
   */
  const mirrorWritten = (kept: number): void => {
    if (!mirror || !knownIds) return;
    for (const m of capped.slice(capped.length - kept)) {
      if (knownIds.has(m.id)) continue;
      try { mirror(roomId, m); } catch { /* Spiegeln ist best-effort */ }
    }
  };

  const json = JSON.stringify(capped);
  // 3796: the same text already stands in the key store — nothing to write.
  // Every receipt set a status that was already set and wrote the whole
  // conversation anew (safari-mac: 96–202 writes of ~90k in its start minute).
  // Not while a refused stand lies on the shelf: then the store must take it.
  if (storedUnchanged(key, json)) {
    clearChatStorageState(roomId);
    return historyWrite(roomId, 'written', capped);
  }
  if (writeLocal(key, json)) {
    // Es passt wieder — ein früherer Engpass ist damit vorbei.
    clearChatStorageState(roomId);
    mirrorWritten(capped.length);
    return historyWrite(roomId, 'written', capped);
  }
  // Kontingent voll — stufenweise kürzen, siehe unten.

  // Lieber die ältesten Nachrichten verlieren als den ganzen Raum: ohne das
  // Kürzen käme auch die GERADE eingetroffene Nachricht nie an.
  const kept = writeLargestFittingHistory(key, capped);
  if (kept > 0) {
    // Der Zustand wird gemerkt, nicht eingeblendet: angezeigt wird er über dem
    // betroffenen Verlauf und bleibt dort stehen (`chat-storage-state.ts`).
    noteChatStorageTrimmed(roomId);
    mirrorWritten(kept);
    return historyWrite(roomId, 'trimmed', capped.slice(capped.length - kept));
  }

  // Nicht einmal die jüngste Nachricht allein passt. Nichts mehr zu kürzen,
  // also melden: hier geht gerade eine Nachricht verloren.
  //
  // Gewollt, kein Fehler (3546f): der abgelehnte Stand liegt da schon auf dem
  // Nachhol-Brett (`placeLocal` → 1889x), und `loadHistory` liest ihn über
  // `readLocal` — die Nachricht steht also im Chat, obwohl hier 'unsaved'
  // steht. Trotzdem bleibt es 'unsaved': keine Quittung, der Absender behält
  // sie und sendet nach (drüben entdoppelt), und der Hinweis „nicht
  // gespeichert" warnt ehrlich, dass der Speicher voll ist. Das Brett ist
  // gedeckelt und kein Beleg der Ablage; abgelegt ist erst der Schlüssel-Speicher.
  noteChatStorageUnsaved(roomId);
  return historyWrite(roomId, 'unsaved', []);
}

/** Löscht den Verlauf eines Rooms (Chatverlauf löschen) */
export function clearHistory(roomId: string): void {
  localStorage.removeItem(HISTORY_PREFIX + roomId);
}

/**
 * Multi-Device (506, Phase 4c): alle Rooms, für die lokal ein Nachrichtenverlauf
 * existiert. Quelle für den Chat-Spiegel-Snapshot (chat-mirror-sync.ts), der einem
 * neu verknüpften / offline gewesenen eigenen Gerät die jüngste Historie nachreicht.
 */
export function listHistoryRoomIds(): string[] {
  const ids: string[] = [];
  for (const key of localStorageKeys()) {
    if (key.startsWith(HISTORY_PREFIX)) ids.push(key.slice(HISTORY_PREFIX.length));
  }
  return ids;
}

/** Aktualisiert den Status bestimmter Nachrichten in der History */
export function updateMessagesStatus(
  roomId: string,
  msgIds: string[],
  newStatus: StoredMessage['status'],
): void {
  const history = loadHistory(roomId);
  const idSet = new Set(msgIds);
  let changed = false;
  for (const msg of history) {
    // 3796: only a status that really changes — a receipt for a message
    // already „delivered" (sent ones are set so at once) writes nothing.
    if (idSet.has(msg.id) && msg.status !== newStatus) { msg.status = newStatus; changed = true; }
  }
  if (changed) saveHistory(roomId, history);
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
  'aregoland_moments_pending_',
  'aregoland_family_round_pending_',
  'aregoland_pocket_money_pending_',
  'aregoland_group_areas_pending_',
  'aregoland_pinboard_pending_',
  'aregoland_bring_pending_',
  'aregoland_food_pending_',
  'aregoland_poll_pending_',
  'aregoland_cost_pending_',
  'aregoland_budget_pending_',
  'aregoland_tasks_pending_',
  'aregoland_attachment_pending_',
  'aregoland_group_event_pending_',
  'aregoland_calendar_pending_',
  'aregoland_mls_welcome_pending_',
  'aregoland_room_tasks_pending_',
  'aregoland_absence_pending_',
  'aregoland_booking_pending_',
  // Einkaufsliste an den Haushalt (shopping-list.ts, SHOPPING_PENDING_PREFIX):
  // fehlte hier, darum bekam ein Mitglied, mit dem sonst nichts läuft, die
  // wartende Liste erst beim nächsten zufälligen Verbinden.
  'aregoland_shopping_pending_',
  // Der zurückgehaltene neue Text einer bearbeiteten Nachricht (edit-pending.ts).
  'aregoland_edit_pending_',
  // 901 (Chat-Rückholung): die eigene Frage nach dem Verlauf und das schon
  // erteilte „Ja" warten wie jede andere P2P-Sache lokal, bis der Gegenüber
  // erreichbar ist (kein Server-Puffer).
  'aregoland_history_restore_ask_',
  'aregoland_history_restore_grant_',
  'aregoland_calendar_resync_grant_',
  // 2912w: flushed by the 'connected' branch too (flushAllPendingTypes), so a
  // room whose only waiting item is one of these must get the wake as well.
  'aregoland_shopping_pending_',
  'aregoland_group_timetable_pending_',
  'aregoland_pend_clear_',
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
  return removeOrders(target, deliveredIds)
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

/** 1758: dasselbe für die Kreis-DATEI — ihre Warteschlange liegt in IndexedDB. */
export async function isGroupFileQueued(groupId: string, msgId: string): Promise<boolean> {
  try {
    for (const roomId of await idbAllRoomIdsWithFiles()) {
      const files = await idbGetFiles(roomId);
      if (files.some((f) => f.msgId === msgId && f.groupId === groupId)) return true;
    }
  } catch { /* IndexedDB nicht erreichbar — dann ist nichts nachweisbar wartend */ }
  return false;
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
  // (`history-restore.ts`, dort bis zu RESTORE_MAX_MESSAGES = 200). Sie trägt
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

  // (4) Eine noch nicht zugestellte „Verlauf geleert"-Notiz gehört zur Gruppe,
  // nicht zum Raum-Namen — sonst löschte sie nach dem Umzug beim Empfänger den
  // falschen (nämlich gar keinen) Verlauf.
  if (hasPendingChatClear(from) && savePendingChatClear(to)) {
    clearPendingChatClear(from);
    moved++;
  }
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
  try {
    for (const roomId of await idbAllRoomIdsWithFiles()) {
      await withFileQueueLock(roomId, async () => {
        const all = await idbGetFiles(roomId);
        const rest = all.filter((f) => f?.groupId !== groupId);
        if (rest.length !== all.length) await idbPutFiles(roomId, rest);
      });
    }
  } catch { /* IndexedDB unavailable — then nothing can be delivered from it either */ }
}

/**
 * Umzug einer Gruppe (1414), Datei-Hälfte: die wartenden ANHÄNGE tragen die
 * Gruppe ebenfalls als Feld, liegen aber in IndexedDB. Eigene Funktion, weil sie
 * asynchron ist — der Rest des Umzugs darf nicht daran hängen, ob IndexedDB
 * gerade antwortet.
 */
export async function moveGroupPendingFilesLocal(from: string, to: string): Promise<number> {
  if (!from || !to || from === to) return 0;
  let moved = 0;
  try {
    for (const roomId of await idbAllRoomIdsWithFiles()) {
      // Über dieselbe Serialisierung wie jede andere Mutation der Datei-Queue —
      // ein gleichzeitig laufender Nachreiche-Lauf läse sonst denselben Stand
      // und schriebe den umgezogenen wieder weg (die 454br-Fehlerklasse).
      // NICHT über `savePendingFile`: das ist idempotent je `msgId` und ließe
      // den vorhandenen Eintrag mit der ALTEN Gruppe unverändert stehen.
      moved += await withFileQueueLock(roomId, async () => {
        const all = await idbGetFiles(roomId);
        let hits = 0;
        const next = all.map((f) => (f?.groupId === from ? (hits++, { ...f, groupId: to }) : f));
        if (hits > 0) await idbPutFiles(roomId, next);
        return hits;
      });
    }
  } catch { /* IndexedDB nicht erreichbar — dann bleiben die Dateien, wo sie sind */ }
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
  // Datei-Queue (IndexedDB, 454by) — getAllKeys liefert nur nicht-leere Rooms.
  // 454cb: Ein IndexedDB-Ausfall (Storage hart deaktiviert / bestimmte
  // Privatmodi, indexedDB.open lehnt ab) darf NICHT die bereits gesammelten
  // Text-Rooms mit verschlucken — sonst überspränge der globale Online-/
  // Sichtbar-Flush auch wartenden Text. Bei IDB-Fehler auf 'nur Text-Rooms'
  // degradieren (der per-Room 'connected'-Pfad flusht Text ohnehin direkt).
  try {
    for (const roomId of await idbAllRoomIdsWithFiles()) {
      if (opts.live && !rooms.has(roomId)) {
        const target = queueTargetOfRoom(roomId);
        const files = await idbGetFiles(roomId);
        if (files.every((f) => tryingEndedFor(f?.groupId ? 'group-file' : 'file', target, f?.triesUntil, f?.attempts ?? 0, now))) continue;
      }
      rooms.add(roomId);
    }
  } catch {
    // IndexedDB nicht verfügbar — Text-Rooms bleiben erhalten.
  }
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
// 454by: Speicher ist jetzt IndexedDB statt localStorage — eine Base64-Datei
// sprengt sonst das localStorage-Kontingent (~5 MB, geteilt mit dem ganzen
// Verlauf) und ging still verloren. Seit 524ci gibt es keine feste Anhang-Grenze
// mehr, IndexedDB fasst auch große Dateien. Die Funktionen sind dadurch async;
// die Queue-Semantik bleibt gleich.

export interface PendingFile {
  msgId: string;
  /**
   * Base64-Daten ohne data:-Präfix — der Weg für kleine Anhänge und für
   * Bestands-Einträge aus der Zeit vor {@link PendingFile.mediaId}.
   */
  fileData?: string;
  /**
   * 879: Verweis in den Medien-Speicher statt der Bytes selbst — der Weg für
   * große Dateien.
   *
   * WARUM: Die Bytes hier NOCH EINMAL abzulegen (und zwar je Ziel-Gerät ein
   * weiteres Mal) hieß, eine 1-TB-Datei drei- bis viermal auf der Platte zu
   * haben — und sie beim Nachsenden als eine Zeichenkette in den Arbeitsspeicher
   * zu holen. Die eigene Nachricht trägt die Datei ohnehin schon im
   * Medien-Speicher; hier steht nur noch, WELCHE es ist. Der Nachsende-Lauf
   * liest sie von dort stückweise.
   */
  mediaId?: string;
  fileName: string;
  fileMime: string;
  /** 664: gesetzt bei einer Gruppen-Datei — Flush über `sendGroupFile`. */
  groupId?: string;
  /** 802 (4.77): erfolgreiche Sende-Durchläufe ohne Datei-Quittung (siehe {@link PendingMessage.attempts}). */
  attempts?: number;
  /**
   * 1831: Bis wann diese Datei versucht wird (siehe {@link PendingMessage.triesUntil}).
   *
   * BEI DER DATEI TRÄGT DAS FELD MEHR ALS BEI DER NACHRICHT: Diese
   * Warteschlange IST der Byte-Speicher des Nachsendens — bis 1831 flog der
   * Eintrag am Deckel heraus und die Bytes waren weg (gemessen 1801t §6).
   * Jetzt endet nur das Versuchen; die Bytes bleiben liegen, weil „erneut
   * senden" sie braucht.
   */
  triesUntil?: number;
  /**
   * When the file was first sent (ms epoch) — every resend puts this on the
   * file head (`at` on `file_start`/`group_file_start`), so the receiver shows
   * when it was sent. Missing on entries parked before the field existed: they
   * go out without it and show their arrival.
   */
  sentAt?: number;
}

// Per-Room-Serialisierung der Datei-Queue-Mutationen (454cb): savePendingFile und
// removePendingFiles machen read-modify-write mit einem await zwischen Lesen und
// Schreiben. Liefen zwei davon gleichzeitig auf DENSELBEN Room, läsen beide
// denselben Stand und der zweite Put überschriebe den ersten (Lost Update — genau
// die 454br/454by-Fehlerklasse). Eine kleine Promise-Kette pro Room serialisiert
// die Mutationen; Lese-Zugriffe (loadPendingFiles) bleiben ungebremst (eine
// IDB-Transaktion liefert ohnehin einen konsistenten Schnappschuss).
const fileQueueLocks = new Map<string, Promise<unknown>>();

function withFileQueueLock<T>(roomId: string, op: () => Promise<T>): Promise<T> {
  const prev = fileQueueLocks.get(roomId) ?? Promise.resolve();
  // op() läuft erst, wenn der Vorgänger fertig ist — auch nach dessen Fehler.
  const run = prev.then(op, op);
  const tail = run.catch(() => {});
  fileQueueLocks.set(roomId, tail);
  // Lock-Eintrag aufräumen, sobald niemand mehr dahinter angehängt hat.
  void tail.then(() => {
    if (fileQueueLocks.get(roomId) === tail) fileQueueLocks.delete(roomId);
  });
  return run;
}

/** Lädt die Datei-Wiederhol-Queue für einen Room */
export function loadPendingFiles(roomId: string): Promise<PendingFile[]> {
  return idbGetFiles(roomId);
}

/**
 * Legt eine Datei in die Wiederhol-Queue (454br/454by). Gibt true zurück, wenn das
 * Vormerken geklappt hat. Mit IndexedDB (454by) fasst der Speicher auch große
 * Dateien (keine feste Grenze mehr seit 524ci) — ein false tritt nur noch bei
 * echter Speicher-Erschöpfung auf; dann bleibt es beim alten Verhalten
 * (Datei-Bubble auf 'pending').
 */
export function savePendingFile(roomId: string, file: PendingFile): Promise<boolean> {
  // 1834 (Card 0.89): noted before the IndexedDB write, not after it. The
  // target is a recipient of this sending whether or not its entry could be
  // stored; leaving it out would let a check through for the others.
  const target = targetOfRoom(roomId);
  if (target && file.msgId) noteSendingParked(chatSending(file.msgId), target, file.msgId);
  return withFileQueueLock(roomId, async () => {
    try {
      const all = await idbGetFiles(roomId);
      // 802 (4.77): idempotent pro msgId — die Outbox-first-Ablage (vor dem Senden)
      // legt kein Doppel an, falls die Datei schon wartet.
      if (all.some((p) => p.msgId === file.msgId)) return true;
      // 1831: Die Frist wird HIER gestempelt, im einen Moment, in dem der
      // Eintrag entsteht — nicht beim ersten Sende-Versuch. Wer die Gegenseite
      // gar nicht erreicht, finge sonst nie eine Uhr an.
      const until = triesUntilFor(file.groupId ? 'group-file' : 'file');
      all.push(until === null ? file : { ...file, triesUntil: until });
      await idbPutFiles(roomId, all);
      return true;
    } catch {
      return false;
    }
  });
}

/**
 * 802 (4.77): zählt einen erfolgreichen Sende-Durchlauf ohne Datei-Quittung und gibt
 * den neuen Stand zurück (0, wenn nicht gefunden). Gegenstück zu
 * {@link bumpPendingMessageAttempts} für die IndexedDB-Datei-Queue.
 */
export function bumpPendingFileAttempts(roomId: string, msgId: string): Promise<number> {
  return withFileQueueLock(roomId, async () => {
    const all = await idbGetFiles(roomId);
    let next = 0;
    const updated = all.map((p) => {
      if (p.msgId !== msgId) return p;
      next = (p.attempts ?? 0) + 1;
      return { ...p, attempts: next };
    });
    if (next > 0) await idbPutFiles(roomId, updated);
    return next;
  });
}

/**
 * 1831: Setzt die Frist der wartenden Dateien eines Raums.
 *
 * Gegenstück zu {@link setPendingOrderDeadlines}, gleiche zwei Aufrufe: ohne
 * `until` bekommen nur Bestands-Einträge ihre Frist (**S15**), mit `until`
 * werden alle darauf heruntergezogen und nie darüber hinaus (`Math.min`) — das
 * ist der Weg, den eine Sperre nimmt (**S2**).
 */
export function setPendingFileDeadlines(roomId: string, until?: number): Promise<void> {
  return writeFileDeadlines(roomId, until, () => true);
}

/**
 * 1831: Beendet das Versuchen für GENAU EINE wartende Datei — der Weg des
 * Deckels, der je Eintrag gilt und nicht je Raum.
 */
export function endPendingFileTrying(roomId: string, msgId: string, until: number = Date.now()): Promise<void> {
  return writeFileDeadlines(roomId, until, (f) => f.msgId === msgId);
}

function writeFileDeadlines(
  roomId: string,
  until: number | undefined,
  matches: (file: PendingFile) => boolean,
): Promise<void> {
  return withFileQueueLock(roomId, async () => {
    const now = Date.now();
    const all = await idbGetFiles(roomId);
    let changed = false;
    const next = all.map((f) => {
      if (!matches(f)) return f;
      const kind = f.groupId ? 'group-file' : 'file';
      const wanted = until === undefined
        ? missingTriesUntil(kind, f.triesUntil, now)
        : Math.min(f.triesUntil ?? Number.POSITIVE_INFINITY, until);
      if (wanted === null || wanted === f.triesUntil) return f;
      changed = true;
      return { ...f, triesUntil: wanted };
    });
    if (changed) await idbPutFiles(roomId, next);
  });
}

/**
 * Entfernt zugestellte Dateien aus der Wiederhol-Queue und gibt die WIRKLICH
 * entfernten Einträge zurück (1758 — wie {@link removePendingMessages}: die
 * Quittung trägt nur die `msgId`, die Gruppen-Zugehörigkeit bringt der Eintrag mit).
 */
export function removePendingFiles(roomId: string, deliveredIds: string[]): Promise<PendingFile[]> {
  return withFileQueueLock(roomId, async () => {
    const idSet = new Set(deliveredIds);
    const all = await idbGetFiles(roomId);
    const removed = all.filter((p) => idSet.has(p.msgId));
    // 802 (4.77): kein IDB-Write, wenn nichts entfernt wurde — die Text-Quittung
    // (onDeliveryAck) ruft dies für JEDEN msg_ack, meist ohne passende Datei.
    if (removed.length === 0) return [];
    await idbPutFiles(roomId, all.filter((p) => !idSet.has(p.msgId)));
    return removed;
  });
}

/**
 * 1834 (Card 0.89): send a waiting file again — a new deadline and a fresh
 * attempt counter for the entry of this `msgId`, and only if its trying has
 * ENDED. The entry stays where it is (its bytes are the resend's source); the
 * file queue does not travel, so there is no round to carry. `false`: nothing
 * to send again.
 */
export function resendPendingFile(roomId: string, msgId: string, now: number = Date.now()): Promise<boolean> {
  return withFileQueueLock(roomId, async () => {
    const all = await idbGetFiles(roomId);
    let changed = false;
    const next = all.map((f) => {
      if (f.msgId !== msgId || typeof f.triesUntil !== 'number' || now < f.triesUntil) return f;
      const until = triesUntilFor(f.groupId ? 'group-file' : 'file', now);
      if (until === null) return f;
      changed = true;
      const { attempts: _alt, ...rest } = f;
      return { ...rest, triesUntil: until };
    });
    if (changed) await idbPutFiles(roomId, next);
    return changed;
  });
}

/**
 * 1834 (Card 0.89): every waiting file, over all rooms — what the state of a
 * chat sending reads. The file queue lives in IndexedDB, one list per room.
 */
export async function loadAllPendingFiles(): Promise<Array<{ roomId: string; file: PendingFile }>> {
  const out: Array<{ roomId: string; file: PendingFile }> = [];
  try {
    for (const roomId of await idbAllRoomIdsWithFiles()) {
      for (const file of await idbGetFiles(roomId)) if (file?.msgId) out.push({ roomId, file });
    }
  } catch { /* IndexedDB nicht erreichbar — dann ist hier nichts nachweisbar wartend */ }
  return out;
}

/**
 * Are the bytes of a waiting file still on this device? (1831n, 1834w)
 *
 * The same question the resend branch asks before it gives up on an entry
 * (`pendingFileSource` in `use-p2p-handlers.ts`), and the same answer: a
 * `mediaId` whose blob does not resolve counts as gone, even if a trimmed
 * mirror entry of it is still there. Recognised at the entry itself — never at
 * a stored reason (**P9**). An unreadable media store answers „still there": a
 * reason shown in doubt would be a false one.
 */
export async function pendingFileHasBytes(f: Pick<PendingFile, 'fileData' | 'mediaId'>): Promise<boolean> {
  if (f.mediaId) {
    try { return (await getChatMediaBlob(f.mediaId)) !== null; } catch { return true; }
  }
  return !!f.fileData;
}

/**
 * Only the DIRECT files of a pair room — the circle files to the same device
 * stay (1875): a removed contact can still share a circle, and the circle keeps
 * delivering to its members; clearing a pair room's history is no act on a
 * circle either. Writes only when there was a direct file to take away.
 *
 * There is deliberately no „clear all files of a room" beside it any more —
 * its one caller was {@link clearChatLocal}, and it took the circle files along.
 */
export function clearDirectPendingFiles(roomId: string): Promise<void> {
  return withFileQueueLock(roomId, async () => {
    const all = await idbGetFiles(roomId);
    const circle = all.filter((f) => !!f?.groupId);
    if (circle.length === all.length) return;
    await idbPutFiles(roomId, circle);
  });
}

// ── Pending-Chat-Clear (Outbox für 'Für beide löschen' wenn Peer offline) ────

const PENDING_CLEAR_PREFIX = 'aregoland_pend_clear_';
const pendingClearKey = localKeyFamily(PENDING_CLEAR_PREFIX, {
  stays: "transport",
  why: "Ausstehender „für beide löschen“-Befehl an eine Gegenseite, die gerade offline ist.",
});

/** Markiert dass für diesen Room ein „Für beide löschen"-Befehl ans Peer aussteht */
export function savePendingChatClear(roomId: string): boolean {
  if (!roomId.includes(':')) return false;  // nur 1:1; Gruppen-Clear läuft anders
  // 2912w: report a rejected write — the caller must not claim 'pending'.
  return writeLocal(pendingClearKey(roomId), '1');
}

export function hasPendingChatClear(roomId: string): boolean {
  return readLocal(PENDING_CLEAR_PREFIX + roomId) === '1';
}

export function clearPendingChatClear(roomId: string): void {
  localStorage.removeItem(PENDING_CLEAR_PREFIX + roomId);
}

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
  const all = loadPersistedChats();
  const gone = all.filter((c) => c.identityId === identityId);
  if (gone.length === 0) return;
  for (const c of gone) clearChatLocal(c.roomId);
  writeLocal(CHATS_KEY, JSON.stringify(all.filter((c) => c.identityId !== identityId)));
  notifyChatsChanged();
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

export function loadContactStatuses(): Record<string, ContactStatus> {
  try {
    return JSON.parse(readLocal(STATUS_KEY) ?? '{}');
  } catch {
    return {};
  }
}

export function getContactStatus(deviceId: string): ContactStatus | null {
  return loadContactStatuses()[deviceId] ?? null;
}

export function setContactStatus(deviceId: string, status: ContactStatus): void {
  const all = loadContactStatuses();
  all[deviceId] = status;
  writeLocal(STATUS_KEY, JSON.stringify(all));
}

export function deleteContactStatus(deviceId: string): void {
  const all = loadContactStatuses();
  delete all[deviceId];
  writeLocal(STATUS_KEY, JSON.stringify(all));
}

/** Entfernt einen einzelnen Chat aus der persistierten Chat-Liste */
export function removePersistedChat(chatId: string): void {
  const all = loadPersistedChats();
  const filtered = all.filter((c) => c.id !== chatId);
  if (filtered.length === all.length) return;
  writeLocal(CHATS_KEY, JSON.stringify(filtered));
  // Ohne dieses Ereignis bliebe die entfernte Karte in jeder offenen Liste
  // stehen, bis irgendetwas anderes sie neu aufbaut — im Kreis (11.26) und beim
  // Abgleich von einem Zweitgerät ist das der Normalfall, nicht die Ausnahme.
  notifyChatsChanged();
}
