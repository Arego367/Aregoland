/**
 * 7218 (card 4 4.89): a chat message I delete before anybody has it is never
 * delivered — text and file, 1:1 and group, one message or the whole chat.
 *
 * WHY. „Für mich löschen" only took the message out of the history. Its orders
 * stayed in the queue, a sealed copy lay on the relay mailbox or at the
 * contact's Nest, and the contact got a message its author had deleted.
 *
 * THE QUESTION IS „HAS ANYBODY GOT IT?", asked of the sending ledger
 * ({@link undelivered}). Once ONE device has it, the message counts as sent:
 * what still waits for the others goes on (rule 146), and deleting changes only
 * my side. A message a line took a moment ago, its receipt still out, is
 * decided when the receipt came or its time ran out.
 *
 * WHAT GOES, when nobody has it: every order of it (the queue's own removal,
 * so my other devices and my Nest stop too), its waiting correction, its send
 * history, its ledger record, and every COPY that lies outside.
 *
 * THE COPIES. A sealed copy waits at one of two places: the relay mailbox
 * (`relay-mailbox.ts`) or the contact's Nest (`nest-mail-send.ts`, or carried
 * there by my Nest). Whoever hands one over notes it here ({@link noteCopy})
 * with the key that takes it back: a hash of the packet, which the holder got
 * only hashed once more, so nobody on the way can withdraw a message. A copy
 * goes back when its message was deleted AND no order for its target waits any
 * more. That second half is what a sister device needs: it hears only of the
 * deletion, and the order's absence tells it that the copy is not wanted
 * (taken back, or already received).
 *
 * WITHOUT A NETWORK the withdrawal waits on this device and goes again: at
 * start, back online, back in front, and after {@link RETRY_MS}. After
 * {@link KEEP_MS} the holder has deleted the copy itself.
 *
 * WHAT IT CANNOT DO: bring back what a device already took, or a copy that
 * another own device laid on the relay before that device opens again.
 */
import { localKey, readLocal, writeLocal } from "@/app/lib/local-store";
import { DELIVERY_QUEUE_CHANGED, loadOrders, loadOrdersOfFamily, removeOrders, roomOfTarget, targetOfRoom } from "@/app/lib/delivery-queue";
import { chatSending, dropSendingRecords, readSendingLedger, type SendingRecord } from "@/app/lib/sending-ledger";
import { removeEditPending } from "@/app/lib/chat-signals";
import { forgetContactSend } from "@/app/lib/contact-delivery";
import { awaitingReceipt, isTakenBack, markTakenBack } from "@/app/lib/taken-back";
import { logDiag, shortId } from "@/app/lib/diagnostics";

/** 7197: where a post of a house chat belongs. The right to it can end while its copy waits (Vision#314). */
export interface HousePost { spaceId: string; channelId: string; author: string }

/** One sealed copy of a chat message of mine, outside this device. */
export interface SentCopy {
  way: "relay" | "nest";
  /** Relay: `<box>|<parcel id>`. Nest: `<nest id>|<mail id>`. */
  key: string;
  /** Takes it back (`withdrawKey`, the core's). */
  secret: string;
  /** The device it is for, as the queue names it. */
  target: string;
  msgIds: string[];
  house?: HousePost;
  at: number;
  /** Its message was deleted. */
  gone?: true;
  tries?: number;
  nextAt?: number;
}

interface Stored {
  copies: SentCopy[];
  /** Deleted while a receipt was still out. */
  open: string[];
  /** 7260: those of `open` that went with a whole 1:1 chat — their orders left the queue at once. */
  cleared: string[];
}

const COPIES_KEY = localKey("aregoland_sent_copies", {
  stays: "transport",
  why: "7218: welche versiegelten Kopien eigener, noch nicht quittierter Nachrichten dieses Gerät beim Relay-Postfach oder beim Nest eines Kontakts abgelegt hat, damit es sie beim Löschen zurückholen kann. Nur Kennungen, kein Inhalt.",
});

