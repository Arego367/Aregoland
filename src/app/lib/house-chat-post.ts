/**
 * A post of a house chat through the send box (7197, card 6 6.24).
 *
 * A post goes live to whoever sits in the channel. Everybody else who may read
 * it had it only from a member who was in the channel later, or from the
 * house's node: with neither, a chat opened minutes after the post stood empty.
 * So the author's device also lays one order per reader's device into the
 * travelling pot (row `house-chat`), and it goes out like every other content:
 * over the line, to their Nest, or into the relay mailbox.
 *
 * THE ORDER NAMES THE POST, it does not carry it: the content is read from the
 * author's history when it goes out. So a hundred readers do not lay a hundred
 * copies into the store.
 *
 * WHO GETS IT and WHO TAKES IT is the core's (`house/chat_post.rs`). Before
 * every send the right is asked again (Vision#314): whoever lost the right to
 * write is cut off with the posts others do not have yet, and so is a reader
 * who lost the right to read.
 *
 * WHAT GOES OUT: the post in the clear inside the sealed packet of this one
 * pair. Its signature covers the content, so the receiver checks the author as
 * it does on the live way; no channel key is needed.
 */
import { announceCirclePending, flushReceiptQueue, receiptOf, receiptQueue, stampReceipt, type ReceiptQueueOps } from "@/app/lib/circle-receipts";
import { loadCircleQueues, mayDeliverCircleItem, writeCircleQueues } from "@/app/lib/circle-pot";
import { houseSide } from "@/app/lib/booking-devices";
import { inlineMediaForWire } from "@/app/lib/chat-media";
import { cardsReady, whenCards } from "@/app/lib/core/app-core";
import { houseRoles, houseText as T } from "@/app/lib/core/house-core";
import { registerAskSource } from "@/app/lib/delivery-ask";
import type { AckId } from "@/app/lib/delivery-pipeline";
import { loadQueueOrders, targetOfRoom } from "@/app/lib/delivery-queue";
import { resendFromQueue } from "@/app/lib/delivery-resend";
import { logDiag, shortId } from "@/app/lib/diagnostics";
import type { SendRoom } from "@/app/lib/send-room";
import { forgetCopiesOf, noteCopy, takeBackHousePosts, type HousePost } from "@/app/lib/send-withdraw";
import { pointsQueue } from "@/app/lib/shared-points";
import {
  acceptIncomingWire, applyDecryptedContent, extractPayload, findSpaceChatMessage, fitsStoredBudget, isSpaceChatMessageStored,
  removePendingDecrypt, saveSpaceChatMessage, stripPlaintextContent, verifySpaceChatMessage, type EncryptedPayload, type SpaceChatMessage,
} from "@/app/lib/space-chats";
import { markChannelRead, seedChannelRead } from "@/app/lib/space-chat-unread";
import { isSpaceDead } from "@/app/lib/space-death";
import { loadSpaces, saveSpaces, type SpaceChannel } from "@/app/lib/spaces-domain";
import { SPACES_CHANGED_EVENT } from "@/app/lib/spaces-events";
import i18n from "@/i18n/i18n";

export const SEND_HOUSE_CHAT_EVENT = "aregoland-send-house-chat";

/** One post for one device. */
export interface PendingHouseChat {
  kind: "post";
  spaceId: string;
  channelId: string;
  id: string;
  /** The device that wrote it. */
  author: string;
}

export interface SendHouseChat {
  order: PendingHouseChat;
  recipientDeviceIds: string[];
}

export interface HouseChatPacket {
  _t: "house_chat";
  spaceId: string;
  post: SpaceChatMessage;
  body: EncryptedPayload;
}

/** One message of the line carries this much; a larger post still goes only the live way. */
const MAX_PACKET_CHARS = 160_000;
/** One order per device: above this the house has a node, and the live way with its catch-up stays the only one. */
const MAX_READER_DEVICES = 200;
/** The server's refusal of a post (soft block) comes within this time. */
const REFUSAL_WAIT_MS = 1_000;

