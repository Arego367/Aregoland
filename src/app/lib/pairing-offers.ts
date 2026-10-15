/**
 * 1859 — A pairing connects only when this device can show WHY.
 *
 * THE FINDING (1298 step C). `sym_pairing` makes the receiver store the sender
 * as a MUTUAL contact at once — the pair room included, and with it the reason
 * "existing contact" for presence (1377j/k). The receiver never checked that
 * anything had preceded it: anybody who knew a device id could POST
 * `/sym-pairing/<id>` under his own, correctly signed id — or relay the frame
 * without any sign-in — and was in the victim's contact list.
 *
 * A pairing is legitimate in exactly two situations, and this file holds the
 * evidence for both:
 *
 *  1. **The sender redeemed my code.** When this device registers a short code
 *     (QR or typed), it draws a secret and seals it into the code's name blob
 *     (`registerShortCode`) — the blob only opens with the six characters,
 *     and the server hands it out once. Whoever redeems it keeps the secret
 *     for that issuer (`rememberRedeemedPairingKey`) and proves it in his
 *     pairing: an HMAC over both ids, inside the part sealed for me
 *     (`pairing_proof`). The server neither learns nor stores who redeemed
 *     whose code (S2) — the proof runs end to end.
 *  2. **The sender answers my request.** A contact request this device sent
 *     is noted here (`noteAskedContact`). Accepting it, the other side sends a
 *     pairing back — and the frame is attested by the server
 *     (`server-frame-proof.ts`), which checked the sender's signature. "I asked
 *     exactly this id, and the server vouches that this id answers" is the
 *     proof; no secret needs to travel for it.
 *
 * Everything else is no connection. What becomes of it instead is decided in
 * the inbox branch (a request, if the server let a request through).
 *
 * WHY IT STAYS ON THIS DEVICE. The pairing is addressed to the device that
 * showed the code or sent the request. A sibling device that receives it by
 * the multi-device fallback has no evidence and shows a request — visible,
 * resolvable, never a silent connection.
 */

import { furtherIdentityOfDevice } from '@/app/lib/identities/keys';
import { readLocal, writeLocal, localKey } from "@/app/lib/local-store";
import { CONTACT_OUTBOX_MAX_AGE_MS } from "@/app/lib/contact-outbox";

const KEY = localKey("aregoland_pairing_offers", {
  stays: "secret",
  why: "Die Geheimnisse der eigenen Kurzcodes und der eingelösten fremden sind der Nachweis einer Kopplung und gehören dem Gerät, an das sie adressiert ist.",
});

/**
 * How long evidence is kept. A redeemer's pairing is retried by his outbox
 * for as long as that outbox tries ({@link CONTACT_OUTBOX_MAX_AGE_MS}),
 * counted from the redemption; the code itself lived five minutes before it.
 * One day on top covers clocks that disagree between the two devices.
 */
export const PAIRING_EVIDENCE_MS = CONTACT_OUTBOX_MAX_AGE_MS + 24 * 60 * 60 * 1000;

/** Upper bounds — a screen that keeps showing a fresh code mints one every few minutes. */
const MAX_ISSUED = 500;
const MAX_REDEEMED = 200;
const MAX_ASKED = 200;

const SECRET_RE = /^[0-9a-f]{64}$/;
const PROOF_DOMAIN = "aregoland-pairing-proof:v1|";

interface IssuedOffer {
  /** The secret sealed into one of my codes. */
  k: string;
  at: number;
  /** Who proved it first. From then on it proves nobody else. */
  peer?: string;
}

interface RedeemedKey {
  issuer: string;
  k: string;
  at: number;
}

interface AskedContact {
  target: string;
  at: number;
  /**
   * 3301 (H4d): the own device id that asked — a profile asks as its own id,
   * and only its pairing answer counts as asked for it. Absent on entries made
   * before (the page asked).
   */
  by?: string;
}

interface OfferStore {
  issued: IssuedOffer[];
  redeemed: RedeemedKey[];
  asked: AskedContact[];
}

function load(now: number): OfferStore {
  let raw: unknown = null;
  try { raw = JSON.parse(readLocal(KEY) ?? "null"); } catch { raw = null; }
  const r = (raw && typeof raw === "object" ? raw : {}) as Partial<OfferStore>;
  const fresh = (at: unknown) => typeof at === "number" && now - at < PAIRING_EVIDENCE_MS;
  return {
    issued: (Array.isArray(r.issued) ? r.issued : []).filter(
      (o): o is IssuedOffer => !!o && typeof o.k === "string" && SECRET_RE.test(o.k) && fresh(o.at),
    ),
    redeemed: (Array.isArray(r.redeemed) ? r.redeemed : []).filter(
      (o): o is RedeemedKey => !!o && typeof o.issuer === "string" && !!o.issuer
        && typeof o.k === "string" && SECRET_RE.test(o.k) && fresh(o.at),
    ),
    asked: (Array.isArray(r.asked) ? r.asked : []).filter(
      (o): o is AskedContact => !!o && typeof o.target === "string" && !!o.target && fresh(o.at),
    ),
  };
}

