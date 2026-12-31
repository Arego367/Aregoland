/**
 * The relay mailbox — sealed sends for people without a Nest (task 6595; the
 * service is kz-neu `deploy/hosts/relay-mailbox/relay-mailbox.py` on
 * relay.aregoland.eu, laid by the keymaster part `relay-mailbox`).
 *
 * WHY. A send whose recipient device is not reachable waits in the sender's
 * queue and wakes the recipient. When the recipient has no Nest and the
 * sender's app ends right after sending, the content stayed on the sender's
 * phone and the recipient got only an empty wake-up (6583). Aras decided
 * (6583l/6583o, Q1805–1808, Q1814): the sender's app lays the SEALED send on the
 * relay at send time, beside the live path; the recipient device takes it on
 * wake-up and on open.
 *
 * SENDER (`depositRelayMail`, called by the Nest mail route when the person
 * has no Nest card, `nest-mail-send.ts`). The parcel is the Nest mail's item —
 * `{id, from, jwk, inner, sig, to, kind, at}`, `inner` = the packet exactly as
 * the line carries it, `sig` = my identity key over the Nest mail's signed
 * string with the RECIPIENT DEVICE in the Nest's place (the core's
 * `mailSigned`) — sealed PWv1 to that device (`encryptForRecipient`, its
 * sealing key). The relay sees the sealed bytes at a blinded address and
 * nothing else. It changes nothing in the queue: the send still answers
 * „not taken", the door parks and wakes as before, and the recipient's own
 * receipt clears it (Aras: a full mailbox → the sender keeps trying as today).
 * A body (a file above 8 MiB, `nest:body`) never goes here.
 *
 * A DEPOSIT THAT FAILS GOES AGAIN (6826). The queue resends only over a
 * standing line, so while the recipient is away it never comes back here: one
 * failed request cost the send its way over the relay. Two answers:
 *  - Small parcels go with `keepalive`. The browser allows 64 KiB of those in
 *    flight per page and counts one until its answer's BODY is read — unread
 *    ones piled up on a page open for days until every small deposit was
 *    refused before it left the device. So the answer is always read, and a
 *    refused keepalive send goes at once as an ordinary one ({@link put}).
 *  - No answer, or `later` (the service is busy): laid again after the core's
 *    `retryMs`, at once when the device is online again or the app comes to
 *    the front ({@link keepForRetry}).
 *  - The app closed before the relay had it: the sealed parcel is written down
 *    before its first request (`relay-deposit-store.ts`) and deleted when the
 *    relay holds it; the next start lays what is left ({@link layHeldDeposits}).
 * Either way only while the message still waits in the queue: a deleted or a
 * delivered one is dropped here too.
 *
 * RECIPIENT (`takeRelayMail`, on wake-up and on open). Proves the mailbox key
 * by ECDH against the relay's proof key (no signature: a passkey would prompt,
 * a locked keystore phone cannot sign on a wake-up), opens each parcel with
 * its opening key, checks the sender's signature for THIS device
 * (`nestMailItemHolds`), and files the packet through the Nest mail's sink —
 * the P2P manager's `ingestFromNest`, the same handlers and de-duplication by
 * message id as the line, so a copy that came live already is simply filed
 * again as known. Filed or not holding → deleted on the relay; not filed yet →
 * it stays for the next pickup (the relay drops it after 7 days).
 *
 * A CONTACT REQUEST OUT OF A HOUSE and its answer wait here too (6682bj, 6682bp): laid and judged in
 * `contact-request-mail.ts`, which knows whose request may be shown.
 *
 * THE FORMATS (must match the service) are the core's, card 10 part
 * `relayMailbox` (`core/src/cards/cloud/relay_mailbox.rs`), so the native
 * app speaks to the relay alike: the box address, the parcel id, the open
 * proof, what a deposit's answer means, the address and the limits.
 *
 * What was laid this run is remembered in memory only (a later run asks the
 * relay with HEAD before it uploads).
 */

