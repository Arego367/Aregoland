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
 * who lost the right to read. A posting block (6.65) counts the same: this
 * device asks the server for its own blocks before a post goes out here. A house
 * ban (6.71) shuts out reader and author alike (`house-closed.ts`).
 *
 * WHAT GOES OUT: the post in the clear inside the sealed packet of this one
 * pair. Its signature covers the content, so the receiver checks the author as
 * it does on the live way; no channel key is needed. What is larger than one
 * message (a picture, a voice message, a file) goes in pieces, and the bytes of
 * a file from 8 MB are an order of their own behind its post
 * (`house-chat-media.ts`).
 */
import { announceCirclePending, flushReceiptQueue, receiptOf, receiptQueue, stampReceipt, type ReceiptQueueOps } from "@/app/lib/circle-receipts";
import { loadCircleQueues, mayDeliverCircleItem, writeCircleQueues } from "@/app/lib/circle-pot";
import { houseSide } from "@/app/lib/booking-devices";
import { inlineMediaForWire } from "@/app/lib/chat-media";
import { bytesAsFile, mayTakePost, postAsFile, type HouseFile } from "@/app/lib/house-chat-media";
import { isChunkedFileMessage } from "@/app/lib/space-chat-files";
import { cardsReady, whenCards } from "@/app/lib/core/app-core";
import { houseRoles, houseText as T } from "@/app/lib/core/house-core";
import { houseClosed, houseClosedKnown, houseResend, onHouseClosed } from "@/app/lib/house-closed";
import { forgetPostingBlock, notePostingBlock, postingBlocked, postingBlockKnown } from "@/app/lib/house-posting-block";
import { registerAskSource } from "@/app/lib/delivery-ask";
import type { AckId } from "@/app/lib/delivery-pipeline";
import { loadQueueOrders, targetDevice, targetOfRoom } from "@/app/lib/delivery-queue";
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

/**
 * What one device waits for: a post (`post`), the bytes of a file whose post
 * names only the fingerprint (`bytes`), or, the other way round, the author's
 * device a reader asks for those bytes (`want`).
 */
export interface PendingHouseChat {
  kind: "post" | "bytes" | "want";
  spaceId: string;
  channelId: string;
  /** The post's id. */
  id: string;
  /** The device that wrote it. */
  author: string;
  /** `bytes`: that device asked for them. */
  asked?: true;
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
/** A reader asks the author's device for the bytes of a file. */
export interface HouseChatWant {
  _t: "house_chat";
  spaceId: string;
  want: { channelId: string; id: string; fileHash: string };
}
/** 7197av: a device can place now what it could not: the other side sends again what waits for it. */
export interface HouseChatReady {
  _t: "house_chat";
  spaceId: string;
  ready: true;
}
/** An order as it goes out: one message, or a medium in pieces. */
export type HouseChatLoad = { packet: HouseChatPacket | HouseChatWant } | { file: HouseFile };
/** The two ways of the line (`p2p-manager.ts`), and the knock for a device that is there without one. */
export interface HouseChatLine {
  sendHouseChat(room: SendRoom, msg: (HouseChatPacket | HouseChatWant) & { _ob?: string }): Promise<boolean>;
  sendHouseFile(room: SendRoom, file: HouseFile, ob: string | null): Promise<boolean>;
  knockPeer(room: SendRoom): void;
}

/** One message of the line carries this much; a larger post goes in pieces. */
const MAX_PACKET_CHARS = 160_000;
/** One order per device: above this the house has a node, and the live way with its catch-up stays the only one. */
const MAX_READER_DEVICES = 200;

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

const sameOrder = (a: PendingHouseChat, b: PendingHouseChat) => a.id === b.id && a.kind === b.kind;
/** The name its copies outside are noted under: a post and the bytes behind it are two copies. */
const copyName = (o: PendingHouseChat) => (o.kind === "bytes" ? `${o.id}|bytes` : o.id);

/** A receipt came back on this line. */
export function removeHouseChatByAckIds(roomId: string, ackIds: readonly string[]): number {
  if (!ackIds.length || !targetOfRoom(roomId)) return 0;
  const there = houseChatQueue.load(roomId).filter((p) => ackIds.includes(receiptOf(p).ackId ?? ""));
  if (there.length) forgetCopiesOf(roomId, there.map(copyName));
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
    items: [...waiting[i].filter((w) => !sameOrder(w, order)), stampReceipt(order, "house-chat", p.ack)],
  })));
  announceCirclePending();
  return held;
}

