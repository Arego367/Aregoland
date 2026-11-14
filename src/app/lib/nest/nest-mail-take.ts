/**
 * Taking from my Nest what contacts handed in while my devices were away —
 * the hand-over of the Nest mailbox (cover 4220, Stage 1 part 5; the Nest
 * side is `daemon/nest/nest-mail.js` + `GET /nest/mail`, the sender side
 * `nest-mail-send.ts`).
 *
 * WHEN. First in every round of the Nest sync bridge — start, foreground,
 * online and its heal tick — before it pushes and pulls the pots: what came
 * while I was away is in before the device goes on (`nest-sync-bridge.ts`).
 *
 * THE NEST IS A CARRIER, NOT A WITNESS. Each item carries the contact's own
 * signature over `aregoland/nest-mail/v1|<nest>|<from>|<id>|sha256hex(inner)`,
 * by the key whose fingerprint `from` is. This device checks it itself; an
 * item that does not hold is taken off the Nest and dropped. What holds runs
 * through the P2P manager exactly like a frame of the pair line to `from`
 * (`P2PManager.ingestFromNest`): the same blocked/unknown checks, the same
 * handlers, the same de-duplication by message id.
 *
 * TAKEN MEANS FILED. An item leaves the Nest only when its handler filed it
 * (the answer a receipt would rest on). One that is not filed yet stays for
 * the next round. My other devices get it from this one — the sender's
 * receipt said so (`spreads`, `nest-mail-send.ts`).
 *
 * MY NEST CARD comes from here too: the answer names the Nest (id + public
 * key) over the signed account line, and this device signs the card that
 * goes out with its `device_roster` (`nest-card.ts`).
 */

import { loadIdentity } from "@/app/auth/identity";
import { deriveDeviceIdFromJwk } from "@/app/auth/device-id";
import { deriveRoomId } from "@/app/auth/share";
import { nestFetch } from "@/app/lib/nest/nest-auth";
import { sealPiece, openPiece, type NestByteMaterial } from "@/app/lib/nest/nest-byte-crypto";
import { nestMailSignedData } from "@/app/lib/nest/nest-mail-send";
import { getOwnNestCard, sameDeviceId, signOwnNestCard, signOwnNestLine } from "@/app/lib/nest/nest-card";
import { getNestMailSink, getNestBodySink } from "@/app/lib/nest/nest-mail-sink";
import { putNestWindow, getNestWindows, heldNestWindows, dropNestWindows } from "@/app/lib/nest/nest-partial-store";
import { sha256HexOfBlob } from "@/app/lib/sha256-stream";
import { logDiag } from "@/app/lib/diagnostics";

/** Pages per round — a backlog larger than this is taken over the next rounds. */
export const NEST_MAIL_PAGES_PER_ROUND = 10;

export interface NestMailItem {
  seq: number;
  id: string;
  from: string;
  jwk: JsonWebKey;
  inner: string;
  sig: string;
  to?: string;
  kind?: string;
  at?: string;
  /** 4353e: a mail that came over the contact line with a body (4353d). */
  body?: { size: number; sha: string };
}

/** 4353e: the pseudo tag of a mail with a body (`NEST_BODY_TAG` in nest-mail-send.ts / nest-mail.js). */
const BODY_TAG = "nest:body";
/** 4353e: a body comes in ranges of this size; each lies on disk (IndexedDB) as one window. */
export const NEST_BODY_WINDOW = 4 * 1024 * 1024;
/** 4353e: at most this much body per round — a larger one goes on in the next round where it stood. */
export const NEST_BODY_BYTES_PER_ROUND = 256 * 1024 * 1024;

interface MailAnswer {
  ok?: boolean;
  /** 4353b: `line` = the Nest's contact-line key (only in this sealed answer). */
  nest?: { id?: string; jwk?: JsonWebKey; line?: string } | null;
  items?: NestMailItem[];
  more?: boolean;
}

const enc = new TextEncoder();