import type { HousePost } from "@/app/lib/send-withdraw";
import { loadIdentity, type UserIdentity } from "@/app/auth/identity";
import { deriveRoomId } from "@/app/auth/share";
import { encryptForRecipient, decryptFromSender } from "@/app/lib/cross-owner-crypto";
import { getSealingKey } from "@/app/lib/learned-identity-keys";
import { getOpeningKey, getOwnSealingKey } from "@/app/lib/device-seal-key";
import { getNestMailSink, type NestMailSink } from "@/app/lib/nest/nest-mail-sink";
import { nestMailItemHolds, nestMailInnerPacket, type NestMailItem } from "@/app/lib/nest/nest-mail-take";
import { logDiag, shortId } from "@/app/lib/diagnostics";
import { MAILED_ANSWER_TAG, MAILED_REQUEST_TAG, mailedRequestProfiles } from "@/app/lib/contact-request-sinks";
import { queryCard, whenCards, CoreCard } from "@/app/lib/core/app-core";
import { isTakenBack } from "@/app/lib/taken-back";
import { dropDeposit, heldDeposits, keepDeposit, type HeldDeposit } from "@/app/lib/relay-deposit-store";

/** The core's answers (card 10 part `relayMailbox`). */
const ask = <T>(q: string, args: Record<string, unknown> = {}): T => queryCard<T>(CoreCard.Cloud, { relayMailbox: { q, ...args } });

/** The core's `RELAY_MAILBOX_URL` — fixed, so it stands before the core is up. */
export const RELAY_MAILBOX_URL = "https://relay.aregoland.eu:8443/mailbox/v1";
type Limits = { url: string; parcelMax: number; keepaliveMax: number; wakeRetakeMs: number; openGapMs: number; retryMs: number[]; retryMax: number; retryBytes: number; keepMs: number };
let limitsNow: Limits | null = null;
async function limits(): Promise<Limits> {
  await whenCards();
  limitsNow ??= ask<Limits>("limits");
  return limitsNow;
}

const enc = new TextEncoder();

export async function relayBoxOf(sealingKey: { x?: string; y?: string }): Promise<string> {
  await whenCards();
  return ask<string>("box", { x: sealingKey.x ?? "", y: sealingKey.y ?? "" });
}

export async function relayParcelIdOf(mailId: string): Promise<string> {
  await whenCards();
  return ask<string>("parcelId", { mailId });
}

/** The mail id of a waiting contact request (6682bj) — the core's `requestId`. */
export async function relayRequestIdOf(opening: JsonWebKey, target: { x?: string; y?: string }, key: string): Promise<string | null> {
  await whenCards();
  return ask<string | null>("requestId", { my: JSON.stringify({ d: opening.d }), target: JSON.stringify({ x: target.x, y: target.y }), key });
}

// ── Sender ────────────────────────────────────────────────────────────────────

/** Parcels laid this run (box|id) — not uploaded twice while the queue retries. */
const laid = new Set<string>();
const laying = new Map<string, Promise<RelayDeposit>>();

export type RelayDepositResult = "stored" | "again" | "full" | "too-large" | "later" | "refused" | "error";
/** `why`: the status or the browser's own error, and whether the device says it is offline. */
export type RelayDeposit = { result: RelayDepositResult; why: string };
/**
 * `receipts`: what the message's receipt clears in the queue; without them it is not kept across a restart.
 * `msgIds` + `secret`: a chat message, and what takes its parcel back when it is deleted (7218, `send-withdraw.ts`).
 * `house`: it is a post of a house chat, taken back when the right to it ends (7197).
 * `stillWaits`: for a send of another queue (a contact request, 6682bj) — asked before it is laid again this run.
 */
type DepositArgs = { peerId: string; peerJwk: JsonWebKey; mailId: string; receipts?: string[]; msgIds?: string[]; house?: HousePost; secret?: string; stillWaits?: () => boolean; item: Omit<NestMailItem, "seq"> };
/** One sealed parcel on its way to the relay. */
type Parcel = Pick<HeldDeposit, "key" | "peerId" | "receipts" | "at" | "sealed" | "msgIds" | "secret"> & { house?: HousePost; stillWaits?: () => boolean };

/**
 * Lays one sealed send for `peerId` on the relay. `item` is the Nest mail's
 * item, signed already for this device. Never throws; the answer is for the
 * probe only — the queue goes on as before whatever it says, and a failed
 * deposit goes again by itself.
 */