/** The holders keep a copy 7 days; a day more for clocks. */
const KEEP_MS = 8 * 24 * 60 * 60 * 1000;
const COPIES_MAX = 1000;
const RETRY_MS = [5_000, 30_000, 120_000, 600_000, 1_800_000];
/** How long a deletion waits for a receipt that is still out, asked this often. */
const RECEIPT_LOOK_MS = 500;
const NEST_ANSWER_MS = 15_000;

const texts = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

function read(): Stored {
  try {
    const v = JSON.parse(readLocal(COPIES_KEY) ?? "null") as Partial<Stored> | null;
    const now = Date.now();
    return {
      copies: (Array.isArray(v?.copies) ? v.copies : []).filter((c) => c && typeof c.key === "string" && Array.isArray(c.msgIds) && now - c.at < KEEP_MS),
      open: texts(v?.open),
      cleared: texts(v?.cleared),
    };
  } catch {
    return { copies: [], open: [], cleared: [] };
  }
}

function write(s: Stored): void {
  // A full store: the copy is then not known here and simply stays with its holder.
  // One post of a house is a copy per reader: those give way first, a receiver asks for the right again anyway.
  let over = s.copies.length - COPIES_MAX;
  const copies = over > 0 ? s.copies.filter((c) => !(c.house && !c.gone && over-- > 0)).slice(-COPIES_MAX) : s.copies;
  try { writeLocal(COPIES_KEY, JSON.stringify({ copies, open: s.open, cleared: s.cleared })); } catch { /* see above */ }
}

const same = (a: Pick<SentCopy, "way" | "key">, b: Pick<SentCopy, "way" | "key">) => a.way === b.way && a.key === b.key;

/** A copy was handed over (or is about to be). Only of a chat message: other sendings have no `msgIds`. */
export function noteCopy(c: Omit<SentCopy, "at" | "gone" | "tries" | "nextAt">): void {
  if (!c.msgIds.length || !c.secret) return;
  const s = read();
  const had = s.copies.find((x) => same(x, c));
  const gone = had?.gone || c.msgIds.some(isTakenBack);
  s.copies = [...s.copies.filter((x) => !same(x, c)), { ...(had?.house ? { house: had.house } : {}), ...c, at: Date.now(), ...(gone ? { gone: true as const } : {}) }];
  write(s);
  if (gone) schedule(0);
}

/** The holder answered for good (taken, or deleted there): nothing to take back any more. */
export function forgetCopy(way: SentCopy["way"], key: string): void {
  const s = read();
  const copies = s.copies.filter((x) => !same(x, { way, key }));
  if (copies.length !== s.copies.length) write({ ...s, copies });
}

/** `target` has these messages: its copies are only doubles now, and run out by themselves. */
export function forgetCopiesOf(roomId: string, msgIds: readonly string[]): void {
  const target = targetOfRoom(roomId);
  const s = read();
  const copies = s.copies.filter((c) => c.target !== target || !c.msgIds.some((id) => msgIds.includes(id)));
  if (copies.length !== s.copies.length) write({ ...s, copies });
}

const waitsFor = (target: string, msgIds: readonly string[]) => loadOrders(target).some((o) => msgIds.includes(o.receipt));

/**
 * Has nobody got this message? A target that was parked, has no order left and
 * no end noted took it without a receipt (an app from before the receipts):
 * that counts as received.
 */
export function undelivered(record: SendingRecord | null | undefined, waiting: ReadonlySet<string>): boolean {
  if (!record) return true;
  if (record.done) return false;
  return Object.entries(record.parked).every(([target, receipt]) =>
    record.reached[target] !== receipt && (waiting.has(target) || record.ended?.[target] === receipt));
}

/**
 * Own messages deleted „für mich", one or a whole chat: those nobody has yet
 * are taken back, the others stay as sent. Answers those that provably reached
 * nobody; one whose receipt is still out is decided later ({@link onLateTakeBack}).
 * `chatGoes`: its whole 1:1 chat is cleared, so its orders leave the queue with it.
 */