function b64ToBytes(text: string): Uint8Array<ArrayBuffer> {
  const bin = atob(text);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function sha256hex(text: string): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(text)));
  return Array.from(d, (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Does the contact's own signature hold for this item, for this Nest? The
 * key must be the one `from` is the fingerprint of.
 */
export async function nestMailItemHolds(item: NestMailItem, nestId: string): Promise<boolean> {
  try {
    if (!item || typeof item.id !== "string" || typeof item.from !== "string" || typeof item.inner !== "string" || typeof item.sig !== "string") return false;
    const jwk = item.jwk;
    if (!jwk || jwk.kty !== "EC" || jwk.crv !== "P-256" || typeof jwk.x !== "string" || typeof jwk.y !== "string") return false;
    const derived = await deriveDeviceIdFromJwk({ kty: "EC", crv: "P-256", x: jwk.x, y: jwk.y });
    if (!sameDeviceId(derived, item.from)) return false;
    const key = await crypto.subtle.importKey("jwk", { kty: "EC", crv: "P-256", x: jwk.x, y: jwk.y }, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
    const data = nestMailSignedData(nestId, item.from, item.id, await sha256hex(item.inner));
    return await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, b64ToBytes(item.sig), enc.encode(data));
  } catch {
    return false;
  }
}

/**
 * Signs my Nest card from the Nest's answer when there is none for a Nest I
 * still have — and (4353b) puts the Nest's contact-line key on it when the
 * card is of THIS Nest and does not carry that key yet.
 */
async function keepOwnCard(nest: MailAnswer["nest"], knownNestIds: string[]): Promise<void> {
  const id = typeof nest?.id === "string" ? nest.id : "";
  const jwk = nest?.jwk;
  if (!id || !jwk?.x || !jwk?.y) return;
  try {
    if (!sameDeviceId(await deriveDeviceIdFromJwk({ kty: "EC", crv: "P-256", x: jwk.x, y: jwk.y }), id)) return;
  } catch {
    return;
  }
  const card = getOwnNestCard();
  if (!(card?.nestId && knownNestIds.some((k) => sameDeviceId(k, card.nestId)))) await signOwnNestCard({ nestId: id, jwk });
  if (typeof nest?.line === "string" && nest.line) await signOwnNestLine(id, nest.line);
}

/** No Nest any more → the card says so (the removal is signed like the card). */
export async function dropOwnCardIfNoNest(knownNestIds: string[]): Promise<void> {
  const card = getOwnNestCard();
  if (!card?.nestId) return;
  if (knownNestIds.some((k) => sameDeviceId(k, card.nestId))) return;
  await signOwnNestCard(null);
}

/**
 * 4564c: a Nest from before its mailbox (4220ba, 03.11) answers `GET /nest/mail`
 * with 404 — report #210 showed four of them every minute, for days, at the
 * heal tick. Once it said so, that address is asked again only after this long
 * (the owner may update the Nest meanwhile; an app start asks at once).
 */
export const NO_MAILBOX_RECHECK_MS = 60 * 60_000;
const noMailboxAt = new Map<string, number>();

/**
 * One round against one Nest. `known` = the device ids of all Nests this
 * device has (for the card). Answers how many items were taken.
 */
/**
 * 4353e: the body of one mail, window by window, into the partial store
 * (`aregoland-nest-partials`, under the body's hash — what came in an earlier
 * round is not asked again). `null` = not whole yet (or the Nest has it no
 * more); the Blob = all windows in order, its hash checked against the one
 * the contact signed. `budget` = bytes this round may still fetch.
 */
export async function fetchNestMailBody(
  base: string, material: NestByteMaterial, id: string, body: { size: number; sha: string }, budget: { left: number },
): Promise<Blob | null> {
  if (!Number.isSafeInteger(body.size) || body.size <= 0 || !/^[0-9a-f]{64}$/.test(body.sha)) return null;
  const windows = Math.ceil(body.size / NEST_BODY_WINDOW);
  // 4889: the windows lie sealed — only their numbers are read here, opened once the body is whole.
  const have = await heldNestWindows(body.sha);
  for (let w = 0; w < windows; w++) {
    if (have.has(w)) continue;
    if (budget.left <= 0) return null;
    const from = w * NEST_BODY_WINDOW;
    const len = Math.min(NEST_BODY_WINDOW, body.size - from);
    const res = await nestFetch(`${base}/nest/mail/body?id=${encodeURIComponent(id)}&from=${from}&len=${len}`, {}, material.authToken);
    if (!res.ok) return null;
    const plain = await openPiece(material.key, new Uint8Array(await res.arrayBuffer()));
    if (plain === null || plain.length !== len) return null;
    const blob = new Blob([plain.slice().buffer]);
    await putNestWindow(body.sha, w, blob);
    have.add(w);
    budget.left -= len;
  }
  const held = await getNestWindows(body.sha);
  if (held.size < windows) return null;
  const whole = new Blob(Array.from({ length: windows }, (_, w) => held.get(w) as Blob));
  if (whole.size !== body.size || (await sha256HexOfBlob(whole)) !== body.sha) {
    await dropNestWindows(body.sha);
    return null;
  }
  return whole;
}

/** 4353e: the body form of a `nest:body` inner, held against what the item names. */
function bodyFormOf(payload: string, item: NestMailItem): Parameters<NonNullable<ReturnType<typeof getNestBodySink>>>[1] & { body: { size: number; sha: string } } | null {
  try {
    const f = JSON.parse(payload);
    if (!f?.first || !f?.chunks || !f?.body || !item.body) return null;
    if (f.body.size !== item.body.size || f.body.sha !== item.body.sha) return null;
    return f;
  } catch {
    return null;
  }
}

export async function takeNestMail(
  ep: { url: string; deviceId?: string },
  material: NestByteMaterial,
  known: string[],
): Promise<{ taken: number; left: number }> {
  const sink = getNestMailSink();
  const me = loadIdentity()?.deviceId;
  if (!sink || !me) return { taken: 0, left: 0 };
  const base = ep.url.replace(/\/+$/, "");
  const asked = noMailboxAt.get(base);
  if (asked !== undefined && Date.now() - asked < NO_MAILBOX_RECHECK_MS) return { taken: 0, left: 0 };
  let since = 0;
  let taken = 0;
  let left = 0;
  const budget = { left: NEST_BODY_BYTES_PER_ROUND };
  for (let page = 0; page < NEST_MAIL_PAGES_PER_ROUND; page++) {
    const res = await nestFetch(`${base}/nest/mail?since=${encodeURIComponent(String(since))}`, {}, material.authToken);
    if (!res.ok) {
      // An older Nest has no mailbox (404) — nothing to take, nothing to say,
      // and nothing to ask for the next hour (4564c).
      if (res.status === 404) noMailboxAt.set(base, Date.now());
      else logDiag("sync", "nest mail list failed", `status=${res.status}`);
      break;
    }
    noMailboxAt.delete(base);
    const plain = await openPiece(material.key, new Uint8Array(await res.arrayBuffer()));
    if (plain === null) break;
    let answer: MailAnswer;
    try { answer = JSON.parse(new TextDecoder().decode(plain)) as MailAnswer; } catch { break; }
    if (page === 0) await keepOwnCard(answer.nest, known);
    const nestId = typeof answer.nest?.id === "string" && answer.nest.id ? answer.nest.id : (ep.deviceId ?? "");
    // An older Nest that does not name itself, at an address without a known id: nothing can be checked.
    if (!nestId) break;
    const items = Array.isArray(answer.items) ? answer.items : [];
    const done: string[] = [];
    for (const item of items) {
      if (typeof item?.seq === "number" && item.seq > since) since = item.seq;
      if (!(await nestMailItemHolds(item, nestId))) {
        logDiag("sync", "nest mail dropped", "signature");
        if (typeof item?.id === "string") done.push(item.id);
        continue;
      }
      let inner: { tag?: unknown; payload?: unknown };
      try { inner = JSON.parse(item.inner); } catch { inner = {}; }
      if (typeof inner.tag !== "string" || typeof inner.payload !== "string") {
        done.push(item.id);
        continue;
      }
      let filed = false;
      if (inner.tag === BODY_TAG) {
        // 4353e: the frames are cut from the body — fetched in windows, its hash
        // checked against the one the contact signed (the form is in `inner`).
        const form = bodyFormOf(inner.payload, item);
        const bodySink = getNestBodySink();
        if (!form || !bodySink) { left++; continue; }
        const blob = await fetchNestMailBody(base, material, item.id, form.body, budget);
        if (!blob) { left++; continue; }
        // 4354f: a contact's Nest handed it on rest-sealed — opened with the one object key the signed form names.
        const { openCarriedRestBody } = await import("@/app/lib/nest/nest-rest-crypto");
        const plain = await openCarriedRestBody((form as { rest?: unknown }).rest, blob);
        if (!plain) { await dropNestWindows(form.body.sha); done.push(item.id); logDiag("sync", "nest mail dropped", "body"); continue; }
        try { filed = await bodySink(deriveRoomId(me, item.from), form, plain); } catch { filed = false; }
        if (filed) await dropNestWindows(form.body.sha);
      } else {
        try { filed = await sink(deriveRoomId(me, item.from), inner.tag, inner.payload); } catch { filed = false; }
      }
      if (filed) done.push(item.id);
      else left++;
    }
    if (done.length) {
      const body = await sealPiece(material.key, enc.encode(JSON.stringify({ ids: done })));
      const r = await nestFetch(`${base}/nest/mail/taken`, {
        method: "POST",
        headers: { "Content-Type": "application/octet-stream" },
        body: body as BodyInit,
      }, material.authToken);
      if (r.ok) taken += done.length;
    }
    if (!answer.more || !items.length) break;
  }
  if (taken || left) logDiag("sync", "nest mail taken", `taken=${taken} left=${left}`);
  return { taken, left };
}
