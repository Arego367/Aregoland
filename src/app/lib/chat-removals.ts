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
 * „Nur lokal löschen" of a chat writes none about the chat: it says „auf diesem
 * Gerät". 7260: so that it holds here, the clearing is noted on this device
 * alone (`chat-cleared-here.ts`) and turns away what an own device or the Nest
 * hands back. Only own messages nobody has yet get their id's note: they are
 * taken back everywhere.
 *
 * A CORRECTION is the message again, with `editedAt`; newer wins, a deletion
 * always wins. What is taken out or corrected is the core's
 * (`core/src/cards/people/history.rs`, `sweep` / `correct`).
 *
 * 3998h: so are the rules about the notes (card 4 part `removals`,
 * `core/src/cards/people/chat_removals.rs`): reading and writing a mark, what
 * a mark covers, which ids are noted, how far a clear reaches. Here stay the
 * notes' store, which room a mark means on this device, the memory of both for
 * a run of removals, the writes, and the row's preview text.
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
import { markGone, onLateTakeBack, takeBackUndelivered } from "@/app/lib/send-withdraw";
import { targetOfRoom } from "@/app/lib/delivery-queue";
import { loadClearedChats, saveClearedChats, SEEN_KEEP_MS } from "@/app/lib/chat-cleared-here";
import { loadDeviceSyncOutbox, removeDeviceSyncOutbox } from "@/app/lib/device-sync-outbox";
import { getAccountRoster } from "@/app/lib/account-devices";
import { loadIdentity } from "@/app/auth/identity";
import type { ChatClearReach } from "@/app/lib/p2p-manager";
import { chatRule, peopleAct, peopleAsk } from "@/app/lib/core/people-core";
import { isDeletedAccountContact, loadDeletedAccountContacts } from "@/app/lib/shared-contact-profiles";

/** Heard by an open chat: `removed` = the ids that went from `roomId`. */
const HISTORY_EVENT = "aregoland-chat-history-changed";

/** A note of a conversation, not a message's id (which holds no bar in nearly every case: no question then). */
export function isMarkId(id: string): boolean {
  return id.includes("|") && chatRule<boolean>("removals", { q: "isMark", id });
}

/** A mark in this device's own room. `from`: only that author's message (7140). */
interface Mark { room: string; upTo?: number; callsUpTo?: number; id?: string; from?: string }

/** The marks among these notes, each with the room it means here. */
function readMarks(notes: string[]): Mark[] {
  const barred = notes.filter((n) => n.includes("|"));
  if (!barred.length) return [];
  return chatRule<(Mark & { identity: string })[]>("removals", { q: "marks", notes: barred })
    .map(({ identity, ...mark }) => ({ ...mark, room: localRoomOfMirror(mark.room, identity || undefined) }));
}

// ── What is noted here ───────────────────────────────────────────────────────

/** The marks as last read. A mark that came in meanwhile sweeps by itself, so a moment's age is no harm. */
const MARKS_KEEP_MS = 2000;
let marks: { at: number; list: Mark[] } | null = null;

function marksHere(): Mark[] {
  const now = Date.now();
  if (marks && Math.abs(now - marks.at) < MARKS_KEEP_MS) return marks.list;
  const notes = exportTombstones([POT_CHAT_MESSAGE])[POT_CHAT_MESSAGE] ?? {};
  const list = readMarks(Object.keys(notes));
  marks = { at: now, list };
  return list;
}

/** Only the marks of the conversation asked about cross to the core. */
const marksOf = (roomId: string): Mark[] => marksHere().filter((m) => m.room === roomId);

/** Was the message of this id deleted on an own device? */
export function isRemovedByNote(id: string): boolean {
  return tombstonedAt(POT_CHAT_MESSAGE, id) > 0;
}

const PROVEN = { proven: isSenderAccountProven };

/**
 * Was this one message deleted here or on another own device? For a message or
 * a correction that arrives again: it is turned away as filed, so its sender
 * stops. A cleared chat does not count — a message still on its way when the
 * chat was cleared was never seen. `author`: who wrote it, asked in a group.
 */
export function wasMessageDeleted(roomId: string, id: string, author?: string): boolean {
  if (isRemovedByNote(id)) return true;
  const list = marksOf(roomId);
  return list.length > 0 && chatRule<boolean>("removals", { q: "deleted", room: roomId, id, author, noted: false, marks: list }, PROVEN);
}