/** What waits for a reader's device. */
export const houseChatQueue = pointsQueue<PendingHouseChat>("house-chat", "house-chat", () => announceCirclePending());

// Built on first use: the receipt rules ask the door's tables, and this module
// is loaded inside the door's import cycle.
let ops: ReceiptQueueOps<PendingHouseChat> | null = null;
const receipts = (): ReceiptQueueOps<PendingHouseChat> => (ops ??= receiptQueue<PendingHouseChat>("house-chat", {
  load: houseChatQueue.load,
  write: houseChatQueue.write,
  mayDeliver: (roomId, item, ack) => mayDeliverCircleItem(roomId, item, ack, "house-chat"),
}));

/** A receipt came back on this line. */
export function removeHouseChatByAckIds(roomId: string, ackIds: readonly string[]): number {
  if (!ackIds.length || !targetOfRoom(roomId)) return 0;
  const there = houseChatQueue.load(roomId).filter((p) => ackIds.includes(receiptOf(p).ackId ?? ""));
  if (there.length) forgetCopiesOf(roomId, there.map((p) => p.id));
  return receipts().removeByAckIds(roomId, ackIds);
}

registerAskSource("house-chat", (roomId) =>
  targetOfRoom(roomId) ? receipts().askIds(roomId).map((id) => ({ kind: "house-chat" as const, id })) : [],
);

/** {@link houseChatQueue} `add` for every reader at once: the pot is read once and written once. */
export function addHouseChatPending(order: PendingHouseChat, parks: ReadonlyArray<{ roomId: string; ack: AckId }>): boolean[] {
  const waiting = loadCircleQueues<PendingHouseChat>(parks.map((p) => p.roomId), "house-chat");
  const held = writeCircleQueues("house-chat", "house-chat", parks.map((p, i) => ({
    roomId: p.roomId,
    items: [...waiting[i].filter((w) => w.id !== order.id), stampReceipt(order, "house-chat", p.ack)],
  })));
  announceCirclePending();
  return held;
}

/** The post as it goes out; `null`: it is not in this device's history, or too large for one message. */
export async function houseChatPacket({ spaceId, channelId, id }: PendingHouseChat): Promise<HouseChatPacket | null> {
  const stored = findSpaceChatMessage(channelId, id);
  const full = stored ? await inlineMediaForWire(stored) : null;
  if (!full) return null;
  const { enc: _enc, mls: _mls, ...post } = stripPlaintextContent(full);
  const packet: HouseChatPacket = { _t: "house_chat", spaceId, post, body: extractPayload(full) };
  return JSON.stringify(packet).length <= MAX_PACKET_CHARS ? packet : null;
}

export const houseChatWire = (packet: HouseChatPacket, ob: string | null): HouseChatPacket & { _ob?: string } =>
  (ob ? { ...packet, _ob: ob } : packet);

/** May this post still go to this device? `null`: the house is not here, nothing is known. */
function stands(target: string | null, { spaceId, channelId, author }: HousePost): boolean | null {
  if (!target || !cardsReady()) return null;
  return houseRoles<boolean | undefined>("chatPostStands", { spaceId: T(spaceId), channelId: T(channelId), author: T(author), target: T(target) }) ?? null;
}

/** The right is gone: the order goes, and what my Nest may already have carried to theirs. */
function endOrder(roomId: string, item: PendingHouseChat): void {
  const target = targetOfRoom(roomId);
  for (const o of target ? loadQueueOrders(target, "house", "house-chat") : []) {
    const nest = o.carry?.nest;
    if ((o.order as { item?: { id?: unknown } } | undefined)?.item?.id !== item.id || !o.carry || !nest?.withdraw) continue;
    const { spaceId, channelId, author } = item;
    noteCopy({ way: "nest", key: `${nest.id}|${o.carry.id}`, secret: nest.withdraw, target: o.target, msgIds: [item.id], house: { spaceId, channelId, author } });
  }
  houseChatQueue.remove(roomId, item);
}

