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
 * SEALED AT REST (5145, card 10 10.64 „The mail"). A Nest from 1.32 keeps
 * the mail only sealed to the account's mail key: this device first takes the
 * plain rows (an older Nest's, or what lay there before the key), then, with
 * the Nest's rest keys, opens — or on a Nest without one makes and lays — the
 * mail key and takes the sealed rows (`?v=2`). A row that does not open stays
 * on the Nest; a sealed body is fetched as it lies and opened with its row's key.
 *
 * MY NEST CARD comes from here too: the answer names the Nest (id + public
 * key) over the signed account line, and this device signs the card that
 * goes out with its `device_roster` (`nest-card.ts`).
 */

import { loadIdentity, readOwnClusterDevices } from "@/app/auth/identity";
import { deriveDeviceIdFromJwk } from "@/app/auth/device-id";
import { deriveRoomId } from "@/app/auth/share";
import { nestFetch, nestKeyUnknown } from "@/app/lib/nest/nest-auth";
import { nestsKeepingCard } from "@/app/lib/nest/nest-mail-state";
import { type NestByteMaterial } from "@/app/lib/nest/nest-byte-crypto";
import { nestMailSignedData } from "@/app/lib/nest/nest-mail-send";
import { getOwnNestCard, sameDeviceId, signOwnNestCard, signOwnNestLine, keepContactLines } from "@/app/lib/nest/nest-card";
import { getNestMailSink, getNestBodySink } from "@/app/lib/nest/nest-mail-sink";
import { putNestWindow, getNestWindows, heldNestWindows, dropNestWindows } from "@/app/lib/nest/nest-partial-store";
import { sha256HexOfBlob } from "@/app/lib/sha256-stream";
import { logDiag, shortId as diagShortId } from "@/app/lib/diagnostics";
import { decryptFromSender } from "@/app/lib/cross-owner-crypto";
import type { NestRestKeys } from "@/app/lib/nest/nest-rest-crypto";
import { queryCard, whenCards, CoreCard } from "@/app/lib/core/app-core";
import { diagErrorText } from "@/app/lib/diag-error";

// 4459t (N2): an item's form, the packet inside, the body's form and fetch
// plan, the own card from the Nest's answer, the no-mailbox recheck, the
// page loop and the mail key's checks are the core's (card 10 part
// `nestMailTake`, `core/src/cards/cloud/nest_mail_take.rs`); this file keeps
// the requests to the Nest, WebCrypto, the partial-body store and the sinks.
const take = <T>(q: string, args: Record<string, unknown> = {}): T => queryCard<T>(CoreCard.Cloud, { nestMailTake: { q, ...args } });
const jt = (v: unknown): string | undefined => (v === undefined ? undefined : JSON.stringify(v));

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
  /** 4353e: a mail that came over the contact line with a body (4353d). 5145: `rest` = the Nest sealed it (its key, the sealed size). */
  body?: { size: number; sha: string; rest?: { key: string; size: number } };
}

/** 5145: a row the Nest keeps sealed to the account's mail key (`GET /nest/mail?v=2`). */
interface SealedRow { seq: number; id: string; sealed: string }

/** 5145: the account's mail key as the Nest keeps it — the public half, the private one wrapped under R. */
interface MailKeyOnNest { jwk?: JsonWebKey; wrapped?: string }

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
  /** 5145: present on a Nest that seals mail — null while no device laid the key. */
  mailKey?: MailKeyOnNest | null;
  /** 5145: rows it still keeps plain (from before the key). */
  plainLeft?: number;
  /** 5293: the Nest keeps my contacts' device ids in memory only — a new value (after its start) has them handed again. */
  lineBoot?: string;
  /** 6116bp: 2 = the Nest takes v2 refs (keyed by my devices' ref key, not its shared key). */
  lineRefs?: number;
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
    await whenCards();
    if (!take<boolean>("itemShape", { item: jt(item) })) return false;
    const jwk = item.jwk as { x: string; y: string };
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
 * 6595d: the packet inside a mail's `inner` ({tag, payload}), or null when it
 * is not one — the core's (`innerPacket`). The relay mailbox files its parcels
 * through the same check (`relay-mailbox.ts`).
 */
export async function nestMailInnerPacket(inner: string): Promise<{ tag: string; payload: string } | null> {
  await whenCards();
  return take<{ tag: string; payload: string } | null>("innerPacket", { inner });
}

/**
 * 5129: is this Nest id in my own device list as a storage device? Only such a
 * Nest gets my signed card. The mail answer comes from whoever holds the Nest
 * token at that address — without this, a token holder could name a key of its
 * own and my contacts would take it as my Nest. The list is the server's
 * (`/identity/list`, the pairing put the Nest there); a list that does not
 * answer signs nothing this round. A recent answer is reused (tick, 3536i).
 */
export async function nestIsOwnStorageDevice(nestId: string): Promise<boolean> {
  try {
    const cluster = await readOwnClusterDevices(undefined, { tick: true });
    if (cluster.self !== "listed") return false;
    return cluster.devices.some((d) => d.isStorageDevice && sameDeviceId(d.deviceId, nestId));
  } catch {
    return false;
  }
}

/**
 * Signs my Nest card from the Nest's answer when there is none for a Nest I
 * still have — only for a Nest my device list holds as storage device (5129) —
 * and (4353b) puts the Nest's contact-line key on it when the card is of THIS
 * Nest and does not carry that key yet.
 */
async function keepOwnCard(nest: MailAnswer["nest"], knownNestIds: string[], base: string, material: NestByteMaterial, lineBoot: string | null = null, refsV2 = false): Promise<void> {
  // 6321: every way out names itself — a card that never got signed left no trace.
  const notSigned = (reason: string): void => logDiag("delivery", "nest card not signed", `reason=${reason}`);
  if (!take<boolean>("cardFields", { nest: jt(nest) })) { notSigned("answer_names_no_nest"); return; }
  const id = nest!.id as string;
  const jwk = nest!.jwk as JsonWebKey;
  try {
    if (!sameDeviceId(await deriveDeviceIdFromJwk({ kty: "EC", crv: "P-256", x: jwk.x, y: jwk.y }), id)) { notSigned("id_not_of_key"); return; }
  } catch {
    notSigned("key_unreadable");
    return;
  }
  const card = getOwnNestCard();
  // 6632: a Nest silent for long no longer keeps the card while this one answers.
  const keeping = nestsKeepingCard(knownNestIds, id);
  if (take<boolean>("cardSign", { card: jt(card), known: jt(keeping) })) {
    if (!(await nestIsOwnStorageDevice(id))) {
      notSigned("not_own_storage_device");
      return;
    }
    if (!(await signOwnNestCard({ nestId: id, jwk }))) { notSigned("no_account_key"); return; }
  }
  const line = take<string | null>("cardLine", { nest: jt(nest) });
  if (line) await signOwnNestLine(id, line);
  // 5146: and one key of its own for each contact, from the same Nest.
  if (line && sameDeviceId(getOwnNestCard()?.nestId ?? "", id)) {
    try {
      const { nestLineContacts } = await import("@/app/lib/device-roster-share");
      // 5217: and the doors of 4896 only for devices still in a house with me.
      const { loadSpaces, spaceMemberDeviceIds } = await import("@/app/lib/spaces-domain");
      const houseDevices = loadSpaces().flatMap((sp) => spaceMemberDeviceIds(sp.members));
      const n = await keepContactLines(base, material, id, line, nestLineContacts(), Date.now(), houseDevices, lineBoot, refsV2);
      if (n > 0) logDiag("sync", "nest contact lines signed", `n=${n}`);
    } catch (err) {
      logDiag("sync", "nest contact lines failed", diagErrorText(err, 80));
    }
  }
}

/** No Nest any more → the card says so (the removal is signed like the card). */
export async function dropOwnCardIfNoNest(knownNestIds: string[]): Promise<void> {
  await whenCards();
  if (!take<boolean>("cardDrop", { card: jt(getOwnNestCard()), known: jt(knownNestIds) })) return;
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
 * 6615 (card 10 10.64): why the last mail list of an address did not answer,
 * logged once per change and not every round. `no-key` = nothing was sent: no
 * key of that Nest is known (its health did not answer — e.g. a stand-in whose
 * Nest is gone —, and no other way carried it); the 503 `x-nest-seal2:
 * unknown` is the app's own, never the Nest's. Before, #430 read „nest mail
 * list failed status=503" ~50 times an hour from two stand-ins of old Nests.
 */
const listFailedWhy = new Map<string, string>();

/** 6615: note a failed mail list of `base` — one diag line when the reason changes. */
export function noteMailListFailed(base: string, res: Response, deviceId?: string): void {
  const why = nestKeyUnknown(res) ? "no-key" : `status=${res.status}`;
  if (listFailedWhy.get(base) === why) return;
  listFailedWhy.set(base, why);
  const peer = `peer=${deviceId ? diagShortId(deviceId) : "unbound"}`;
  if (why === "no-key") logDiag("sync", "nest mail list not sent", `${peer} no key of this Nest known (its health did not answer)`);
  else logDiag("sync", "nest mail list failed", `${peer} ${why}`);
}

/** 6615: the mail list of `base` answered — a later failure is logged again. */
function noteMailListAnswered(base: string): void {
  listFailedWhy.delete(base);
}

/**
 * 5145 (card 10 10.64 „The mail"): the Nest keeps contact mail only sealed to
 * the account's MAIL KEY — a P-256 pair made by the first device that meets a
 * Nest which seals mail. Its public half goes to the Nest; its private half
 * only wrapped as a sealed meta under the Nest's rest secret R (so every device
 * of the account opens it, the Nest none). The private half never lies on this
 * device beyond this run (memory, per Nest).
 */
export const NEST_MAIL_SEAL_ID = "aregoland/nest-mail-rest/v1";
const MAIL_KEY_KIND = "nest-mail-key";
const mailKeys = new Map<string, JsonWebKey>();

/** Tests only: forget the mail keys this process opened. */
export function resetNestMailKeys(): void {
  mailKeys.clear();
}

/**
 * The private half of the Nest's mail key, or null while it cannot be had (no
 * rest keys yet, or what lies there does not open to a key whose public half
 * the Nest names — then nothing sealed is read, and nothing is dropped). With
 * no key on the Nest, this device makes one and lays it.
 */
async function mailKeyFor(
  base: string, material: NestByteMaterial, onNest: MailKeyOnNest | null, restKeys: (() => Promise<NestRestKeys | null>) | undefined,
): Promise<JsonWebKey | null> {
  const hit = mailKeys.get(base);
  if (hit && take<boolean>("keyHit", { hit: jt({ x: hit.x, y: hit.y }), onNest: jt(onNest) })) return hit;
  const keys = restKeys ? await restKeys().catch(() => null) : null;
  if (!keys) return null;
  const { nestRestOpenMeta, nestRestSealMeta } = await import("@/app/lib/nest/nest-rest-crypto");
  if (onNest) {
    const k = typeof onNest.wrapped === "string" ? await nestRestOpenMeta<{ kind?: string; d?: string; x?: string; y?: string }>(keys, onNest.wrapped) : null;
    if (!k || !take<boolean>("keyOpened", { opened: jt({ kind: k.kind, d: typeof k.d === "string" ? "d" : k.d, x: k.x, y: k.y }), onNest: jt(onNest) })) {
      logDiag("sync", "nest mail key", "state=mismatch");
      return null;
    }
    const priv: JsonWebKey = { kty: "EC", crv: "P-256", x: k.x, y: k.y, d: k.d as string };
    mailKeys.set(base, priv);
    return priv;
  }
  const pair = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]) as CryptoKeyPair;
  const priv = await crypto.subtle.exportKey("jwk", pair.privateKey);
  if (!priv.d || !priv.x || !priv.y) return null;
  const wrapped = await nestRestSealMeta(keys, { kind: MAIL_KEY_KIND, v: 1, d: priv.d, x: priv.x, y: priv.y });
  const body = enc.encode(JSON.stringify({ jwk: { kty: "EC", crv: "P-256", x: priv.x, y: priv.y }, wrapped }));
  const r = await nestFetch(`${base}/nest/mail/key`, {
    method: "POST",
    headers: { "Content-Type": "application/octet-stream" },
    body: body as BodyInit,
  }, material.authToken, { plain: true });
  // 409: another device laid one first — this round reads nothing sealed, the next opens that one.
  if (!r.ok) { logDiag("sync", "nest mail key", `state=refused status=${r.status}`); return null; }
  logDiag("sync", "nest mail key", "state=laid");
  const out: JsonWebKey = { kty: "EC", crv: "P-256", x: priv.x, y: priv.y, d: priv.d };
  mailKeys.set(base, out);
  return out;
}

