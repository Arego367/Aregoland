/**
 * 7137 (card 4 4.49): what is deleted or corrected in a chat holds on EVERY own
 * device — the ones that run now, the ones that are off, and a new one that
 * gets the conversation from a sibling or from the Nest.
 *
 * Until 7137 the chat mirror only added: the deletion reached the devices the
 * contact's signal reached, and nothing told the Nest or a device that came
 * later. A new device then showed the old text and the deleted message.
 *
 * FOUR NOTES, all deletion notes of the mirror's pot `chat_message` (they
 * travel, expire and reach the Nest like any other pot's):
 *
 * - the message's id — it goes wherever it lies, and the Nest drops its row.
 *   Not written when another conversation here holds the same id: a contact
 *   chooses the ids of its messages, and must not name one of somebody else's.
 * - `theirs|<room>|<identity>|<id>` — the contact deleted a message this device
 *   does not hold (yet). Bound to that conversation and to the OTHER side's
 *   messages: a contact knows the ids of my messages to it and must not delete
 *   them on a device by naming one where it is missing.
 * - `from|<room>|<identity>|<author>|<id>` — the same in a GROUP (7140), bound to the
 *   author too: a member must not take out another member's message by naming it.
 * - `clear|<room>|<identity>|<moment>|<deleted at>` — the whole chat was deleted
 *   for both: all messages up to that moment and all call lines up to the
 *   deletion (the contact names both, `ChatClearReach`), also what this device no longer held. The ids it
 *   did hold are noted beside it without a packet each.
 *
 * „Nur lokal löschen" of a chat writes none: it says „auf diesem Gerät".
 *
 * A CORRECTION is the message again, with `editedAt`; newer wins, a deletion
 * always wins. What is taken out or corrected is the core's
 * (`core/src/cards/people/history.rs`, `sweep` / `correct`).
 */
import i18n from "@/i18n/i18n";
import {
  clearChatLocal, historyWriteCount, loadHistory, loadPersistedChats, removePendingFiles, removePendingMessages, saveHistory, setDeletedMessageCheck, updateChatLastMessage, type StoredMessage,
} from "@/app/lib/chats";
// These two files import each other: what comes from there is used inside functions only.
import { furtherIdentityOfRoom, localRoomOfMirror, mirrorChatMessage, mirrorRoomOf, POT_CHAT_MESSAGE } from "@/app/lib/chat-mirror-sync";
import { syncRemove, syncRemoveMany } from "@/app/lib/sync-engine";
import { exportTombstones, tombstonedAt } from "@/app/lib/device-sync-tombstones";
import { deleteChatMedia } from "@/app/lib/chat-media";
import { messagePreview } from "@/app/lib/message-preview";
import { isSenderAccountProven } from "@/app/lib/task-invitations";
import type { ChatClearReach } from "@/app/lib/p2p-manager";
import { peopleAct, peopleAsk } from "@/app/lib/core/people-core";

/** Heard by an open chat: `removed` = the ids that went from `roomId`. */
const HISTORY_EVENT = "aregoland-chat-history-changed";

const CLEAR = "clear|";
const THEIRS = "theirs|";
const FROM = "from|";

/** A note of a conversation, not a message's id. */
export function isMarkId(id: string): boolean {
  return id.startsWith(CLEAR) || id.startsWith(THEIRS) || id.startsWith(FROM);
}

/** What the core's `sweep` takes: a mark in this device's own room. `from`: only that author's message (looked up here, 7140). */
interface Mark { room: string; upTo?: number; callsUpTo?: number; id?: string; from?: string }

function readMark(note: string): Mark | null {
  const [kind, room, identity, ...rest] = note.split("|");
  const last = rest.join("|");
  if (!room || !last) return null;
  const here = localRoomOfMirror(room, identity || undefined);
  if (kind === "theirs") return { room: here, id: last };
  if (kind === "from") return rest[0] && rest.length > 1 ? { room: here, from: rest[0], id: rest.slice(1).join("|") } : null;
  const [upTo, callsUpTo] = [Number(rest[0]), Number(rest[1])];
  return kind === "clear" && Number.isFinite(upTo) && Number.isFinite(callsUpTo) ? { room: here, upTo, callsUpTo } : null;
}

// ── What is noted here ───────────────────────────────────────────────────────

/** The marks as last read. A mark that came in meanwhile sweeps by itself, so a moment's age is no harm. */
const MARKS_KEEP_MS = 2000;
let marks: { at: number; list: Mark[] } | null = null;