export async function depositRelayMail(args: DepositArgs): Promise<RelayDeposit> {
  let parcel: Parcel;
  try {
    const box = await relayBoxOf(getSealingKey(args.peerId, args.peerJwk));
    const key = `${box}|${await relayParcelIdOf(args.mailId)}`;
    if (laid.has(key)) return { result: "again", why: "" };
    const running = laying.get(key);
    if (running) return await running;
    const waiting = failed.get(key)?.parcel; // sealed once already
    const plain = enc.encode(JSON.stringify(args.item));
    const sealed = waiting?.sealed
      ?? new Uint8Array(await (await encryptForRecipient(args.peerId, args.peerJwk, plain.slice().buffer)).arrayBuffer());
    parcel = waiting ?? { key, peerId: args.peerId, receipts: args.receipts ?? [], at: Date.now(), sealed, ...(args.msgIds?.length && args.secret ? { msgIds: args.msgIds, secret: args.secret, ...(args.house ? { house: args.house } : {}) } : {}), ...(args.stillWaits ? { stillWaits: args.stillWaits } : {}) };
    const lim = await limits();
    if (sealed.length > lim.parcelMax) return note(args.peerId, "too-large", `bytes=${sealed.length}`);
  } catch (err) {
    return note(args.peerId, "error", whyOf(err));
  }
  return layParcel(parcel);
}

function note(peerId: string, result: RelayDepositResult, why = ""): RelayDeposit {
  logDiag("delivery", "relay mailbox deposit", `to=${shortId(peerId)} result=${result}${why ? ` ${why}` : ""}`);
  return { result, why };
}

function whyOf(err: unknown): string {
  const offline = typeof navigator !== "undefined" && navigator.onLine === false;
  return `${err instanceof Error ? `${err.name}: ${err.message}` : "?"}${offline ? " offline" : ""}`;
}

function layParcel(p: Parcel): Promise<RelayDeposit> {
  const running = laying.get(p.key);
  if (running) return running;
  const run = (async () => {
    // A store that does not answer must not hold the deposit back.
    await Promise.race([keepOnDevice(p), new Promise((r) => setTimeout(r, KEEP_WAIT_MS))]);
    const r = await layOne(p);
    if (r.result === "error" || r.result === "later") keepForRetry(p);
    else await forgetDeposit(p.key);
    return r;
  })().finally(() => laying.delete(p.key));
  laying.set(p.key, run);
  return run;
}

const KEEP_WAIT_MS = 2_000;
/** Parcels written down this run or found at start. */
const onDevice = new Set<string>();

/** Written before the first request, so that an app that ends in the middle of it loses nothing. */
async function keepOnDevice(p: Parcel): Promise<void> {
  const me = loadIdentity()?.deviceId;
  if (!me || !p.receipts.length || onDevice.has(p.key)) return;
  try {
    const lim = await limits();
    await keepDeposit({ ...p, me }, lim.retryMax, lim.retryBytes);
    onDevice.add(p.key);
  } catch (err) {
    // A full or closed store: the deposit goes out all the same, from memory.
    logDiag("delivery", "relay mailbox deposit not kept", whyOf(err));
  }
}

async function forgetDeposit(key: string): Promise<void> {
  failed.delete(key);
  if (!onDevice.delete(key)) return;
  await dropDeposit(key).catch(() => { /* the next start asks the relay, or finds the message gone */ });
}

/** Whether the parcel's message is still an order of the queue. */
export async function depositStillWaits(p: Pick<Parcel, "peerId" | "receipts">): Promise<boolean> {
  const { loadOrders } = await import("@/app/lib/delivery-queue");
  await whenCards();
  return ask<boolean>("waits", { ids: p.receipts, orders: loadOrders(p.peerId).map((o) => o.receipt) });
}

/** Deposits that failed, waiting for their next try. */
const failed = new Map<string, { parcel: Parcel; tries: number; at: number }>();
let retryTimer: ReturnType<typeof setTimeout> | null = null;

function keepForRetry(parcel: Parcel): void {
  const lim = limitsNow;
  if (!lim) return; // the core never came up: nothing could be sealed either
  const tries = (failed.get(parcel.key)?.tries ?? 0) + 1;
  failed.delete(parcel.key); // back in at the end: the oldest goes first when it gets too much
  failed.set(parcel.key, { parcel, tries, at: Date.now() + lim.retryMs[Math.min(tries, lim.retryMs.length) - 1] });
  let bytes = 0;
  for (const f of failed.values()) bytes += f.parcel.sealed.length;
  for (const [k, f] of failed) {
    if (failed.size <= lim.retryMax && bytes <= lim.retryBytes) break;
    void forgetDeposit(k);
    bytes -= f.parcel.sealed.length;
  }
  armRetry();
}