/** 5145: one sealed row opened with the mail key — the item, or null (it stays on the Nest). */
async function openRow(row: SealedRow, priv: JsonWebKey): Promise<NestMailItem | null> {
  try {
    if (!take<boolean>("rowShape", { row: jt(row) })) return null;
    const plain = await decryptFromSender(priv, NEST_MAIL_SEAL_ID, new Blob([b64ToBytes(row.sealed)]));
    const item = JSON.parse(new TextDecoder().decode(plain)) as NestMailItem;
    // A row moved under another id does not count as that mail.
    if (!take<boolean>("rowItem", { item: jt(item), rowId: jt(row.id) })) return null;
    return { ...item, seq: row.seq };
  } catch {
    return null;
  }
}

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
  base: string, material: NestByteMaterial, id: string, body: { size: number; sha: string; rest?: { key: string; size: number } }, budget: { left: number },
): Promise<Blob | null> {
  // The plan (the core): a whole positive size, the lower-case hash, a rest
  // seal (5145: fetched as it lies, opened with the row's key) at least as
  // large; its slot, total and windows. 4889: the windows lie sealed.
  await whenCards();
  const planText = take<string | null>("bodyPlan", { body: jt(body) });
  if (planText === null) return null;
  const plan = JSON.parse(planText) as { slot: string; total: number; rest: boolean; windows: { w: number; from: number; len: number }[] };
  const rest = plan.rest ? body.rest! : undefined;
  const slot = plan.slot;
  const windows = plan.windows.length;
  const have = await heldNestWindows(slot);
  for (const { w, from, len } of plan.windows) {
    if (have.has(w)) continue;
    if (budget.left <= 0) return null;
    const res = await nestFetch(`${base}/nest/mail/body?id=${encodeURIComponent(id)}&from=${from}&len=${len}`, {}, material.authToken, { plain: true });
    if (!res.ok) return null;
    const plain = new Uint8Array(await res.arrayBuffer());
    if (plain.length !== len) return null;
    const blob = new Blob([plain.slice().buffer]);
    await putNestWindow(slot, w, blob);
    have.add(w);
    budget.left -= len;
  }
  const held = await getNestWindows(slot);
  if (held.size < windows) return null;
  const whole = new Blob(Array.from({ length: windows }, (_, w) => held.get(w) as Blob));
  if (rest) {
    const { nestRestOpenBlob } = await import("@/app/lib/nest/nest-rest-crypto");
    let key: Uint8Array | null = null;
    try { key = b64ToBytes(rest.key); } catch { key = null; }
    const opened = key && key.length === 32 && whole.size === rest.size ? await nestRestOpenBlob(key, whole, { size: body.size, sha: body.sha }) : null;
    key?.fill(0);
    if (!opened) await dropNestWindows(slot);
    return opened;
  }
  if (whole.size !== body.size || (await sha256HexOfBlob(whole)) !== body.sha) {
    await dropNestWindows(body.sha);
    return null;
  }
  return whole;
}

