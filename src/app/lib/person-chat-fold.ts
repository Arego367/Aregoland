/**
 * 4703z — one person, one chat: folds a pair chat that belongs to another
 * room of the same person into that person's chat.
 *
 * Why there can be two. Every device of a contact forms its own pair room with
 * me; `resolveCanonicalRoomId` maps a second device onto the person's room.
 * Until 4703w that mapping asked the contact-roster lookup first, and with two
 * contact entries of one person it sent each device to the OTHER's chat —
 * measured 13.11.2026: Aras' phone and PC on his daughter's phone, every PC
 * message opened a second chat. New messages land right since 4703w; the
 * second chat that had formed stays until it is folded here.
 *
 * What moves (the same rules as the circle move, `moveGroupChatLocal`):
 *  - the HISTORY, merged by message id (a fold that died half-way and runs
 *    again doubles nothing) and ordered by time — the two chats interleave;
 *    the old room is cleared only once every message stands under the new
 *    one (a full store keeps it, the next run resumes);
 *  - the CARD: unread count added; the newer preview wins; the old card goes;
 *  - the DRAFT (`chat:<room>`): appended to the person's draft, never dropped;
 *  - the MUTE: a muted second chat leaves the person's chat muted.
 * What stays: the waiting messages lie per TARGET device (the pot), not per
 * chat — they still have to reach exactly that device and are right as they
 * are. Nothing is mirrored: every own device folds its own copy at its own
 * start, from its own contacts (the circle move's rule, 1649n) — a mirror of a
 * whole moved block would send each message again.
 *
 * When: at start, and whenever a contact's device list or the contacts change
 * (the person index may then name a person's device anew). Idempotent.
 */
import {
  clearHistory, identityChatId, incrementChatUnread, loadHistory, loadPersistedChats, notifyChatsChanged,
  removePersistedChat, saveHistory, savePersistedChat, updateChatLastMessage,
  type PersistedChat, type StoredMessage,
} from "@/app/lib/chats";
import { getPeerIdFromRoomId, resolveCanonicalRoomId } from "@/app/lib/app-helpers";
import { ownIdentityForRoom } from "@/app/lib/identities/haus-identity";
import { clearDraft, readDraft, writeDraft } from "@/app/lib/drafts";
import { isChatMuted, setChatMuted } from "@/app/lib/chat-mute";
import { logDiag, shortId } from "@/app/lib/diagnostics";

const timeOf = (m: StoredMessage): number => {
  if (typeof m.at === "number" && Number.isFinite(m.at)) return m.at;
  const t = Date.parse(m.timestamp);
  return Number.isFinite(t) ? t : 0;
};

/** The row id a pair chat of `room` has (the page's: the peer; a further identity's: its identity chat id). */
function rowIdFor(room: string, me: string, identityId: string | undefined): string | null {
  const peer = getPeerIdFromRoomId(room, me);
  if (!peer) return null;
  return identityId ? identityChatId(identityId, peer) : peer;
}

/**
 * Folds the chat `from` into the person's room `toRoom`. Returns whether the
 * old chat is gone (false: something could not be stored — it stays and the
 * next run resumes).
 */
export function foldPairChatLocal(from: PersistedChat, toRoom: string, me: string): boolean {
  if (!from.roomId || from.roomId === toRoom) return false;
  const targetId = rowIdFor(toRoom, me, from.identityId);
  if (!targetId) return false;

  // (1) History — by id, ordered by time.
  const old = loadHistory(from.roomId);
  let historyMoved = true;
  if (old.length > 0) {
    const there = loadHistory(toRoom);
    const ids = new Set(there.map((m) => m.id));
    const merged = [...there, ...old.filter((m) => !ids.has(m.id))].sort((a, b) => timeOf(a) - timeOf(b));
    const write = saveHistory(toRoom, merged, { mirror: false });
    historyMoved = old.every((m) => write.holds(m.id));
    if (historyMoved) clearHistory(from.roomId);
  } else {
    clearHistory(from.roomId);
  }
  if (!historyMoved) return false;

  // (2) Card.
  const target = loadPersistedChats().find((c) => c.id === targetId);
  let cardStored = true;
  if (target) {
    for (let i = 0; i < (from.unreadCount ?? 0); i++) incrementChatUnread(targetId);
    if ((from.sortKey ?? 0) > (target.sortKey ?? 0) && from.lastMessage) updateChatLastMessage(targetId, from.lastMessage, from.sortKey);
  } else {
    const peer = getPeerIdFromRoomId(toRoom, me) ?? undefined;
    cardStored = savePersistedChat({ ...from, id: targetId, roomId: toRoom, ...(from.identityId ? { peerId: peer } : {}) });
  }
  if (!cardStored) return false;

  // (3) Draft — appended, never dropped.
  const oldDraft = readDraft(`chat:${from.roomId}`);
  if (oldDraft.trim()) {
    const theirs = readDraft(`chat:${toRoom}`);
    writeDraft(`chat:${toRoom}`, theirs.trim() ? `${theirs}\n${oldDraft}` : oldDraft);
  }
  clearDraft(`chat:${from.roomId}`);

  // (4) Mute.
  if (isChatMuted(from.id)) {
    if (!isChatMuted(targetId)) setChatMuted(targetId, true);
    setChatMuted(from.id, false);
  }

  removePersistedChat(from.id);
  logDiag("connection", "second chat of a person folded", `from=${shortId(from.roomId)} to=${shortId(toRoom)} messages=${old.length}`);
  return true;
}

/**
 * Every pair chat whose room is not its person's room is folded into it.
 * Returns how many chats were folded. Safe to call at any time and again.
 */
export function foldPersonChats(): number {
  let folded = 0;
  for (const chat of loadPersistedChats()) {
    if (chat.isGroup || !chat.roomId || !chat.roomId.includes(":")) continue;
    const me = ownIdentityForRoom(chat.roomId)?.deviceId;
    if (!me) continue;
    const canonical = resolveCanonicalRoomId(chat.roomId, me);
    if (canonical === chat.roomId) continue;
    if (foldPairChatLocal(chat, canonical, me)) folded++;
  }
  if (folded > 0) notifyChatsChanged();
  return folded;
}

/**
 * Starts the fold: once at start (after the core, the person index needs it)
 * and again, debounced, whenever a contact's devices are proven anew or the
 * contacts change. Returns the stop.
 */
export function startPersonChatFold(
  whenReady: () => Promise<unknown>,
  provenEvent: string,
): () => void {
  if (typeof window === "undefined") return () => {};
  let timer: ReturnType<typeof setTimeout> | null = null;
  let stopped = false;
  const run = () => {
    if (stopped) return;
    try {
      const n = foldPersonChats();
      if (n > 0) console.info(`[4703z] ${n} zweite(r) Chat(s) einer Person zusammengeführt`);
    } catch { /* the fold must hold nothing up — the next change runs it again */ }
  };
  const soon = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => { timer = null; run(); }, 2_000);
  };
  void whenReady().then(run, () => undefined);
  window.addEventListener(provenEvent, soon);
  window.addEventListener("aregoland-contacts-changed", soon);
  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
    window.removeEventListener(provenEvent, soon);
    window.removeEventListener("aregoland-contacts-changed", soon);
  };
}