export function takeBackUndelivered(msgIds: readonly string[], chatGoes = false): string[] {
  const late = msgIds.filter((id) => awaitingReceipt(id));
  if (late.length) {
    if (chatGoes) noteCarried(new Set(late)); // the orders know these copies, and are gone when it is decided
    const s = read();
    write({ ...s, open: [...new Set([...s.open, ...late])], cleared: chatGoes ? [...new Set([...s.cleared, ...late])] : s.cleared });
    schedule(RECEIPT_LOOK_MS);
  }
  return decide(msgIds.filter((id) => !late.includes(id)));
}

let lateTakeBack: ((msgIds: readonly string[]) => void) | null = null;

/** 7260: hears which messages were taken back once their receipt stayed out. */
export function onLateTakeBack(fn: (msgIds: readonly string[]) => void): void {
  lateTakeBack = fn;
}

/** `cleared`: orders that are missing left with their chat, so they say nothing about a delivery. */
function decide(msgIds: readonly string[], cleared: ReadonlySet<string> = new Set()): string[] {
  if (!msgIds.length) return [];
  const asked = new Set(msgIds);
  const waiting = new Map<string, Set<string>>();
  for (const o of [...loadOrdersOfFamily("text"), ...loadOrdersOfFamily("file")]) {
    if (asked.has(o.receipt)) (waiting.get(o.receipt) ?? waiting.set(o.receipt, new Set()).get(o.receipt)!).add(o.target);
  }
  const ledger = readSendingLedger();
  const back = msgIds.filter((id) => {
    const record = ledger.get(chatSending(id));
    return undelivered(record, cleared.has(id) ? new Set(Object.keys(record?.parked ?? {})) : waiting.get(id) ?? new Set());
  });
  // 7260: an old message has neither record nor order any more. Nothing of it is
  // on its way, but that is no proof that nobody has it.
  const proven = back.filter((id) => waiting.has(id) || Object.keys(ledger.get(chatSending(id))?.parked ?? {}).length > 0);
  takeBack(back);
  // Delivered to one, still waiting for others: those copies follow their orders.
  markGone(msgIds.filter((id) => !back.includes(id)));
  return proven;
}

/** What my Nest may already have carried to theirs: the order knows its key. */
function noteCarried(ids: ReadonlySet<string>): void {
  for (const o of [...loadOrdersOfFamily("text"), ...loadOrdersOfFamily("file")]) {
    const nest = o.carry?.nest;
    if (ids.has(o.receipt) && o.carry && nest?.withdraw) noteCopy({ way: "nest", key: `${nest.id}|${o.carry.id}`, secret: nest.withdraw, target: o.target, msgIds: [o.receipt] });
  }
}

/** Takes these messages back from everywhere, without asking who has them („Für beide löschen"). */
export function takeBack(msgIds: readonly string[]): void {
  if (!msgIds.length) return;
  markTakenBack(msgIds);
  const ids = new Set(msgIds);
  const targets = new Set<string>();
  for (const o of [...loadOrdersOfFamily("text"), ...loadOrdersOfFamily("file")]) {
    if (!ids.has(o.receipt)) continue;
    targets.add(o.target);
  }
  noteCarried(ids);
  for (const target of targets) {
    removeOrders(target, [...ids]);
    const room = roomOfTarget(target);
    if (!room) continue;
    for (const id of ids) {
      removeEditPending(room, id);
      forgetContactSend(room, "msg", id);
      forgetContactSend(room, "file", id);
    }
  }
  const ledger = readSendingLedger();
  const records = msgIds.map(chatSending).filter((id) => ledger.has(id));
  if (records.length) dropSendingRecords(records);
  if (targets.size) logDiag("delivery", "sending taken back", `messages=${msgIds.length} targets=${targets.size}`);
  markGone(msgIds);
}

/** These messages were deleted, here or on another own device: copies nobody waits for go back. */
export function markGone(msgIds: readonly string[]): void {
  if (!msgIds.length) return;
  const ids = new Set(msgIds);
  const s = read();
  let hit = false;
  const copies = s.copies.map((c) => {
    if (c.gone || !c.msgIds.some((id) => ids.has(id))) return c;
    hit = true;
    return { ...c, gone: true as const };
  });
  if (!hit) return;
  write({ ...s, copies });
  schedule(0);
}