/** 5145: the windows of a mail body lie under this name in the partial store. */
const bodySlot = (body: { sha: string; rest?: unknown }): string => (body.rest ? `rest:${body.sha}` : body.sha);

/** 4353e: the body form of a `nest:body` inner, held against what the item names. */
function bodyFormOf(payload: string, item: NestMailItem): Parameters<NonNullable<ReturnType<typeof getNestBodySink>>>[1] & { body: { size: number; sha: string } } | null {
  try {
    const f = JSON.parse(payload);
    if (!take<boolean>("bodyForm", { form: jt(f), itemBody: jt(item.body) })) return null;
    return f;
  } catch {
    return null;
  }
}

export async function takeNestMail(
  ep: { url: string; deviceId?: string },
  material: NestByteMaterial,
  known: string[],
  /** 5145: the Nest's at-rest keys (`nestRestKeysFor`) — the mail key lies under them. */
  restKeys?: () => Promise<NestRestKeys | null>,
  /** 6590: the status of the first mail list answer (the Nest reached or not) — for `nest-mail-state.ts`. */
  onList?: (status: number) => void,
): Promise<{ taken: number; left: number }> {
  const sink = getNestMailSink();
  const me = loadIdentity()?.deviceId;
  if (!sink || !me) return { taken: 0, left: 0 };
  const base = ep.url.replace(/\/+$/, "");
  await whenCards();
  if (take<boolean>("mailboxSkip", { asked: noMailboxAt.get(base), now: Date.now() })) return { taken: 0, left: 0 };
  let taken = 0;
  let left = 0;
  const budget = { left: NEST_BODY_BYTES_PER_ROUND };
  let nestId = "";

  /** One item: checked, run, and whether it may leave the Nest (`done`) or stays (`left`). */
  const one = async (item: NestMailItem, done: string[]): Promise<void> => {
    if (!(await nestMailItemHolds(item, nestId))) {
      logDiag("sync", "nest mail dropped", "signature");
      if (typeof item?.id === "string") done.push(item.id);
      return;
    }
    const inner = take<{ tag: string; payload: string } | null>("innerPacket", { inner: item.inner });
    if (!inner) {
      done.push(item.id);
      return;
    }
    let filed = false;
    if (inner.tag === BODY_TAG) {
      // 4353e: the frames are cut from the body — fetched in windows, its hash
      // checked against the one the contact signed (the form is in `inner`).
      const form = bodyFormOf(inner.payload, item);
      const bodySink = getNestBodySink();
      if (!form || !bodySink) { left++; return; }
      const blob = await fetchNestMailBody(base, material, item.id, item.body ?? form.body, budget);
      if (!blob) { left++; return; }
      // 4354f: a contact's Nest handed it on rest-sealed — opened with the one object key the signed form names.
      const { openCarriedRestBody } = await import("@/app/lib/nest/nest-rest-crypto");
      const plain = await openCarriedRestBody((form as { rest?: unknown }).rest, blob);
      if (!plain) { await dropNestWindows(bodySlot(item.body ?? form.body)); done.push(item.id); logDiag("sync", "nest mail dropped", "body"); return; }
      try { filed = await bodySink(deriveRoomId(me, item.from), form, plain); } catch { filed = false; }
      if (filed) await dropNestWindows(bodySlot(item.body ?? form.body));
    } else {
      try { filed = await sink(deriveRoomId(me, item.from), inner.tag, inner.payload); } catch { filed = false; }
    }
    if (filed) done.push(item.id);
    else left++;
  };

  const tell = async (done: string[]): Promise<void> => {
    if (!done.length) return;
    const body = enc.encode(JSON.stringify({ ids: done }));
    const r = await nestFetch(`${base}/nest/mail/taken`, {
      method: "POST",
      headers: { "Content-Type": "application/octet-stream" },
      body: body as BodyInit,
    }, material.authToken, { plain: true });
    if (r.ok) taken += done.length;
  };

  /**
   * The pages of one list. `sealed` = 5145's `v=2` list, opened with `priv`;
   * without it the plain rows (all of an older Nest's, or what a sealing Nest
   * still keeps from before its key). Answers the first page's answer.
   */
  const pages = async (sealed: JsonWebKey | null): Promise<MailAnswer | null> => {
    let since = 0;
    let first: MailAnswer | null = null;
    for (let page = 0; page < NEST_MAIL_PAGES_PER_ROUND; page++) {
      const res = await nestFetch(`${base}/nest/mail?since=${encodeURIComponent(String(since))}${sealed ? "&v=2" : ""}`, {}, material.authToken, { plain: true });
      if (page === 0 && !sealed) onList?.(res.status);
      if (!res.ok) {
        // An older Nest has no mailbox (404) — nothing to take, nothing to say,
        // and nothing to ask for the next hour (4564c).
        if (res.status === 404) noMailboxAt.set(base, Date.now());
        else noteMailListFailed(base, res, ep.deviceId);
        break;
      }
      noMailboxAt.delete(base);
      noteMailListAnswered(base);
      const plain = new Uint8Array(await res.arrayBuffer());
      let answer: MailAnswer;
      try { answer = JSON.parse(new TextDecoder().decode(plain)) as MailAnswer; } catch { break; }
      if (page === 0) {
        first = answer;
        if (!sealed) await keepOwnCard(answer.nest, known, base, material, typeof answer.lineBoot === "string" ? answer.lineBoot : null, answer.lineRefs === 2);
        nestId = take<string>("nestIdOf", { answer: jt({ nest: answer.nest ? { id: answer.nest.id } : answer.nest }), epId: jt(ep.deviceId) });
      }
      // An older Nest that does not name itself, at an address without a known id: nothing can be checked.
      if (!nestId) break;
      const items = Array.isArray(answer.items) ? answer.items : [];
      const done: string[] = [];
      for (const row of items) {
        since = take<number>("nextSince", { seq: jt(row?.seq), since });
        if (!sealed) { await one(row, done); continue; }
        // 5145: a row that does not open stays on the Nest — never dropped.
        const item = await openRow(row as unknown as SealedRow, sealed);
        if (!item) { left++; logDiag("sync", "nest mail unopened", "row"); continue; }
        await one(item, done);
      }
      await tell(done);
      if (take<boolean>("pageEnd", { more: jt(answer.more), count: items.length })) break;
    }
    return first;
  };

  // The plain rows first: an older Nest's whole mailbox, or what a sealing Nest
  // keeps from before its key (it seals them itself once the key is there).
  const plainAnswer = await pages(null);
  // 5145: a Nest that seals mail names its key (null: none yet → this device lays one).
  if (plainAnswer && plainAnswer.mailKey !== undefined && nestId) {
    const priv = await mailKeyFor(base, material, plainAnswer.mailKey ?? null, restKeys);
    if (priv) await pages(priv);
    else logDiag("sync", "nest mail key", "state=none");
  }
  if (taken || left) logDiag("sync", "nest mail taken", `taken=${taken} left=${left}`);
  return { taken, left };
}