const flushing = new Map<string, Promise<void>>();
/** Send what waits on this line; one run per line at a time. */
export function flushHouseChat(send: (room: SendRoom, msg: HouseChatPacket & { _ob?: string }) => Promise<boolean>, roomId: string): Promise<void> {
  const running = flushing.get(roomId);
  if (running) return running;
  const run = (async () => {
    if (!houseChatQueue.load(roomId).length) return;
    await whenCards();
    receipts().ensureDeadlines(roomId);
    await flushReceiptQueue({
      roomId,
      ops: receipts(),
      peerAcknowledges: true,
      items: houseChatQueue.load(roomId),
      send: async (item, ob, marks) => {
        const may = stands(targetOfRoom(roomId), item);
        if (may === false) endOrder(roomId, item);
        if (!may) return "skip";
        const packet = await houseChatPacket(item);
        if (!packet) {
          // The author no longer has the post. Another device of the author may simply not have it yet.
          if (item.author === houseSide(item.spaceId)?.device) houseChatQueue.remove(roomId, item);
          return "skip";
        }
        return resendFromQueue(
          { kind: "house-chat", roomId, receipt: ob, unackedBefore: marks.attempts ?? 0, via: "queue" },
          (room) => send(room, houseChatWire(packet, ob)),
        );
      },
      clearOnSendOk: (item) => { houseChatQueue.remove(roomId, item); },
    });
  })().finally(() => { flushing.delete(roomId); });
  flushing.set(roomId, run);
  return run;
}

// ── Writing ─────────────────────────────────────────────────────────────────

const held = new Map<string, { order: PendingHouseChat; timer: ReturnType<typeof setTimeout> }>();

function release(id: string): void {
  const h = held.get(id);
  if (!h) return;
  clearTimeout(h.timer);
  held.delete(id);
  const { order } = h;
  const recipientDeviceIds = houseRoles<string[] | undefined>("chatPostTargets", { spaceId: T(order.spaceId), channelId: T(order.channelId), me: T(order.author) }) ?? [];
  if (recipientDeviceIds.length === 0) return;
  if (recipientDeviceIds.length > MAX_READER_DEVICES) {
    logDiag("chat", "house post only live, too many readers", `ch=${shortId(order.channelId)} n=${recipientDeviceIds.length}`);
    return;
  }
  const detail: SendHouseChat = { order, recipientDeviceIds };
  window.dispatchEvent(new CustomEvent(SEND_HOUSE_CHAT_EVENT, { detail }));
}

/**
 * This device wrote a post and sent it live. It is held a moment: the server
 * refuses the post of somebody the house has blocked for a while, and then it
 * goes no other way either ({@link houseChatRefused}).
 */
export function houseChatPosted(spaceId: string, msg: Pick<SpaceChatMessage, "id" | "channelId" | "authorId">): void {
  if (typeof window === "undefined" || held.has(msg.id)) return;
  watchHide();
  const order: PendingHouseChat = { kind: "post", spaceId, channelId: msg.channelId, id: msg.id, author: msg.authorId };
  held.set(msg.id, { order, timer: setTimeout(() => release(msg.id), REFUSAL_WAIT_MS) });
}

/** The server took no post of mine in this channel. */
export function houseChatRefused(channelId: string): void {
  for (const [id, h] of held) {
    if (h.order.channelId !== channelId) continue;
    clearTimeout(h.timer);
    held.delete(id);
  }
}

let hideWatched = false;
/** An app that goes away may not come back: what is held goes now. */
function watchHide(): void {
  if (hideWatched) return;
  hideWatched = true;
  const all = () => { for (const id of [...held.keys()]) release(id); };
  window.addEventListener("pagehide", all);
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") all(); });
}

// ── Receiving ───────────────────────────────────────────────────────────────

