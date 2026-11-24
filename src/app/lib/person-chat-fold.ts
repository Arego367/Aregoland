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
 * What moves — the rules are the core's (`chats` part, `foldPlan`,
 * `core/src/cards/people/chats.rs`); this file reads the stores, asks, and
 * writes what the plan says (the same rules as the circle move, `moveGroupChatLocal`):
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
import { peopleAsk } from "@/app/lib/core/people-core";
import { getPeerIdFromRoomId, resolveCanonicalRoomId } from "@/app/lib/app-helpers";
import { ownIdentityForRoom } from "@/app/lib/identities/haus-identity";
import { clearDraft, readDraft, writeDraft } from "@/app/lib/drafts";
import { isChatMuted, setChatMuted } from "@/app/lib/chat-mute";
import { logDiag, shortId } from "@/app/lib/diagnostics";

/** The core's plan for one fold (`chats` part, `foldPlan`) — the rules live there. */
interface FoldPlan {
  order: string[];
  unreadAdd: number;
  preview: string | null;
  draft: string | null;
  muteTarget: boolean;
}
const stamp = (m: StoredMessage) => ({ id: m.id, at: m.at, timestamp: m.timestamp });

/** The row id a pair chat of `room` has (the page's: the peer; a further identity's: its identity chat id). */
function rowIdFor(room: string, me: string, identityId: string | undefined): { row: string | null; peer: string | null } {
  // 4458ae: the core's (`fold`, `row`): the peer, or a further identity's chat id `peer@identity`.
  return peopleAsk("fold", { q: "row", to: room, me, identity: identityId ?? null });
}

/**
 * Folds the chat `from` into the person's room `toRoom`. Returns whether the
 * old chat is gone (false: something could not be stored — it stays and the
 * next run resumes).
 */
export function foldPairChatLocal(from: PersistedChat, toRoom: string, me: string): boolean {
  if (!from.roomId || from.roomId === toRoom) return false;
  const { row: targetId, peer } = rowIdFor(toRoom, me, from.identityId);
  if (!targetId) return false;

  const old = loadHistory(from.roomId);
  const there = loadHistory(toRoom);
  const target = loadPersistedChats().find((c) => c.id === targetId);
  const oldDraftKey = `chat:${from.roomId}`;
  const draftKey = `chat:${toRoom}`;
  const plan = peopleAsk<FoldPlan>("chats", {
    q: "foldPlan",
    input: JSON.stringify({
      old: old.map(stamp), there: there.map(stamp),
      fromUnread: from.unreadCount ?? 0, fromSortKey: from.sortKey ?? 0, fromPreview: from.lastMessage ?? "",
      targetSortKey: target ? (target.sortKey ?? 0) : null,
      oldDraft: readDraft(oldDraftKey), theirDraft: readDraft(draftKey),
      fromMuted: isChatMuted(from.id), targetMuted: isChatMuted(targetId),
    }),
  });

  // (1) History — the core's order; the old room only goes once every message stands.
  if (old.length > 0) {
    // 4458ae: whose copy stands per id is the core's (`fold`, `pick`): the person's room keeps its own.
    const oldById = new Map(old.map((m) => [m.id, m] as const));
    const thereById = new Map(there.map((m) => [m.id, m] as const));
    const pick = peopleAsk<("there" | "old")[]>("fold", { q: "pick", order: plan.order, there: there.map((m) => m.id) });
    const merged = plan.order.map((id, i) => (pick[i] === "there" ? thereById.get(id) : oldById.get(id))).filter((m): m is StoredMessage => !!m);
    const write = saveHistory(toRoom, merged, { mirror: false });
    if (!old.every((m) => write.holds(m.id))) return false;
  }
  clearHistory(from.roomId);

  // (2) Card.
  if (target) {
    for (let i = 0; i < plan.unreadAdd; i++) incrementChatUnread(targetId);
    if (plan.preview !== null) updateChatLastMessage(targetId, plan.preview, from.sortKey);
  } else {
    if (!savePersistedChat({ ...from, id: targetId, roomId: toRoom, ...(from.identityId ? { peerId: peer ?? undefined } : {}) })) return false;
  }

  // (3) Draft and (4) mute — as the plan says.
  if (plan.draft !== null) writeDraft(draftKey, plan.draft);
  clearDraft(oldDraftKey);
  if (plan.muteTarget) setChatMuted(targetId, true);
  if (isChatMuted(from.id)) setChatMuted(from.id, false);

  removePersistedChat(from.id);
  logDiag("connection", "second chat of a person folded", `from=${pairShort(from.roomId)} to=${pairShort(toRoom)} messages=${old.length}`);
  return true;
}

/**
 * 5269c: a pair room as both its halves, shortened — `shortId` keeps only the
 * first 12 characters, and two rooms of one device read the same there
 * (report #300: `from=357054d3b6fb… to=357054d3b6fb…`).
 */
function pairShort(roomId: string): string {
  return roomId.includes(":") ? roomId.split(":").map((p) => p.slice(0, 12)).join(":") : shortId(roomId);
}

/**
 * Every pair chat whose room is not its person's room is folded into it.
 * Returns how many chats were folded. Safe to call at any time and again.
 */
export function foldPersonChats(): number {
  let folded = 0;
  for (const chat of loadPersistedChats()) {
    // 4458ae: which rows may fold is the core's (`fold`, `candidate`).
    if (!peopleAsk<boolean>("fold", { q: "candidate", isGroup: !!chat.isGroup, room: chat.roomId || null })) continue;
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