function marksHere(): Mark[] {
  const now = Date.now();
  if (marks && Math.abs(now - marks.at) < MARKS_KEEP_MS) return marks.list;
  const notes = exportTombstones([POT_CHAT_MESSAGE])[POT_CHAT_MESSAGE] ?? {};
  const list = Object.keys(notes).filter(isMarkId).map(readMark).filter((m): m is Mark => m !== null);
  marks = { at: now, list };
  return list;
}

/** Was the message of this id deleted on an own device? */
export function isRemovedByNote(id: string): boolean {
  return tombstonedAt(POT_CHAT_MESSAGE, id) > 0;
}

/**
 * Was this one message deleted here or on another own device? For a message or
 * a correction that arrives again: it is turned away as filed, so its sender
 * stops. A cleared chat does not count — a message still on its way when the
 * chat was cleared was never seen. `author`: who wrote it, asked in a group.
 */
export function wasMessageDeleted(roomId: string, id: string, author?: string): boolean {
  return isRemovedByNote(id) || marksHere().some((m) => m.id === id && m.room === roomId && (!m.from || writtenBy(author, m.from)));
}

/** 7140: did this person write it — from this device or another proven one of the same account? */
export function writtenBy(senderDeviceId: string | undefined, author: string): boolean {
  return !!senderDeviceId && (senderDeviceId === author || isSenderAccountProven(senderDeviceId, author));
}

setDeletedMessageCheck(wasMessageDeleted);

/** The moment a message stands for (as the core's `sweep` reads it). */
function momentOf(m: Pick<StoredMessage, "id" | "at" | "callDurationSeconds">): number {
  if (m.at !== undefined) return m.at;
  // A call line: its end. The id names when it began or was missed (`buildCallChatMessage`).
  const call = /^call-(\d+)-/.exec(m.id);
  if (call) return Number(call[1]) + Math.max(0, m.callDurationSeconds ?? 0) * 1000;
  return /^\d{13}$/.test(m.id) ? Number(m.id) : 0;
}

const isCall = (m: Pick<StoredMessage, "type">) => m.type === "call";

/** May a mirrored message not come (back) into this conversation? */
export function isRemovedFromChat(roomId: string, m: StoredMessage): boolean {
  if (isMarkId(m.id) || isRemovedByNote(m.id)) return true;
  return marksHere().some((k) => k.room === roomId && (k.upTo !== undefined ? momentOf(m) <= (isCall(m) ? k.callsUpTo ?? k.upTo : k.upTo) : k.id === m.id && m.sender !== "me" && (!k.from || writtenBy(m.senderDeviceId, k.from))));
}

// ── Which conversation holds an id ───────────────────────────────────────────

/** Read once for a run of removals (a delta may bring hundreds), anew after any write of a history. */
const INDEX_KEEP_MS = 5000;
let index: { at: number; writes: number; rooms: Map<string, Set<string>> } | null = null;

function roomsHolding(id: string): Set<string> {
  const now = Date.now();
  if (!index || index.writes !== historyWriteCount() || Math.abs(now - index.at) > INDEX_KEEP_MS) {
    const rooms = new Map<string, Set<string>>();
    for (const [room, ids] of peopleAsk<[string, unknown[]][]>("history", { q: "ids" })) {
      for (const x of ids) if (typeof x === "string") (rooms.get(x) ?? rooms.set(x, new Set()).get(x)!).add(room);
    }
    index = { at: now, writes: historyWriteCount(), rooms };
  }
  return index.rooms.get(id) ?? new Set();
}

// ── Taking out ───────────────────────────────────────────────────────────────

interface Swept { room: string; ids: string[]; last: boolean }

function sweep(what: { room?: string; ids?: string[]; marks?: Mark[] }): Swept[] {
  const swept = peopleAct<Swept[]>("history", { op: "sweep", ...(what.room ? { room: what.room } : {}), ids: what.ids ?? [], marks: (what.marks ?? []).filter((m) => !m.from) });
  for (const s of swept) {
    for (const id of s.ids) index?.rooms.get(id)?.delete(s.room);
    if (s.last) refreshRow(s.room);
  }
  // 7140: a mark bound to an author takes its message out by the id, once it is that author's.
  for (const k of what.marks ?? []) {
    if (!k.from || !k.id || !roomsHolding(k.id).has(k.room)) continue;
    const hit = loadHistory(k.room).find((m) => m.id === k.id);
    if (hit && hit.sender !== "me" && writtenBy(hit.senderDeviceId, k.from)) swept.push(...sweep({ room: k.room, ids: [k.id] }));
  }
  return swept;
}