/** 7140: did this person write it — from this device or another proven one of the same account? */
export function writtenBy(senderDeviceId: string | undefined, author: string): boolean {
  return chatRule<boolean>("signals", { q: "written", sender: senderDeviceId, author }, PROVEN);
}

// ── Cleared on this device alone (7260) ─────────────────────────────────────

interface ClearedHere { mark: Mark; text: string; at: number; seen: string[] }

let cleared: { at: number; list: ClearedHere[] } | null = null;

/** Every clearing with the room it means here — kept a moment, as the marks above. */
function clearedHere(): ClearedHere[] {
  const now = Date.now();
  if (cleared && Math.abs(now - cleared.at) < MARKS_KEEP_MS) return cleared.list;
  const list = loadClearedChats().flatMap((c) => readMarks([c.mark]).map((mark) => ({ mark, text: c.mark, at: c.at, seen: c.seen })));
  cleared = { at: now, list };
  return list;
}

function writeCleared(list: readonly ClearedHere[]): void {
  saveClearedChats(list.map((c) => ({ mark: c.text, at: c.at, seen: c.seen })));
  cleared = null;
}

/** „Nur lokal löschen" of this chat, noted before its history goes. */
function noteClearedHere(roomId: string): void {
  const now = Date.now();
  cleared = null;
  const all = clearedHere();
  const before = all.filter((c) => c.mark.room === roomId);
  const { upTo } = chatRule<{ upTo: number }>("removals", { q: "clearOwn", room: roomId, now });
  const text = markText("clear", roomId, Math.max(upTo, ...before.map((c) => c.mark.upTo ?? 0)), now);
  const since = now - SEEN_KEEP_MS;
  const seen = new Set(before.filter((c) => c.at > since).flatMap((c) => c.seen));
  for (const m of loadHistory(roomId)) if (m.sender !== "me" && m.type !== "call" && (m.at ?? now) > since) seen.add(m.id);
  writeCleared([...all.filter((c) => c.mark.room !== roomId), { mark: { room: roomId }, text, at: now, seen: [...seen] }]);
}

/** The conversation is gone for good (contact removed, group left): nothing to remember about it. */
export function forgetClearedHere(roomId: string): void {
  cleared = null;
  const all = clearedHere();
  const rest = all.filter((c) => c.mark.room !== roomId);
  if (rest.length !== all.length) writeCleared(rest);
}

/** Did this message of the contact stand here when the chat was cleared? */
const seenBeforeClear = (roomId: string, id: string): boolean => clearedHere().some((c) => c.mark.room === roomId && c.seen.includes(id));

// A copy that arrives again (mailbox, resend) is turned away as filed. Not in
// `wasMessageDeleted`: the contact's „Für beide löschen" must still be noted
// for my other devices, and a history asked for may bring the message.
setDeletedMessageCheck((roomId, id, author) => wasMessageDeleted(roomId, id, author) || seenBeforeClear(roomId, id));

/** May a mirrored message not come (back) into this conversation? */
export function isRemovedFromChat(roomId: string, m: StoredMessage): boolean {
  if (isRemovedByNote(m.id)) return true;
  // 7260: a message that stands here (again) was asked for after the clearing: its correction counts.
  const here = clearedHere().filter((c) => c.mark.room === roomId);
  const list = [...marksOf(roomId), ...(here.length && !roomsHolding(m.id).has(roomId) ? here.map((c) => c.mark) : [])];
  if (!list.length) return isMarkId(m.id);
  const { id, at, type, callDurationSeconds, sender, senderDeviceId } = m;
  return chatRule<boolean>("removals", { q: "removed", room: roomId, message: JSON.stringify({ id, at, type, callDurationSeconds, sender, senderDeviceId }), noted: false, marks: list }, PROVEN);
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
  const authored = (what.marks ?? []).filter((k) => k.from && k.id && roomsHolding(k.id).has(k.room));
  if (authored.length) {
    for (const { room, id } of chatRule<{ room: string; id: string }[]>("removals", { q: "authored", marks: authored }, PROVEN)) swept.push(...sweep({ room, ids: [id] }));
  }
  return swept;
}

/** Tell an open chat; the row was brought up to date by `sweep`. */
function tellOpenChat(roomId: string, removed: string[] = []): void {
  window.dispatchEvent(new CustomEvent(HISTORY_EVENT, { detail: { roomId, removed } }));
}

