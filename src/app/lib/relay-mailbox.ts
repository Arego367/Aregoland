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
 * THE FORMATS (must match the service):
 *   box   = sha256hex("aregoland/relay-mailbox/v1|" + x + "|" + y)  — the device's sealing key
 *   id    = sha256hex("aregoland/relay-mailbox/v1/parcel|" + mailId)
 *   K     = HKDF-SHA256(ECDH(opening key, relay key), salt 32×0, info "aregoland/relay-mailbox/v1/proof")
 *   proof = hex HMAC-SHA256(K, "aregoland/relay-mailbox/v1/open|" + box + "|" + at)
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

export const RELAY_MAILBOX_URL = "https://relay.aregoland.eu:8443/mailbox/v1";
/** The service's `PARCEL_MAX`: an 8 MiB file in base64 inside the send, sealed. */
export const RELAY_PARCEL_MAX = 12 * 1024 * 1024;
/** A body this small goes with `keepalive` — it is still sent when the page ends right after. */
const KEEPALIVE_MAX = 60 * 1024;
/** After a wake-up, ask once more a little later: the sender's deposit can trail its wake-up. */
export const RELAY_WAKE_RETAKE_MS = 10_000;
/** On open / coming to the front, at most this often. */
const OPEN_TAKE_GAP_MS = 30_000;

const enc = new TextEncoder();
const hex = (b: ArrayBuffer | Uint8Array): string => Array.from(new Uint8Array(b), (x) => x.toString(16).padStart(2, "0")).join("");
const sha256hex = async (text: string): Promise<string> => hex(await crypto.subtle.digest("SHA-256", enc.encode(text)));

export function relayBoxOf(sealingKey: { x?: string; y?: string }): Promise<string> {
  return sha256hex(`aregoland/relay-mailbox/v1|${sealingKey.x ?? ""}|${sealingKey.y ?? ""}`);
}

export function relayParcelIdOf(mailId: string): Promise<string> {
  return sha256hex(`aregoland/relay-mailbox/v1/parcel|${mailId}`);
}

// ── Sender ────────────────────────────────────────────────────────────────────

/** Parcels laid this run (box|id) — not uploaded twice while the queue retries. */
const laid = new Set<string>();
const laying = new Map<string, Promise<RelayDepositResult>>();

export type RelayDepositResult = "stored" | "again" | "full" | "too-large" | "refused" | "error";

/**
 * Lays one sealed send for `peerId` on the relay. `item` is the Nest mail's
 * item, signed already for this device. Never throws; the answer is for the
 * probe only — the queue goes on as before whatever it says.
 */
export function depositRelayMail(args: {
  peerId: string;
  peerJwk: JsonWebKey;
  mailId: string;
  item: Omit<NestMailItem, "seq">;
}): Promise<RelayDepositResult> {
  const key = `${args.peerId}|${args.mailId}`;
  const running = laying.get(key);
  if (running) return running;
  const p = layOne(args).finally(() => laying.delete(key));
  laying.set(key, p);
  return p;
}