/** The order as it goes out to `roomId`'s device; `null`: this device does not have what it names. */
export async function houseChatLoad(order: PendingHouseChat): Promise<HouseChatLoad | null> {
  const { kind, spaceId, channelId, id, author } = order;
  const stored = findSpaceChatMessage(channelId, id);
  if (!stored) return null;
  if (kind === "want") return stored.fileHash ? { packet: { _t: "house_chat", spaceId, want: { channelId, id, fileHash: stored.fileHash } } } : null;
  const ref = { spaceId, channelId, id, author };
  // Asked again while it runs; to whom it goes was asked just before.
  const may = () => writes(ref);
  if (kind === "bytes") {
    const file = await bytesAsFile(ref, order.asked === true, may);
    return file && { file };
  }
  // The post of a large file was signed without its bytes, and goes that way.
  const full = isChunkedFileMessage(stored) ? stored : await inlineMediaForWire(stored);
  if (!full) return null;
  const { enc: _enc, mls: _mls, ...post } = stripPlaintextContent(full);
  const packet: HouseChatPacket = { _t: "house_chat", spaceId, post, body: extractPayload(full) };
  return JSON.stringify(packet).length <= MAX_PACKET_CHARS ? { packet } : { file: postAsFile(packet, ref, MAX_PACKET_CHARS, may) };
}

/**
 * Put it on the line; from there it also goes to their Nest or the relay. Not
 * taken: a device whose app is open is told that something waits for it
 * (7197ak). That is no wake: nothing rings and a closed app hears nothing, so
 * each member's own choice for the house's chat stands (`wakeSpaceMembers`).
 */
export async function sendHouseChatLoad(line: HouseChatLine, room: SendRoom, target: string | null, load: HouseChatLoad, ob: string | null): Promise<boolean> {
  const went = await putOnLine(line, room, target, load, ob);
  if (!went && !postingBlockKnown("packet" in load ? load.packet.spaceId : load.file.ref.spaceId)) line.knockPeer(room);
  return went;
}

async function putOnLine(line: HouseChatLine, room: SendRoom, target: string | null, load: HouseChatLoad, ob: string | null): Promise<boolean> {
  if ("packet" in load) {
    if ("post" in load.packet && !(await freeToPost(load.packet.spaceId))) return false;
    return line.sendHouseChat(room, ob ? { ...load.packet, _ob: ob } : load.packet);
  }
  const { file } = load;
  if (!(await freeToPost(file.ref.spaceId))) return false;
  return line.sendHouseFile(room, { ...file, may: () => stands(target, file.ref) !== false && !postingBlockKnown(file.ref.spaceId) && !houseClosedKnown(file.ref.spaceId, target) }, ob);
}

/** No posting block on me in this house. One that stands ends what waits; without an answer it goes on waiting. */
async function freeToPost(spaceId: string): Promise<boolean> {
  const blocked = await postingBlocked(spaceId);
  if (blocked) endMine(spaceId);
  return blocked === false;
}

/** The house has blocked me from writing: what others do not have yet does not reach them any more. */
function endMine(spaceId: string): void {
  const me = houseSide(spaceId)?.device;
  const mine = (p: { spaceId: string; author: string }) => p.spaceId === spaceId && p.author === me;
  for (const roomId of houseChatQueue.rooms()) {
    for (const item of houseChatQueue.load(roomId)) if (item.kind !== "want" && mine(item)) endOrder(roomId, item);
  }
  takeBackHousePosts(mine);
}

/** May this post still go to this device? `null`: the house is not here, nothing is known. */
function writes(ref: HousePost): boolean {
  return stands(ref.author, ref) !== false;
}
/** `target` may be a queue's, marked with a further identity of mine; the member list knows the plain device. */
export function stands(target: string | null, { spaceId, channelId, author }: HousePost): boolean | null {
  if (!target || !cardsReady()) return null;
  return houseRoles<boolean | undefined>("chatPostStands", { spaceId: T(spaceId), channelId: T(channelId), author: T(author), target: T(targetDevice(target)) }) ?? null;
}

/** May this order go out on this line? A question goes to the author, so the reader in it is me. */
function mayGo(roomId: string, item: PendingHouseChat): boolean | null {
  return stands(item.kind === "want" ? houseSide(item.spaceId)?.device ?? null : targetOfRoom(roomId), item);
}