/** The message a chat's row shows: its newest that is no call line. */
interface Shown { index: number; id: string; at: number }
const shownIn = (roomId: string, gone = false): Shown | null => chatRule("removals", { q: "shown", room: roomId, gone });

/** The chat's row shows its newest message, not one that is gone or was corrected. Its time stays. */
function refreshRow(roomId: string): void {
  const row = loadPersistedChats().find((c) => c.roomId === roomId);
  if (!row) return;
  const shown = shownIn(roomId, !row.isGroup && isDeletedAccountContact(row.id));
  const last = shown ? loadHistory(roomId)[shown.index] : undefined;
  let text = last ? messagePreview(last) : "";
  if (last?.callbackRequest) text = i18n.t(last.sender === "me" ? "absence.callbackWaiting" : "absence.callbackAsks");
  if (last && row.isGroup && last.sender !== "me" && last.senderLabel) text = `${last.senderLabel}: ${text}`;
  updateChatLastMessage(row.id, text, shown?.at ?? 0);
}

/**
 * 4476it: a deleted account's requests to call back have ended
 * (`callback-request.ts`) — its row no longer names one as the last message.
 */
export function endRequestsOfGone(deviceId: string): void {
  const room = loadPersistedChats().find((c) => c.id === deviceId && !c.isGroup)?.roomId;
  const last = room ? shownIn(room) : null;
  if (room && last && loadHistory(room)[last.index]?.callbackRequest) refreshRow(room);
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
  for (const id of loadDeletedAccountContacts()) endRequestsOfGone(id);
}

function noteDeleted(roomId: string, ids: string[], live = true): void {
  if (!ids.length) return;
  const plain = chatRule<string[]>("removals", { q: "notable", room: roomId, ids, held: ids.map((id) => [...roomsHolding(id)]) });
  if (plain.length) whenRegistered(() => syncRemoveMany(POT_CHAT_MESSAGE, plain, Date.now(), { live }));
}

const markText = (kind: "clear" | "theirs" | "from", roomId: string, ...last: (string | number)[]): string =>
  chatRule<string>("removals", { q: "markText", kind, room: mirrorRoomOf(roomId), identity: furtherIdentityOfRoom(roomId) ?? "", last: last.map(String) });

function noteMark(kind: "clear" | "theirs" | "from", roomId: string, ...last: (string | number)[]): void {
  const id = markText(kind, roomId, ...last);
  whenRegistered(() => syncRemove(POT_CHAT_MESSAGE, id));
}

// ── The acts ─────────────────────────────────────────────────────────────────

/**
 * Messages deleted in a chat of this device — by the person („Für mich",
 * „Für beide", a request to call back taken back) or by the contact for both.
 * `false`: the history could not be written, they still stand.
 *
 * 7218: one of mine that nobody has yet is taken back first, so it is never
 * delivered (`send-withdraw.ts`). A contact's deletion names only its own.
 */
export function deleteChatMessages(roomId: string, ids: string[]): boolean {
  takeBackUndelivered(ownIn(roomId, ids));
  sweep({ room: roomId, ids });
  if (loadHistory(roomId).some((m) => ids.includes(m.id))) return false;
  noteDeleted(roomId, ids);
  return true;
}

/** The contact deleted a message this device does not hold. */
export function noteTheirsDeleted(roomId: string, id: string): void {
  if (!wasMessageDeleted(roomId, id)) noteMark("theirs", roomId, id);
}

/** 7140: a member deleted a message of its own in a group, and this device does not hold it. */
export function noteAuthorDeleted(groupId: string, author: string, id: string): void {
  if (!wasMessageDeleted(groupId, id, author)) noteMark("from", groupId, author, id);
}

/** My own messages in this chat, all or those of `ids`. */
function ownIn(roomId: string, ids?: string[]): string[] {
  return loadHistory(roomId).filter((m) => m.sender === "me" && (!ids || ids.includes(m.id))).map((m) => m.id);
}

/** The chat's history goes, and what nobody has yet is not sent any more (7218). Answers what was taken back. */
function emptyChat(roomId: string): string[] {
  const back = takeBackUndelivered(ownIn(roomId), !!targetOfRoom(roomId));
  clearChatLocal(roomId);
  return back;
}

// 7260: one whose receipt was still out when its chat was cleared.
onLateTakeBack((ids) => noteDeleted("", ids.filter((id) => !isRemovedByNote(id))));