/** The line under the chat's name in the list: device-local, only forwards. */
function showInList(spaceId: string, msg: SpaceChatMessage): void {
  const lastMessage = msg.type === "image" ? i18n.t("spaces.chatPreviewImage")
    : msg.type === "audio" ? i18n.t("spaces.chatPreviewVoice")
      : msg.type === "file" ? `[${msg.fileName ?? ""}]` : msg.text;
  const later = (ch: SpaceChannel) => ch.id === msg.channelId && !(Date.parse(ch.lastMessageTime ?? "") >= Date.parse(msg.timestamp));
  let hit = false;
  const patch = (chs: SpaceChannel[] | undefined) => (chs ?? []).map((ch) => {
    if (!later(ch)) return ch;
    hit = true;
    return { ...ch, lastMessage, lastMessageTime: msg.timestamp };
  });
  const next = loadSpaces().map((s) => (s.id !== spaceId ? s
    : { ...s, channels: patch(s.channels), rooms: (s.rooms ?? []).map((r) => ({ ...r, channels: patch(r.channels) })) }));
  if (hit) saveSpaces(next);
}

/**
 * One packet from a device of the house. `filed`: it stands in the history.
 * `never`: no later try can take it. `early`: the house, the roles or room in
 * the store are missing here — it comes again.
 */
export async function receiveHouseChat(raw: { spaceId?: unknown; post?: unknown; body?: unknown }, senderDevice: string): Promise<"filed" | "never" | "early"> {
  const { spaceId, post, body } = raw;
  const channelId = (post as { channelId?: unknown } | null)?.channelId;
  if (typeof spaceId !== "string" || !spaceId || typeof channelId !== "string" || !channelId) return "never";
  if (isSpaceDead(spaceId)) return "never";
  const bare = acceptIncomingWire(post, channelId);
  if (!bare) return "never";
  const { enc: _enc, mls: _mls, ...msg } = bare;
  const side = houseSide(spaceId);
  if (!side) return "early";
  const verdict = houseRoles<"take" | "early" | "never">("chatPostTake", {
    spaceId: T(spaceId), channelId: T(channelId), author: T(msg.authorId), sender: T(senderDevice), me: T(side.device),
  });
  if (verdict !== "take") return verdict;
  if (isSpaceChatMessageStored(channelId, msg)) return "filed";
  let full: SpaceChatMessage;
  try {
    full = applyDecryptedContent(msg, body);
  } catch {
    return "never";
  }
  if (!fitsStoredBudget(full) || (await verifySpaceChatMessage(full)) === "invalid") return "never";
  if (!(await saveSpaceChatMessage(channelId, full))) return "early";
  // It may still lie sealed among the posts that wait for their author's key.
  removePendingDecrypt(channelId, [full.id]);
  // Written on another device of mine: nothing new for me.
  if (side.memberOf[full.authorId] === side.me) markChannelRead(channelId, full.timestamp);
  // A chat never opened here has no read mark, and the list would take this post as its start: it is new.
  else if (Date.parse(full.timestamp)) seedChannelRead([{ id: channelId, lastMessageTime: new Date(Date.parse(full.timestamp) - 1).toISOString() }]);
  showInList(spaceId, full);
  return "filed";
}

// ── Rights that change while a post waits ───────────────────────────────────

function dropWithoutRight(): void {
  for (const roomId of houseChatQueue.rooms()) {
    for (const item of houseChatQueue.load(roomId)) {
      if (stands(targetOfRoom(roomId), item) === false) endOrder(roomId, item);
    }
  }
  // The sealed copies on the relay and at their Nests, also those whose order another device of mine ended.
  takeBackHousePosts((post, target) => stands(target, post) === false);
}

let wired = false;
/** App start: a role taken away ends the orders that hung on it. */
export function initHouseChatPosts(): void {
  if (wired || typeof window === "undefined") return;
  wired = true;
  let due: ReturnType<typeof setTimeout> | null = null;
  window.addEventListener(SPACES_CHANGED_EVENT, () => {
    due ??= setTimeout(() => {
      due = null;
      void whenCards().then(dropWithoutRight);
    }, 300);
  });
}