/** The right is gone: the order goes, and what my Nest may already have carried to theirs. */
function endOrder(roomId: string, item: PendingHouseChat): void {
  const target = targetOfRoom(roomId);
  for (const o of target ? loadQueueOrders(target, "house", "house-chat") : []) {
    const nest = o.carry?.nest;
    const waits = (o.order as { item?: PendingHouseChat } | undefined)?.item;
    if (!waits || !sameOrder(waits, item) || !o.carry || !nest?.withdraw) continue;
    const { spaceId, channelId, author } = item;
    noteCopy({ way: "nest", key: `${nest.id}|${o.carry.id}`, secret: nest.withdraw, target: o.target, msgIds: [copyName(item)], house: { spaceId, channelId, author } });
  }
  houseChatQueue.remove(roomId, item);
}

const flushing = new Map<string, Promise<void>>();
/**
 * Send what waits on this line; one run per line at a time. The bytes of files
 * run beside the posts: a long one must not hold back what is written meanwhile.
 */
export async function flushHouseChat(line: HouseChatLine, roomId: string): Promise<void> {
  await Promise.all([flushPart(line, roomId, false), flushPart(line, roomId, true)]);
}

function flushPart(line: HouseChatLine, roomId: string, bytes: boolean): Promise<void> {
  const key = `${roomId}|${bytes ? "bytes" : "posts"}`;
  const running = flushing.get(key);
  if (running) return running;
  const mine = () => houseChatQueue.load(roomId).filter((p) => (p.kind === "bytes") === bytes);
  const run = (async () => {
    if (!mine().length) return;
    await whenCards();
    receipts().ensureDeadlines(roomId);
    await flushReceiptQueue({
      roomId,
      ops: { ...receipts(), load: mine },
      peerAcknowledges: true,
      items: mine(),
      send: async (item, ob, marks) => {
        const may = mayGo(roomId, item);
        if (may === false) endOrder(roomId, item);
        if (!may) return "skip";
        const load = await houseChatLoad(item);
        if (!load) {
          // The author no longer has the post. Another device of the author may simply not have it yet.
          if (item.kind === "want" || item.author === houseSide(item.spaceId)?.device) houseChatQueue.remove(roomId, item);
          return "skip";
        }
        const went = await houseResend(item.spaceId, roomId, () => endOrder(roomId, item), () => resendFromQueue(
          { kind: "house-chat", roomId, receipt: ob, unackedBefore: marks.attempts ?? 0, via: "queue" },
          (room) => sendHouseChatLoad(line, room, targetOfRoom(roomId), load, ob),
        ));
        // A medium nobody answered for (an app from before it) keeps nothing behind it waiting.
        return went === false && "file" in load ? "skip" : went;
      },
      clearOnSendOk: (item) => { houseChatQueue.remove(roomId, item); },
    });
  })().finally(() => { flushing.delete(key); });
  flushing.set(key, run);
  return run;
}

// ── Writing ─────────────────────────────────────────────────────────────────

function lay(order: PendingHouseChat): void {
  const recipientDeviceIds = houseRoles<string[] | undefined>("chatPostTargets", { spaceId: T(order.spaceId), channelId: T(order.channelId), me: T(order.author) }) ?? [];
  if (recipientDeviceIds.length === 0) return;
  if (recipientDeviceIds.length > MAX_READER_DEVICES) {
    logDiag("chat", "house post only live, too many readers", `ch=${shortId(order.channelId)} n=${recipientDeviceIds.length}`);
    return;
  }
  sendOrder({ order, recipientDeviceIds });
  const msg = findSpaceChatMessage(order.channelId, order.id);
  if (msg && isChunkedFileMessage(msg)) sendOrder({ order: { ...order, kind: "bytes" }, recipientDeviceIds });
}

function sendOrder(detail: SendHouseChat): void {
  window.dispatchEvent(new CustomEvent(SEND_HOUSE_CHAT_EVENT, { detail }));
}

/**
 * Nobody in the open chat could deliver this file: the author's devices are
 * asked, also when none of them has the app open now.
 */
export function askHouseFile(channelId: string, msgId: string): void {
  const msg = findSpaceChatMessage(channelId, msgId);
  if (!msg || msg.mediaId || !isChunkedFileMessage(msg)) return;
  const house = loadSpaces().find((s) => [s.channels, ...(s.rooms ?? []).map((r) => r.channels)].some((chs) => chs?.some((c) => c.id === channelId)));
  const side = house && houseSide(house.id);
  if (!side) return;
  const writer = side.memberOf[msg.authorId];
  const recipientDeviceIds = Object.keys(side.memberOf).filter((d) => !!writer && side.memberOf[d] === writer && d !== side.device);
  if (recipientDeviceIds.length) sendOrder({ order: { kind: "want", spaceId: side.spaceId, channelId, id: msgId, author: msg.authorId }, recipientDeviceIds });
}