/** 7197: copies of house posts whose right ended go back; `ended` is asked per post and target. */
export function takeBackHousePosts(ended: (post: HousePost, target: string) => boolean): void {
  const s = read();
  let hit = false;
  const copies = s.copies.map((c) => {
    if (c.gone || !c.house || !ended(c.house, c.target)) return c;
    hit = true;
    return { ...c, gone: true as const };
  });
  if (!hit) return;
  write({ ...s, copies });
  schedule(0);
}

/** 7197x: does a copy of this house still lie outside? */
export function copiesOfHouse(spaceId: string): boolean {
  return read().copies.some((c) => !c.gone && c.house?.spaceId === spaceId);
}

// ── Taking the copies back ───────────────────────────────────────────────────

let timer: ReturnType<typeof setTimeout> | null = null;
let timerAt = Infinity;
let running = false;

function schedule(inMs: number): void {
  const at = Date.now() + inMs;
  if (timer && timerAt <= at) return;
  if (timer) clearTimeout(timer);
  timerAt = at;
  timer = setTimeout(() => { timer = null; timerAt = Infinity; void run(false); }, inMs);
}

async function withdraw(c: SentCopy): Promise<boolean> {
  const [place, id] = c.key.split("|");
  if (!place || !id) return true;
  if (c.way === "relay") return (await import("@/app/lib/relay-mailbox")).withdrawRelayParcel(c.key, c.secret);
  return (await import("@/app/lib/nest/nest-mail-withdraw")).withdrawNestMail(place, id, c.secret, NEST_ANSWER_MS);
}

/** One round over what is due; `all` = the network or the app is back, so nothing waits for its turn. */
async function run(all: boolean): Promise<void> {
  if (running) return;
  running = true;
  try {
    const open = read().open;
    const settled = open.filter((id) => !awaitingReceipt(id));
    if (settled.length) {
      const s = read();
      const cleared = new Set(s.cleared.filter((id) => settled.includes(id)));
      write({ ...s, open: s.open.filter((id) => !settled.includes(id)), cleared: s.cleared.filter((id) => !cleared.has(id)) });
      const back = decide(settled, cleared);
      if (back.length) lateTakeBack?.(back);
    }
    const now = Date.now();
    const due = read().copies.filter((c) => c.gone && (all || (c.nextAt ?? 0) <= now) && !waitsFor(c.target, c.msgIds));
    await Promise.all(due.map(async (c) => {
      const done = await withdraw(c).catch(() => false);
      logDiag("delivery", "sent copy withdrawn", `way=${c.way} to=${shortId(c.target)} done=${done}`);
      if (done) { forgetCopy(c.way, c.key); return; }
      const s = read();
      const tries = (c.tries ?? 0) + 1;
      write({ ...s, copies: s.copies.map((x) => (same(x, c) ? { ...x, tries, nextAt: Date.now() + RETRY_MS[Math.min(tries, RETRY_MS.length) - 1] } : x)) });
    }));
  } finally {
    running = false;
    const s = read();
    if (s.open.length) schedule(RECEIPT_LOOK_MS);
    // One whose order still waits is looked at when the queue changes.
    const next = Math.min(...s.copies.filter((c) => c.gone && !waitsFor(c.target, c.msgIds)).map((c) => c.nextAt ?? 0));
    if (Number.isFinite(next)) schedule(Math.max(0, next - Date.now()));
  }
}

/** For the scenario: run what is due now and wait for it. */
export async function settleWithdrawals(): Promise<void> { // test seam (2943l)
  await run(true);
}

/** For the scenario: the copies known here of these messages. */
export function copiesOf(msgId: string): SentCopy[] { // test seam (2943l)
  return read().copies.filter((c) => c.msgIds.includes(msgId));
}

let started = false;

export function initSendWithdraw(): void {
  if (started || typeof window === "undefined") return;
  started = true;
  void run(true);
  window.addEventListener("online", () => { void run(true); });
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") void run(true); });
  window.addEventListener(DELIVERY_QUEUE_CHANGED, () => { if (read().copies.some((c) => c.gone && !c.tries)) schedule(1_000); });
}