function armRetry(): void {
  if (retryTimer !== null) clearTimeout(retryTimer);
  retryTimer = null;
  if (!failed.size) return;
  const next = Math.min(...[...failed.values()].map((f) => f.at));
  retryTimer = setTimeout(() => { retryTimer = null; void retryFailed(false); }, Math.max(0, next - Date.now()));
}

/** Lays the due ones again, one after the other; `all` = the network or the app is back, so none waits. */
let retrying = false;
async function retryFailed(all: boolean): Promise<void> {
  if (retrying) return;
  retrying = true;
  try {
    const now = Date.now();
    for (const [key, f] of [...failed]) {
      if (!(all || f.at <= now) || !failed.has(key)) continue;
      if (f.parcel.stillWaits && !f.parcel.stillWaits()) { await forgetDeposit(key); continue; }
      // Without receipts there is nothing to look up (the scenario's own parcels).
      if (f.parcel.receipts.length && !(await depositStillWaits(f.parcel).catch(() => true))) { await forgetDeposit(key); continue; }
      await layParcel(f.parcel);
    }
  } finally {
    retrying = false;
    armRetry();
  }
}

/**
 * What an earlier run could not lay: each parcel whose message still waits is
 * laid now (and tried again as any failed one), the others are deleted.
 * Answers how many were laid or wait for their next try. `waits` is the queue's answer; the
 * scenario `connection.relay-mailbox` gives its own, its sends are in no queue.
 */
export async function layHeldDeposits(waits: (p: HeldDeposit) => Promise<boolean> = depositStillWaits): Promise<number> {
  const me = loadIdentity()?.deviceId;
  if (!me) return 0;
  let kept = 0;
  let gone = 0;
  for (const p of await heldDeposits(me, (await limits()).keepMs)) {
    if (failed.has(p.key) || laying.has(p.key)) continue; // of this run
    onDevice.add(p.key);
    if (await waits(p)) { kept++; await layParcel(p); } else { gone++; await forgetDeposit(p.key); }
  }
  if (kept || gone) logDiag("delivery", "relay mailbox deposits from before", `laid=${kept} gone=${gone}`);
  return kept;
}

/** For the scenario: this run forgets the parcel, as if the app had ended — what lies on the device stays. */
export function forgetDepositInMemory(key: string): void { // test seam (2943l)
  failed.delete(key);
  onDevice.delete(key);
  armRetry();
}

/** One PUT whose answer is read to its end; a refused `keepalive` send goes again without it. */
async function put(url: string, sealed: Uint8Array, keepalive: boolean): Promise<number> {
  const send = async (ka: boolean): Promise<number> => {
    const r = await fetch(url, {
      method: "PUT",
      body: sealed as BodyInit,
      headers: { "Content-Type": "application/octet-stream" },
      cache: "no-store",
      keepalive: ka,
    });
    await r.arrayBuffer().catch(() => null);
    return r.status;
  };
  if (!keepalive) return send(false);
  try { return await send(true); } catch { return send(false); }
}

async function layOne(p: Parcel): Promise<RelayDeposit> {
  try {
    const lim = await limits();
    // 7218: deleted meanwhile — not laid; and noted before it is, so that a deletion during the request finds it.
    if (p.msgIds?.some(isTakenBack)) return note(p.peerId, "refused", "taken back");
    if (p.msgIds && p.secret) (await import("@/app/lib/send-withdraw")).noteCopy({ way: "relay", key: p.key, secret: p.secret, target: p.peerId, msgIds: p.msgIds, ...(p.house ? { house: p.house } : {}) });
    const url = `${lim.url}/box/${p.key.replace("|", "/")}`;
    const head = await fetch(url, { method: "HEAD", cache: "no-store" }).catch(() => null);
    if (head?.status === 200) { laid.add(p.key); return note(p.peerId, "again"); }
    const status = await put(p.secret ? `${url}?w=${await sha256Hex(p.secret)}` : url, p.sealed, p.sealed.length <= lim.keepaliveMax);
    const verdict = ask<RelayDepositResult>("verdict", { status });
    if (verdict === "stored" || verdict === "again") {
      laid.add(p.key);
      return note(p.peerId, verdict, `bytes=${p.sealed.length}`);
    }
    return note(p.peerId, verdict, `status=${status}`);
  } catch (err) {
    return note(p.peerId, "error", whyOf(err));
  }
}