function save(store: OfferStore): void {
  writeLocal(KEY, JSON.stringify({
    issued: store.issued.slice(-MAX_ISSUED),
    redeemed: store.redeemed.slice(-MAX_REDEEMED),
    asked: store.asked.slice(-MAX_ASKED),
  }));
}

function randomSecret(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

/** A new secret for one of my codes — stored before the code goes out. */
export function mintIssuedPairingKey(now = Date.now()): string {
  const store = load(now);
  const k = randomSecret();
  store.issued.push({ k, at: now });
  save(store);
  return k;
}

/** I redeemed a code of `issuer` and found this secret in it. */
export function rememberRedeemedPairingKey(issuer: string, k: unknown, now = Date.now()): void {
  if (!issuer || typeof k !== "string" || !SECRET_RE.test(k)) return;
  const store = load(now);
  store.redeemed = store.redeemed.filter((o) => o.issuer !== issuer);
  store.redeemed.push({ issuer, k, at: now });
  save(store);
}

/** The secret of the newest code of `issuer` I redeemed, or null. */
export function redeemedPairingKeyFor(issuer: string, now = Date.now()): string | null {
  if (!issuer) return null;
  return load(now).redeemed.find((o) => o.issuer === issuer)?.k ?? null;
}

/** I sent a contact request to `target`. */
export function noteAskedContact(target: string, now = Date.now(), by?: string): void {
  if (!target) return;
  const store = load(now);
  store.asked = store.asked.filter((o) => !(o.target === target && (o.by ?? "") === (by ?? "")));
  store.asked.push({ target, at: now, ...(by ? { by } : {}) });
  save(store);
}

async function hmacHex(k: string, text: string): Promise<string> {
  const bytes = new Uint8Array(32);
  for (let i = 0; i < 32; i++) bytes[i] = parseInt(k.slice(i * 2, i * 2 + 2), 16);
  const key = await crypto.subtle.importKey(
    "raw", bytes as BufferSource, { name: "HMAC", hash: "SHA-256" }, false, ["sign"],
  );
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(text) as BufferSource));
  return Array.from(mac, (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * The proof a redeemer puts into his pairing: bound to both ids, so it proves
 * nothing for another sender and nothing towards another target.
 */
export function pairingProof(k: string, senderId: string, targetId: string): Promise<string> {
  return hmacHex(k, `${PROOF_DOMAIN}${senderId}|${targetId}`);
}

export type PairingEvidence =
  /** The sender proved the secret of one of my codes. */
  | "code"
  /** I asked exactly this sender. Only valid for a frame the server attested. */
  | "asked"
  /** Nothing — no connection comes of this. */
  | "none";

/**
 * Why may `senderId` become my mutual contact? Never throws; any doubt is
 * `none` (S10).
 */
/**
 * 3301 (H5): the pairing notes of a profile's put-away stand — its asked
 * contacts noted for the profile's id (`by`), its issued and redeemed codes
 * kept as they are (a code's proof names the id it was made for).
 */
export function adoptAskedNotes(raw: unknown, byDeviceId: string): boolean {
  if (!byDeviceId) return false;
  const now = Date.now();
  const mine = load(now);
  const r = (raw && typeof raw === "object" ? raw : {}) as Partial<OfferStore>;
  const fresh = (at: unknown) => typeof at === "number" && now - at < PAIRING_EVIDENCE_MS;
  for (const o of Array.isArray(r.asked) ? r.asked : []) {
    if (o && typeof o.target === "string" && fresh(o.at) && !mine.asked.some((a) => a.target === o.target && a.by === byDeviceId)) {
      mine.asked.push({ target: o.target, at: o.at, by: byDeviceId });
    }
  }
  for (const o of Array.isArray(r.issued) ? r.issued : []) {
    if (o && typeof o.k === "string" && SECRET_RE.test(o.k) && fresh(o.at) && !mine.issued.some((x) => x.k === o.k)) mine.issued.push(o);
  }
  for (const o of Array.isArray(r.redeemed) ? r.redeemed : []) {
    if (o && typeof o.k === "string" && SECRET_RE.test(o.k) && fresh(o.at) && !mine.redeemed.some((x) => x.k === o.k)) mine.redeemed.push(o);
  }
  save(mine);
  return true;
}

/** 3301 (H4d): is `id` a further own identity of this device (not the page)? */
function isFurtherOwnId(id: string): boolean {
  return !!furtherIdentityOfDevice(id);
}

export async function judgePairing(
  senderId: string,
  myId: string,
  proof: unknown,
  now = Date.now(),
): Promise<PairingEvidence> {
  if (!senderId || !myId) return "none";
  const store = load(now);
  if (typeof proof === "string" && /^[0-9a-f]{64}$/.test(proof)) {
    for (const offer of store.issued) {
      if (offer.peer && offer.peer !== senderId) continue;
      let expected = "";
      try { expected = await pairingProof(offer.k, senderId, myId); } catch { continue; }
      if (expected !== proof) continue;
      if (!offer.peer) {
        offer.peer = senderId;
        save(store);
      }
      return "code";
    }
  }
  // 3301 (H4d): asked BY the id the answer is for (an entry without `by` is the page's).
  return store.asked.some((o) => o.target === senderId && (o.by === undefined ? !isFurtherOwnId(myId) : o.by === myId))
    ? "asked" : "none";
}
