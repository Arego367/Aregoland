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
 *  - No answer, or `later` (the service is busy): kept in memory and laid
 *    again after the core's `retryMs`, at once when the device is online again
 *    or the app comes to the front ({@link keepForRetry}). It ends with the
 *    page; the queue still holds the send then, for the live line.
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
 * THE FORMATS (must match the service) are the core's, card 10 part
 * `relayMailbox` (`core/src/cards/cloud/relay_mailbox.rs`), so the native
 * app speaks to the relay alike: the box address, the parcel id, the open
 * proof, what a deposit's answer means, the address and the limits.
 *
 * Nothing new is stored on the device: what was laid this run is remembered
 * in memory only (a later run asks the relay with HEAD before it uploads).
 */

import { loadIdentity } from "@/app/auth/identity";
import { deriveRoomId } from "@/app/auth/share";
import { encryptForRecipient, decryptFromSender } from "@/app/lib/cross-owner-crypto";
import { getSealingKey } from "@/app/lib/learned-identity-keys";
import { getOpeningKey, getOwnSealingKey } from "@/app/lib/device-seal-key";
import { getNestMailSink } from "@/app/lib/nest/nest-mail-sink";
import { nestMailItemHolds, nestMailInnerPacket, type NestMailItem } from "@/app/lib/nest/nest-mail-take";
import { logDiag, shortId } from "@/app/lib/diagnostics";
import { queryCard, whenCards, CoreCard } from "@/app/lib/core/app-core";

/** The core's answers (card 10 part `relayMailbox`). */
const ask = <T>(q: string, args: Record<string, unknown> = {}): T => queryCard<T>(CoreCard.Cloud, { relayMailbox: { q, ...args } });

/** The core's `RELAY_MAILBOX_URL` — fixed, so it stands before the core is up. */
export const RELAY_MAILBOX_URL = "https://relay.aregoland.eu:8443/mailbox/v1";
type Limits = { url: string; parcelMax: number; keepaliveMax: number; wakeRetakeMs: number; openGapMs: number; retryMs: number[]; retryMax: number; retryBytes: number };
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

// ── Sender ────────────────────────────────────────────────────────────────────

/** Parcels laid this run (box|id) — not uploaded twice while the queue retries. */
const laid = new Set<string>();
const laying = new Map<string, Promise<RelayDeposit>>();

export type RelayDepositResult = "stored" | "again" | "full" | "too-large" | "later" | "refused" | "error";
/** `why`: the status or the browser's own error, and whether the device says it is offline. */
export type RelayDeposit = { result: RelayDepositResult; why: string };
type DepositArgs = { peerId: string; peerJwk: JsonWebKey; mailId: string; item: Omit<NestMailItem, "seq"> };

/**
 * Lays one sealed send for `peerId` on the relay. `item` is the Nest mail's
 * item, signed already for this device. Never throws; the answer is for the
 * probe only — the queue goes on as before whatever it says, and a failed
 * deposit goes again by itself.
 */
export function depositRelayMail(args: DepositArgs): Promise<RelayDeposit> {
  const key = `${args.peerId}|${args.mailId}`;
  const running = laying.get(key);
  if (running) return running;
  const p = layOne(args).then((r) => {
    if (r.result === "error" || r.result === "later") keepForRetry(key, args);
    else failed.delete(key);
    return r;
  }).finally(() => laying.delete(key));
  laying.set(key, p);
  return p;
}

/** Deposits that failed, waiting for their next try (memory only). */
const failed = new Map<string, { args: DepositArgs; tries: number; at: number; bytes: number }>();
let retryTimer: ReturnType<typeof setTimeout> | null = null;

function keepForRetry(key: string, args: DepositArgs): void {
  const lim = limitsNow;
  if (!lim?.retryMs?.length) return; // the core never came up: nothing could be sealed either
  const tries = (failed.get(key)?.tries ?? 0) + 1;
  failed.delete(key); // back in at the end: the oldest goes first when it gets too much
  failed.set(key, { args, tries, at: Date.now() + lim.retryMs[Math.min(tries, lim.retryMs.length) - 1], bytes: args.item.inner.length });
  let bytes = 0;
  for (const f of failed.values()) bytes += f.bytes;
  for (const [k, f] of failed) {
    if (failed.size <= lim.retryMax && bytes <= lim.retryBytes) break;
    failed.delete(k);
    bytes -= f.bytes;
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
      if ((all || f.at <= now) && failed.has(key)) await depositRelayMail(f.args);
    }
  } finally {
    retrying = false;
    armRetry();
  }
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

async function layOne(args: DepositArgs): Promise<RelayDeposit> {
  const note = (result: RelayDepositResult, why = ""): RelayDeposit => {
    logDiag("delivery", "relay mailbox deposit", `to=${shortId(args.peerId)} result=${result}${why ? ` ${why}` : ""}`);
    return { result, why };
  };
  try {
    const seal = getSealingKey(args.peerId, args.peerJwk);
    const box = await relayBoxOf(seal);
    const id = await relayParcelIdOf(args.mailId);
    const lim = await limits();
    const url = `${lim.url}/box/${box}/${id}`;
    if (laid.has(`${box}|${id}`)) return { result: "again", why: "" };
    const head = await fetch(url, { method: "HEAD", cache: "no-store" }).catch(() => null);
    if (head?.status === 200) { laid.add(`${box}|${id}`); return note("again"); }
    const plain = enc.encode(JSON.stringify(args.item));
    const sealed = new Uint8Array(await (await encryptForRecipient(args.peerId, args.peerJwk, plain.slice().buffer)).arrayBuffer());
    if (sealed.length > lim.parcelMax) return note("too-large", `bytes=${sealed.length}`);
    const status = await put(url, sealed, sealed.length <= lim.keepaliveMax);
    const verdict = ask<RelayDepositResult>("verdict", { status });
    if (verdict === "stored" || verdict === "again") {
      laid.add(`${box}|${id}`);
      return note(verdict, `bytes=${sealed.length}`);
    }
    return note(verdict, `status=${status}`);
  } catch (err) {
    const offline = typeof navigator !== "undefined" && navigator.onLine === false;
    return note("error", `${err instanceof Error ? `${err.name}: ${err.message}` : "?"}${offline ? " offline" : ""}`);
  }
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

async function takeRound(source: string): Promise<number> {
  const identity = loadIdentity();
  const sink = getNestMailSink();
  if (!identity?.deviceId || !sink || !crypto?.subtle) return 0;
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
      try { ok = await sink(deriveRoomId(me, item.from), inner.tag, inner.payload); } catch { ok = false; }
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
  const onOpen = (source: string) => {
    const now = Date.now();
    if (now - lastOpenTake < (limitsNow?.openGapMs ?? 0)) return;
    if (!getNestMailSink()) { setTimeout(() => onOpen(source), 5_000); return; }
    lastOpenTake = now;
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