/** Tell an open chat; the row was brought up to date by `sweep`. */
function tellOpenChat(roomId: string, removed: string[] = []): void {
  window.dispatchEvent(new CustomEvent(HISTORY_EVENT, { detail: { roomId, removed } }));
}

/** The chat's row shows its newest message, not one that is gone or was corrected. Its time stays. */
function refreshRow(roomId: string): void {
  const row = loadPersistedChats().find((c) => c.roomId === roomId);
  if (!row) return;
  const last = loadHistory(roomId).filter((m) => m.type !== "call").at(-1);
  let text = last ? messagePreview(last) : "";
  if (last?.callbackRequest) text = i18n.t(last.sender === "me" ? "absence.callbackWaiting" : "absence.callbackAsks");
  if (last && row.isGroup && last.sender !== "me" && last.senderLabel) text = `${last.senderLabel}: ${text}`;
  updateChatLastMessage(row.id, text, last ? momentOf(last) : 0);
}

// ── Notes going out ──────────────────────────────────────────────────────────

/** Deletions in the first seconds after a start, before the pot is registered. */
let waiting: (() => void)[] | null = [];

function whenRegistered(send: () => void): void {
  if (waiting) waiting.push(send);
  else send();
  marks = null;
}

/** Called once the pot stands (`initChatMirrorSync`). */
export function startChatRemovals(): void {
  const early = waiting ?? [];
  waiting = null;
  for (const send of early) send();
}

function noteDeleted(roomId: string, ids: string[], live = true): void {
  const plain = ids.filter((id) => id && !isMarkId(id) && [...roomsHolding(id)].every((r) => r === roomId));
  if (plain.length) whenRegistered(() => syncRemoveMany(POT_CHAT_MESSAGE, plain, Date.now(), { live }));
}

function noteMark(kind: typeof CLEAR | typeof THEIRS | typeof FROM, roomId: string, last: string): void {
  const id = `${kind}${mirrorRoomOf(roomId)}|${furtherIdentityOfRoom(roomId) ?? ""}|${last}`;
  whenRegistered(() => syncRemove(POT_CHAT_MESSAGE, id));
}

// ── The acts ─────────────────────────────────────────────────────────────────

/**
 * Messages deleted in a chat of this device — by the person („Für mich",
 * „Für beide", a request to call back taken back) or by the contact for both.
 * `false`: the history could not be written, they still stand.
 */
export function deleteChatMessages(roomId: string, ids: string[]): boolean {
  sweep({ room: roomId, ids });
  if (loadHistory(roomId).some((m) => ids.includes(m.id))) return false;
  noteDeleted(roomId, ids);
  return true;
}

/** The contact deleted a message this device does not hold. */
export function noteTheirsDeleted(roomId: string, id: string): void {
  if (!wasMessageDeleted(roomId, id)) noteMark(THEIRS, roomId, id);
}

/** 7140: a member deleted a message of its own in a group, and this device does not hold it. */
export function noteAuthorDeleted(groupId: string, author: string, id: string): void {
  if (!wasMessageDeleted(groupId, id, author)) noteMark(FROM, groupId, `${author}|${id}`);
}

/** The whole chat deleted for both by the person — here, and on every own device. What it reaches goes to the contact. */
export function clearChatEverywhere(roomId: string): ChatClearReach {
  const history = loadHistory(roomId);
  const messages = history.filter((m) => !isCall(m));
  const at = Date.now();
  const upTo = Math.max(0, ...messages.map(momentOf)) || at;
  const last = messages.at(-1)?.id;
  clearChatLocal(roomId);
  noteDeleted(roomId, history.map((m) => m.id), false);
  noteMark(CLEAR, roomId, `${upTo}|${at}`);
  return { upTo, at, ...(last ? { last } : {}) };
}

/**
 * The contact deleted the whole chat for both. It goes up to the newest message
 * the contact held: a device that hears of it late may hold newer ones, and
 * taking those out would take them from every own device. By the message itself
 * where it stands here (two clocks need not agree), else by its moment; a call
 * line by when the chat was deleted; never beyond now. Without a reach (an app before 7137) this device alone is
 * cleared, as before. `false`: the history could not be written.
 */