async function sha256Hex(text: string): Promise<string> {
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(text))), (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * 7218: takes a laid parcel back. The relay got the hash of `secret` with the
 * parcel and deletes it for whoever names `secret`. `true` = it is not there
 * any more, or can never be taken back (laid without a hash, by an app from
 * before); `false` = not reached, or a relay from before: asked again.
 */
export async function withdrawRelayParcel(key: string, secret: string): Promise<boolean> {
  await laying.get(key)?.catch(() => null); // a deposit under way first: deleted before it is stored, it would lie there after all
  await forgetDeposit(key);
  const r = await fetch(`${(await limits()).url}/box/${key.replace("|", "/")}?w=${secret}`, { method: "DELETE", cache: "no-store" });
  if (r.status !== 204 && r.status !== 403) return false;
  laid.delete(key);
  return true;
}

// ── Recipient ─────────────────────────────────────────────────────────────────

let relayKey: Promise<{ x: string; y: string }> | null = null;

function relayProofKey(): Promise<{ x: string; y: string }> {
  relayKey ??= (async () => {
    const r = await fetch(`${(await limits()).url}/key`, { cache: "no-store" });
    if (!r.ok) throw new Error(`key ${r.status}`);
    const { key } = (await r.json()) as { key: { x: string; y: string } };
    return { x: key.x, y: key.y };
  })().catch((err) => { relayKey = null; throw err; });
  return relayKey;
}

/** The proof that opens `box` at `at` (ms) — the core's (`relayMailbox` `proof`; the scenario `connection.relay-mailbox` asks it too). */
export async function relayOpenProof(opening: JsonWebKey, box: string, at: number): Promise<string> {
  const relay = await relayProofKey();
  await whenCards();
  const proof = ask<string | null>("proof", { my: JSON.stringify({ kty: "EC", crv: "P-256", x: opening.x, y: opening.y, d: opening.d }), relay: JSON.stringify(relay), box, at });
  if (!proof) throw new Error("proof");
  return proof;
}

let taking: Promise<number> | null = null;

/**
 * Takes this device's relay mailbox: every parcel opened, checked and filed.
 * Answers how many were filed. One round at a time; never throws.
 */
export function takeRelayMail(source: string): Promise<number> {
  taking ??= takeRound(source).finally(() => { taking = null; });
  return taking;
}

/**
 * 6682bj: one more round after the one that may be running — a listener that
 * takes contact requests stands only now, or a request was not to be shown yet.
 */
export function takeRelayMailAgain(source: string): void {
  if (!getNestMailSink()) return; // the round at start is still to come
  void (taking ?? Promise.resolve(0)).then(() => takeRelayMail(source));
}

/** A request whose author is not in my copy of the house yet: looked at again after these waits, then at the next opening. */
const REQUEST_LOOK_MS = [30_000, 120_000, 600_000];
let requestLooks = 0;
let requestTimer: ReturnType<typeof setTimeout> | null = null;

function lookAtRequestsAgain(): void {
  if (requestTimer !== null || requestLooks >= REQUEST_LOOK_MS.length) return;
  requestTimer = setTimeout(() => { requestTimer = null; takeRelayMailAgain("requests"); }, REQUEST_LOOK_MS[requestLooks++]);
}

async function takeRound(source: string): Promise<number> {
  const identity = loadIdentity();
  const sink = getNestMailSink();
  if (!identity?.deviceId || !sink || !crypto?.subtle) return 0;
  let filed = await takeBox(source, identity, sink);
  // A profile in a house has a box of its own: what the house's members send it waits there (7197).
  for (const own of mailedRequestProfiles()) filed += await takeBox(source, own, sink);
  return filed;
}

async function takeBox(source: string, identity: UserIdentity, sink: NestMailSink): Promise<number> {
  const me = identity.deviceId;
  const opening = getOpeningKey(identity);
  const seal = await getOwnSealingKey(identity).catch(() => null);
  if (!opening?.d || !seal?.x || !seal?.y) return 0;
  const box = await relayBoxOf(seal);
  let filed = 0;
  try {
    const at = Date.now();
    const base = (await limits()).url;
    const r = await fetch(`${base}/open`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ box, key: { x: seal.x, y: seal.y }, at, proof: await relayOpenProof(opening, box, at) }),
      cache: "no-store",
    });
    if (!r.ok) { logDiag("sync", "relay mailbox open", `source=${source} status=${r.status}`); return 0; }
    const { token, parcels } = (await r.json()) as { token: string; parcels: Array<{ id: string; size: number }> };
    if (!parcels.length) return 0;
    const auth = { Authorization: `Bearer ${token}` };
    let left = 0;
    for (const p of parcels) {
      const done = async () => { await fetch(`${base}/parcel/${p.id}`, { method: "DELETE", headers: auth, cache: "no-store" }).catch(() => null); };
      const got = await fetch(`${base}/parcel/${p.id}`, { headers: auth, cache: "no-store" }).catch(() => null);
      if (!got?.ok) { left++; continue; }
      let item: NestMailItem | null = null;
      try {
        const plain = await decryptFromSender(opening, me, new Blob([await got.arrayBuffer()]));
        item = { ...(JSON.parse(new TextDecoder().decode(plain)) as NestMailItem), seq: 0 };
      } catch { item = null; }
      // Not for this device, or not the sender's: it never will be — off the relay.
      if (!item || !(await nestMailItemHolds(item, me)) || (await relayParcelIdOf(item.id)) !== p.id) {
        logDiag("sync", "relay mailbox dropped", "signature");
        await done();
        continue;
      }
      const inner = await nestMailInnerPacket(item.inner);
      if (!inner) { await done(); continue; }
      let ok = false;
      if (inner.tag === MAILED_REQUEST_TAG || inner.tag === MAILED_ANSWER_TAG) {
        const from = item.from;
        ok = (await import("@/app/lib/contact-request-mail").then((m) => m.takeMailedRequest(me, from, inner.payload, inner.tag === MAILED_ANSWER_TAG)).catch(() => "wait")) === "done";
        if (!ok) lookAtRequestsAgain();
      } else try { ok = await sink(deriveRoomId(me, item.from), inner.tag, inner.payload); } catch { ok = false; }
      if (ok) { filed++; await done(); } else left++;
    }
    logDiag("sync", "relay mailbox taken", `source=${source} filed=${filed} left=${left}`);
  } catch (err) {
    logDiag("sync", "relay mailbox failed", `source=${source} ${err instanceof Error ? err.name : "?"}`);
  }
  return filed;
}