/**
 * 7260: messages of this chat still waiting for another own device. With no
 * other device they go: the next one to be linked got the whole cleared chat
 * from here, and handed it back. A device that exists already still gets what it
 * is owed — „Nur lokal" takes nothing from it. `all`: deleted for both.
 */
function dropWaitingMirror(roomId: string, all: boolean): void {
  const me = loadIdentity()?.deviceId;
  if (!all && getAccountRoster().some((d) => d.deviceId !== me)) return;
  for (const { id, event } of loadDeviceSyncOutbox()) {
    if (event.type !== "sync_change" || event.pot !== POT_CHAT_MESSAGE || event.op !== "upsert") continue;
    const item = event.item as { roomId?: string; identityId?: string } | undefined;
    if (item?.roomId && localRoomOfMirror(item.roomId, item.identityId) === roomId) removeDeviceSyncOutbox(id);
  }
}

/** „Nur lokal löschen": the chat goes from this device and stays gone here; the other own devices keep theirs. */
export function clearChatHere(roomId: string): void {
  noteClearedHere(roomId);
  noteDeleted(roomId, emptyChat(roomId));
  dropWaitingMirror(roomId, false);
}

/** The whole chat deleted for both by the person — here, and on every own device. What it reaches goes to the contact. */
export function clearChatEverywhere(roomId: string): ChatClearReach {
  const at = Date.now();
  const { ids, upTo, last } = chatRule<{ ids: string[]; upTo: number; last: string | null }>("removals", { q: "clearOwn", room: roomId, now: at });
  emptyChat(roomId);
  dropWaitingMirror(roomId, true);
  noteDeleted(roomId, ids, false);
  noteMark("clear", roomId, upTo, at);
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
  const goes = chatRule<{ all: boolean; ids: string[]; media: string[]; upTo: number; at: number }>("removals", { q: "clearTheirs", room: roomId, ...reach, now: Date.now() });
  const { ids } = goes;
  if (goes.all) clearChatLocal(roomId);
  else if (ids.length) {
    sweep({ room: roomId, ids });
    if (loadHistory(roomId).some((m) => ids.includes(m.id))) return false;
    removePendingMessages(roomId, ids);
    void removePendingFiles(roomId, ids).catch(() => {});
    void deleteChatMedia(goes.media).catch(() => {});
  }
  noteDeleted(roomId, ids, false);
  noteMark("clear", roomId, goes.upTo, goes.at);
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
  const editedAt = chatRule<number | null>("removals", { q: "editedAt", room: roomId, id: JSON.stringify(id), now: Date.now() }) ?? Date.now();
  const message: StoredMessage = { ...history[at], text, isEdited: true, editedAt };
  history[at] = message;
  if (!saveHistory(roomId, history).holds(id)) return null;
  if (shownIn(roomId)?.id === id) refreshRow(roomId);
  if (!isMarkId(id) && !isRemovedByNote(id)) whenRegistered(() => mirrorChatMessage(mirrorRoomOf(roomId), message));
  return message;
}

// ── What comes from an own device ────────────────────────────────────────────

/** A correction of a message that stands here. True when it was newer. */
export function applyMirroredCorrection(roomId: string, message: StoredMessage): boolean {
  const { id, text, editedAt } = message;
  if (!peopleAct<{ taken: boolean }>("history", { op: "correct", room: roomId, message: JSON.stringify({ id, text, editedAt }) }).taken) return false;
  if (shownIn(roomId)?.id === id) refreshRow(roomId);
  tellOpenChat(roomId);
  return true;
}

/** A deletion note of an own device (the pot's `applyRemove`). True when something went. */
export function applyMirroredRemoval(note: string): boolean {
  let swept: Swept[];
  if (isMarkId(note)) {
    marks = null;
    const mark = readMarks([note])[0];
    swept = mark ? sweep({ marks: [mark] }) : [];
    // Held here after all: now its own note, so the Nest drops the row too.
    if (mark?.id && swept.length) noteDeleted(mark.room, [mark.id], false);
  } else {
    swept = roomsHolding(note).size ? sweep({ ids: [note] }) : [];
  }
  // 7218: a copy this device laid outside goes back, once nobody waits for it.
  markGone(isMarkId(note) ? swept.flatMap((s) => s.ids) : [note]);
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
  const gone = swept.flatMap((s) => s.ids);
  markGone(gone); // 7218
  return gone;
}