/**
 * This device wrote a post and sent it live. The order reads the post from the
 * history, so it waits for `stored`: a large file takes a moment to get there.
 */
export function houseChatPosted(spaceId: string, msg: Pick<SpaceChatMessage, "id" | "channelId" | "authorId">, stored: Promise<unknown>): void {
  if (typeof window === "undefined") return;
  const order: PendingHouseChat = { kind: "post", spaceId, channelId: msg.channelId, id: msg.id, author: msg.authorId };
  void stored.catch(() => false).then(() => lay(order));
}

/** The server took no post of mine in this house: a posting block stands. */
export function houseChatRefused(spaceId: string): void {
  notePostingBlock(spaceId);
  endMine(spaceId);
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
    return { ...ch, lastMessage, lastMessageTime: msg.timestamp, lastMessageBy: msg.authorId };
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
export async function receiveHouseChat(raw: { spaceId?: unknown; post?: unknown; body?: unknown; want?: unknown }, senderDevice: string): Promise<"filed" | "never" | "early"> {
  const { spaceId, post, body } = raw;
  if (raw.want !== undefined) return receiveWant(spaceId, raw.want, senderDevice);
  const channelId = (post as { channelId?: unknown } | null)?.channelId;
  if (typeof spaceId !== "string" || !spaceId || typeof channelId !== "string" || !channelId) return "never";
  if (isSpaceDead(spaceId)) return "never";
  const bare = acceptIncomingWire(post, channelId);
  if (!bare) return "never";
  const { enc: _enc, mls: _mls, ...msg } = bare;
  const side = houseSide(spaceId);
  if (!side) return "early";
  const verdict = mayTakePost({ spaceId, channelId, id: msg.id, author: msg.authorId }, senderDevice, side.device);
  if (verdict !== "take") return verdict;
  if (await houseClosed(spaceId, senderDevice)) return "never";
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
  // The channel's line writes the same for its own ways (`noteArrival`, 6146).
  logDiag("chat", "post came in via send-box", `ch=${shortId(channelId)} author=${shortId(full.authorId)} from=${shortId(senderDevice)}`);
  return "filed";
}

/** A reader asks for the bytes of a file of mine: they go to that device alone. */
function receiveWant(spaceId: unknown, want: unknown, senderDevice: string): "filed" | "never" | "early" {
  const { channelId, id, fileHash } = (want ?? {}) as Partial<HouseChatWant["want"]>;
  if (typeof spaceId !== "string" || typeof channelId !== "string" || typeof id !== "string" || isSpaceDead(spaceId)) return "never";
  const side = houseSide(spaceId);
  if (!side) return "early";
  const msg = findSpaceChatMessage(channelId, id);
  if (!msg?.mediaId || !isChunkedFileMessage(msg) || msg.fileHash !== fileHash || side.memberOf[msg.authorId] !== side.me) return "never";
  const may = stands(senderDevice, { spaceId, channelId, author: msg.authorId });
  if (!may) return may === null ? "early" : "never";
  sendOrder({ order: { kind: "bytes", spaceId, channelId, id, author: msg.authorId, asked: true }, recipientDeviceIds: [senderDevice] });
  return "filed";
}

// ── Rights that change while a post waits ───────────────────────────────────

function dropWithoutRight(): void {
  for (const roomId of houseChatQueue.rooms()) {
    for (const item of houseChatQueue.load(roomId)) {
      if (mayGo(roomId, item) === false) endOrder(roomId, item);
    }
  }
  // The sealed copies on the relay and at their Nests, also those whose order another device of mine ended.
  takeBackHousePosts((post, target) => stands(target, post) === false);
}

let wired = false;
/** App start: a role taken away, or a posting block, ends the orders that hung on it. */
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
  onHouseClosed((spaceId, isOut) => {
    for (const roomId of houseChatQueue.rooms()) {
      if (!isOut(targetOfRoom(roomId) ?? "")) continue;
      for (const item of houseChatQueue.load(roomId)) if (item.spaceId === spaceId) endOrder(roomId, item);
    }
    takeBackHousePosts((post, target) => post.spaceId === spaceId && isOut(target));
  });
  // The server says that a block was set or lifted, and nothing more: ask for it.
  window.addEventListener("aregoland-soft-blocks-changed", (e) => {
    const spaceId = (e as CustomEvent<{ space_id?: string | null }>).detail?.space_id;
    if (!spaceId) return;
    forgetPostingBlock(spaceId);
    if (houseSide(spaceId)) void whenCards().then(() => freeToPost(spaceId));
  });
}