/** A wake-up for something a contact sent: take now, and once more a little later. */
export function takeRelayMailOnWake(): void {
  void takeRelayMail("wake");
  void limits().then((l) => setTimeout(() => { void takeRelayMail("wake-retake"); }, l.wakeRetakeMs)).catch(() => { /* next open */ });
}

let lastOpenTake = 0;
let started = false;

/** On open: take at start (once the P2P manager's sink stands) and each time the app comes to the front. */
export function initRelayMailbox(): void {
  if (started || typeof window === "undefined") return;
  started = true;
  void limits().catch(() => { /* the core comes later */ });
  // What an earlier run could not lay — once the manager's sink stands, as below: the queue is open then.
  const layOld = (tries: number) => {
    if (!getNestMailSink() || !loadIdentity()?.deviceId) { setTimeout(() => layOld(tries), 5_000); return; }
    layHeldDeposits().catch((err: unknown) => {
      logDiag("delivery", "relay mailbox deposits from before not read", whyOf(err));
      if (tries < 3) setTimeout(() => layOld(tries + 1), 30_000);
    });
  };
  layOld(1);
  const onOpen = (source: string) => {
    const now = Date.now();
    if (now - lastOpenTake < (limitsNow?.openGapMs ?? 0)) return;
    if (!getNestMailSink()) { setTimeout(() => onOpen(source), 5_000); return; }
    lastOpenTake = now;
    requestLooks = 0;
    void takeRelayMail(source);
  };
  onOpen("open");
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "visible") return;
    onOpen("front");
    void retryFailed(true);
  });
  window.addEventListener("online", () => { void retryFailed(true); });
}