async function layOne(args: { peerId: string; peerJwk: JsonWebKey; mailId: string; item: Omit<NestMailItem, "seq"> }): Promise<RelayDepositResult> {
  const note = (r: RelayDepositResult, extra = ""): RelayDepositResult => {
    logDiag("delivery", "relay mailbox deposit", `to=${shortId(args.peerId)} result=${r}${extra}`);
    return r;
  };
  try {
    const seal = getSealingKey(args.peerId, args.peerJwk);
    const box = await relayBoxOf(seal);
    const id = await relayParcelIdOf(args.mailId);
    const url = `${RELAY_MAILBOX_URL}/box/${box}/${id}`;
    if (laid.has(`${box}|${id}`)) return "again";
    const head = await fetch(url, { method: "HEAD", cache: "no-store" }).catch(() => null);
    if (head?.status === 200) { laid.add(`${box}|${id}`); return note("again"); }
    const plain = enc.encode(JSON.stringify(args.item));
    const sealed = new Uint8Array(await (await encryptForRecipient(args.peerId, args.peerJwk, plain.slice().buffer)).arrayBuffer());
    if (sealed.length > RELAY_PARCEL_MAX) return note("too-large", ` bytes=${sealed.length}`);
    const r = await fetch(url, {
      method: "PUT",
      body: sealed as BodyInit,
      headers: { "Content-Type": "application/octet-stream" },
      cache: "no-store",
      keepalive: sealed.length <= KEEPALIVE_MAX,
    });
    if (r.status === 201 || r.status === 200) {
      laid.add(`${box}|${id}`);
      return note(r.status === 201 ? "stored" : "again", ` bytes=${sealed.length}`);
    }
    if (r.status === 507) return note("full");
    if (r.status === 413) return note("too-large");
    return note("refused", ` status=${r.status}`);
  } catch (err) {
    return note("error", ` ${err instanceof Error ? err.name : "?"}`);
  }
}

// ── Recipient ─────────────────────────────────────────────────────────────────

let relayKey: Promise<CryptoKey> | null = null;

function relayProofKey(): Promise<CryptoKey> {
  relayKey ??= (async () => {
    const r = await fetch(`${RELAY_MAILBOX_URL}/key`, { cache: "no-store" });
    if (!r.ok) throw new Error(`key ${r.status}`);
    const { key } = (await r.json()) as { key: { x: string; y: string } };
    return crypto.subtle.importKey("jwk", { kty: "EC", crv: "P-256", x: key.x, y: key.y }, { name: "ECDH", namedCurve: "P-256" }, false, []);
  })().catch((err) => { relayKey = null; throw err; });
  return relayKey;
}

/** The proof that opens `box` at `at` (ms) — the HMAC of the ECDH secret with the relay's key (the scenario `connection.relay-mailbox` asks it too). */
export async function relayOpenProof(opening: JsonWebKey, box: string, at: number): Promise<string> {
  const mine = await crypto.subtle.importKey("jwk", { kty: "EC", crv: "P-256", x: opening.x, y: opening.y, d: opening.d }, { name: "ECDH", namedCurve: "P-256" }, false, ["deriveBits"]);
  const shared = await crypto.subtle.deriveBits({ name: "ECDH", public: await relayProofKey() }, mine, 256);
  const ikm = await crypto.subtle.importKey("raw", shared, "HKDF", false, ["deriveBits"]);
  const k = await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt: new Uint8Array(32), info: enc.encode("aregoland/relay-mailbox/v1/proof") }, ikm, 256);
  const mac = await crypto.subtle.importKey("raw", k, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(await crypto.subtle.sign("HMAC", mac, enc.encode(`aregoland/relay-mailbox/v1/open|${box}|${at}`)));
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
    const r = await fetch(`${RELAY_MAILBOX_URL}/open`, {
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
      const done = async () => { await fetch(`${RELAY_MAILBOX_URL}/parcel/${p.id}`, { method: "DELETE", headers: auth, cache: "no-store" }).catch(() => null); };
      const got = await fetch(`${RELAY_MAILBOX_URL}/parcel/${p.id}`, { headers: auth, cache: "no-store" }).catch(() => null);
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
  setTimeout(() => { void takeRelayMail("wake-retake"); }, RELAY_WAKE_RETAKE_MS);
}

let lastOpenTake = 0;
let started = false;

/** On open: take at start (once the P2P manager's sink stands) and each time the app comes to the front. */
export function initRelayMailbox(): void {
  if (started || typeof window === "undefined") return;
  started = true;
  const onOpen = (source: string) => {
    const now = Date.now();
    if (now - lastOpenTake < OPEN_TAKE_GAP_MS) return;
    if (!getNestMailSink()) { setTimeout(() => onOpen(source), 5_000); return; }
    lastOpenTake = now;
    void takeRelayMail(source);
  };
  onOpen("open");
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") onOpen("front"); });
}