export function clearChatByContact(roomId: string, reach: ChatClearReach | null): boolean {
  if (!reach) {
    clearChatLocal(roomId);
    return true;
  }
  const history = loadHistory(roomId);
  const cut = reach.last ? history.findIndex((m) => m.id === reach.last) : -1;
  const at = Math.min(reach.at, Date.now());
  let upTo = Math.min(reach.upTo, Date.now());
  if (cut >= 0) upTo = momentOf(history[cut]) || upTo;
  const goes = (m: StoredMessage, i: number) => (isCall(m) ? momentOf(m) <= at : cut >= 0 ? i <= cut : momentOf(m) <= upTo);
  const gone = history.filter(goes);
  const stays = history.filter((m, i) => !goes(m, i));
  const ids = gone.map((m) => m.id);
  if (!stays.length) clearChatLocal(roomId);
  else if (ids.length) {
    sweep({ room: roomId, ids });
    if (loadHistory(roomId).some((m) => ids.includes(m.id))) return false;
    removePendingMessages(roomId, ids);
    void removePendingFiles(roomId, ids).catch(() => {});
    void deleteChatMedia(gone.map((m) => m.mediaId).filter((x): x is string => !!x)).catch(() => {});
    // The mark goes by moments: it must not reach a message that stays.
    upTo = Math.min(upTo, ...stays.filter((m) => !isCall(m)).map((m) => momentOf(m) - 1));
  }
  noteDeleted(roomId, ids, false);
  noteMark(CLEAR, roomId, `${upTo}|${at}`);
  return true;
}

/**
 * A corrected text, stored and sent to the own devices. The stored message, or
 * null when it does not stand here (or could not be written).
 */
export function correctChatMessage(roomId: string, id: string, text: string): StoredMessage | null {
  const history = loadHistory(roomId);
  const at = history.findIndex((m) => m.id === id);
  if (at === -1) return null;
  const message: StoredMessage = { ...history[at], text, isEdited: true, editedAt: Math.max(Date.now(), (history[at].editedAt ?? 0) + 1) };
  history[at] = message;
  if (!saveHistory(roomId, history).holds(id)) return null;
  if (isNewestShown(history, id)) refreshRow(roomId);
  if (!isMarkId(id) && !isRemovedByNote(id)) whenRegistered(() => mirrorChatMessage(mirrorRoomOf(roomId), message));
  return message;
}

function isNewestShown(history: StoredMessage[], id: string): boolean {
  return history.filter((m) => m.type !== "call").at(-1)?.id === id;
}

// ── What comes from an own device ────────────────────────────────────────────

/** A correction of a message that stands here. True when it was newer. */
export function applyMirroredCorrection(roomId: string, message: StoredMessage): boolean {
  const { id, text, editedAt } = message;
  if (!peopleAct<{ taken: boolean }>("history", { op: "correct", room: roomId, message: JSON.stringify({ id, text, editedAt }) }).taken) return false;
  if (isNewestShown(loadHistory(roomId), id)) refreshRow(roomId);
  tellOpenChat(roomId);
  return true;
}

/** A deletion note of an own device (the pot's `applyRemove`). True when something went. */
export function applyMirroredRemoval(note: string): boolean {
  let swept: Swept[];
  if (isMarkId(note)) {
    marks = null;
    const mark = readMark(note);
    swept = mark ? sweep({ marks: [mark] }) : [];
    // Held here after all: now its own note, so the Nest drops the row too.
    if (mark?.id && swept.length) noteDeleted(mark.room, [mark.id], false);
  } else {
    swept = roomsHolding(note).size ? sweep({ ids: [note] }) : [];
  }
  for (const s of swept) tellOpenChat(s.room, s.ids);
  return swept.length > 0;
}

/** A full state brought deletion notes: everything here they cover goes (the pot's `pruneNoted`). */
export function pruneRemovedMessages(): string[] {
  marks = null;
  const notes = Object.keys(exportTombstones([POT_CHAT_MESSAGE])[POT_CHAT_MESSAGE] ?? {});
  const ids = notes.filter((n) => !isMarkId(n) && roomsHolding(n).size > 0);
  const swept = [
    ...(ids.length ? sweep({ ids }) : []),
    ...sweep({ marks: marksHere() }),
  ];
  for (const s of swept) tellOpenChat(s.room, s.ids);
  return swept.flatMap((s) => s.ids);
}
