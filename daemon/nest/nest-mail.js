// The Nest's mailbox (cover 4220, Stage 1 part 3 — `Doku/Nest Entwurf 4220.md`,
// section 'Stage 1' item 2, „a Nest mailbox instead").
//
// When a contact's packet finds none of my interactive devices but my Nest is
// online, the contact's outbox puts the SAME packet into the Nest's server inbox
// (`inbox:<Nest>`; the server passes it live and stores nothing, S2):
//
//   {type:'nest_mail', v:1, id, from, jwk, sealed, ackTo?}
//     ackTo  = (4220cl) the sender's Nest when it carries the mail for its owner
//     sealed = PWv1 to the Nest's key (`../wishes-crypto.js`, byte for byte the
//              app's `encryptForRecipient`) of
//              {inner, sig, to, kind, at}
//     inner  = the packet as text, exactly as the contact would send it on the line
//     sig    = the contact's identity key over
//              `aregoland/nest-mail/v1|<nestId>|<from>|<id>|sha256hex(inner)`
//              (device ids as bare upper-case hex: the app and the Nest may
//              write the same id as `AC-XXXX-…` or as hex)
//
// The Nest checks: the form, `from` is the fingerprint of `jwk` (self-
// certifying), the signature, and that it can open the seal (Aras A: it may
// read). It keeps the item under the account store and answers in the
// sender's inbox:
//
//   {type:'nest_mail_ack', v:1, id, nest, at, jwk, sig}
//     sig = the Nest's identity key over `aregoland/nest-mail-ack/v1|<id>|<from>|<nest>|<at>`
//
// That receipt is the normal „delivered" for the sender (Aras B). The Nest is a
// carrier, not an authority: my devices take the items (part 5), check the
// contact's signature THEMSELVES and run `inner` through the same receive
// handlers as a packet from the line. Kept items wait for my devices for
// MAIL_HOLD_MS (5975; before it MAIL_KEEP_MS and then a found item, 5815);
// at most MAIL_MAX_ITEMS wait here.
//
// 5975 (option C, Aras 5975v/5975y): a sender that knows C marks its mail
// `hold: 1` (inside the seal of an inbox mail, in the line-sealed head of a
// line mail; the signed string stays v1, so a Nest from before still takes it). Such a mail is answered `nest_mail_held`
// — kept, not delivered — and the real `nest_mail_ack` follows only when one
// of my devices took it (`take`). Nobody took a waiting mail within
// MAIL_HOLD_MS (7 days): it is deleted with its body and answered
// `nest_mail_undeliverable`. Either outcome is remembered MAIL_OUTCOME_KEEP_MS
// (14 days) under the mail id and an ask tag only — never the sender (5212) —
// so a re-sent mail or a `nest_mail_ask {id, from, proof, ackTo?}` gets the final
// answer and the mail is never kept twice. A mail without `hold` (an older
// app) keeps the immediate receipt; it, too, goes after 7 days.
//
// 5145 (Aras 5120 Q984): the Nest reads a mail while it takes it, but KEEPS it
// only sealed to the account's mail key, which it cannot open
// (`nest-mail-seal.js`; card 10 10.64 „The mail"): a rented host or a disk
// thief reads no message, no sender and no body.

import { createHash } from 'node:crypto';
import { mkdirSync, renameSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { openSealed } from '../wishes-crypto.js';
import { importPrivateKey, signWithKey } from '../identity.js';
import { deriveDeviceIdFromJwk } from './account-crypto.js';
import { buildRoomJoin } from './nest-mesh.js';
import { padBucket, padFile, sealRow, sealFile, wipeFile } from './nest-mail-seal.js';

// 4220bo: 8 MiB of medium (a file, a moment, an attachment as ONE mail), base64
// in the frame and base64 again in the seal (16/9), plus room — under the
// server's frame cap `WS_FRAME_MAX`, which is sized the same way.
export const MAIL_MAX_SEALED_CHARS = Math.ceil((8 * 1024 * 1024 * 16) / 9) + 128 * 1024;
/** All kept mail together; above it the Nest takes nothing more (no receipt) until my devices took some. */
export const MAIL_MAX_BYTES = 2 * 1024 * 1024 * 1024;
export const MAIL_MAX_ITEMS = 20_000;
/**
 * 5126: one sender's share of the caps above. Anyone with a self-certified key
 * may leave mail (no contact check, card 10.62) — without a share ONE such key
 * could fill the box, and then real contacts get no receipt. Counted on the
 * rows (the head text), like MAIL_MAX_BYTES; a body's size is the disk's matter.
 * The share is held in memory only: at rest a sealed row names no sender at all
 * (5145, 5212), and a lasting per-sender count would link them. After a
 * restart the share counts from what comes anew (plain rows from before count).
 */
export const MAIL_SENDER_MAX_ITEMS = 1_000;
export const MAIL_SENDER_MAX_BYTES = 256 * 1024 * 1024;
/** Before 5975 (option C): how long a mail waited before it became a found item. Kept for the found items from then (5975ah). */
export const MAIL_KEEP_MS = 60 * 24 * 60 * 60 * 1000;
/**
 * 5815 (5148p §E „Fundsachen"): a row my devices left on the Nest for
 * MAIL_KEEP_MS (every round they took what they could file — this one they
 * could not: no contact of mine, or it does not open) is no longer deleted
 * silently. It stays as it lies, still sealed, as a found item („Absender
 * unbekannt"): out of the mailbox's caps, into its own — 5 % of the place's
 * limit, at most FOUND_MAX_BYTES. While that is full the row simply stays in
 * the mailbox (counted there); nothing is ever thrown away. My devices keep
 * listing and trying it; one that files it takes it off as any row.
 */
export const FOUND_MAX_BYTES = 1024 * 1024 * 1024;
export const FOUND_SHARE = 0.05;
/** The found items' cap for a place's limit (bytes, null = none known). */
export function foundCapOf(limit) {
  const n = Number(limit);
  if (limit == null || !Number.isFinite(n) || n < 0) return FOUND_MAX_BYTES;
  return Math.min(FOUND_MAX_BYTES, Math.floor(n * FOUND_SHARE));
}
/** 5975: what a held answer or an undeliverable mail is remembered for — the sender's queue lifetime (7 days trying + 7 lying). */
export const MAIL_OUTCOME_KEEP_MS = 14 * 24 * 60 * 60 * 1000;
/**
 * 5975: the tag a mail's outcome is found by — its id and the hash of its
 * packet, which only the sender and this Nest know (the inbox frame carries
 * it sealed). A disk holder cannot tie it to a contact (5212); a sender's
 * `nest_mail_ask` names the hash as `proof`.
 */
export function mailAskTag(id, innerSha) {
  return sha256hex(`aregoland/nest-mail-ask/v1|${id}|${innerSha}`);
}
/**
 * 7218: a sender takes back a mail that still waits here (it deleted the
 * message before anybody had it). `nest_mail_withdraw {id, from, key}`: `key` is
 * a hash of the packet (the core's `withdrawKey`), never sent before that
 * moment, so nobody on the way can withdraw a mail — the ask's `proof` travels
 * in clear and would not do. Kept is only this tag of it, with the mail and
 * then with its outcome: `withdrawn`, which also keeps the same mail out when a
 * carrying Nest hands it over once more. A row from before has no tag and stays.
 */
export function mailWithdrawKey(inner) {
  return sha256hex(`aregoland/mail-withdraw/v1|${inner}`);
}
export function mailWithdrawTag(id, key) {
  return sha256hex(`aregoland/nest-mail-withdraw/v1|${id}|${key}`);
}
/**
 * 5975 C6 (scenario `connection.nest-mail-held`): a probe mail — the tag the
 * app's pickup files without reading (`nest-mail-sink.ts`) — may ask for a
 * hold of PROBE_HOLD_MIN_MS..PROBE_HOLD_MAX_MS instead of 7 days (payload
 * `{"holdMs": n}`), so a test device sees „undeliverable" within the run. Only
 * ever shorter: a sender can cut its own mail's hold, nothing longer, and no
 * other mail is touched.
 */
export const NEST_MAIL_PROBE_TAG = 'testlauf:nest-mail-held';
export const PROBE_HOLD_MIN_MS = 5_000;
export const PROBE_HOLD_MAX_MS = 120_000;
export function probeHoldMs(inner) {
  try {
    const i = JSON.parse(inner);
    if (i?.tag !== NEST_MAIL_PROBE_TAG || typeof i.payload !== 'string') return null;
    const ms = JSON.parse(i.payload)?.holdMs;
    return Number.isSafeInteger(ms) && ms >= PROBE_HOLD_MIN_MS && ms <= PROBE_HOLD_MAX_MS ? ms : null;
  } catch {
    return null;
  }
}
/** 5673: a child's place keeps a row's plain time to this grain. */
export const KEPT_DAY_MS = 24 * 60 * 60 * 1000;
const ID_RE = /^[A-Za-z0-9_-]{8,80}$/;
const DEVICE_RE = /^[A-Za-z0-9-]{8,80}$/;
const SHA_RE = /^[0-9a-f]{64}$/;
/**
 * 4353d: the pseudo tag of a mail that came over the contact line WITH A BODY
 * (`nest-mail-send.ts`, NEST_BODY_TAG). Its payload names the first frame, how
 * the body is cut into the other frames, and the body's size and hash —
 * `{first:{tag,payload}, chunks:{tag, base, cut, unit}, body:{size, sha}}`.
 * The contact's signature covers that payload, so it binds the body too.
 */
export const NEST_BODY_TAG = 'nest:body';
/** The largest `inner` a line mail may carry in its head (the rest is body). */
export const LINE_INNER_MAX_CHARS = 512 * 1024;

const sha256hex = (text) => createHash('sha256').update(text, 'utf8').digest('hex');
/** One device id in both written forms (`AC-XXXX-…` and bare hex) — the server's `deviceIdHex`. */
const idHex = (id) => (typeof id === 'string' ? id.replace(/^AC-/i, '').replace(/-/g, '').toUpperCase() : '');
/** The written forms of one id a sender may have sealed to (HKDF info names it). */
const idForms = (id) => {
  const hex = idHex(id);
  const ac = `AC-${hex.match(/.{1,4}/g)?.join('-') ?? ''}`;
  return [...new Set([id, hex.toLowerCase(), hex, ac])];
};

/** What the contact signs: binds the packet to this Nest, the sender and the id. */
export function mailSignedData(nestId, from, id, inner) {
  return `aregoland/nest-mail/v1|${idHex(nestId)}|${idHex(from)}|${id}|${sha256hex(inner)}`;
}

/**
 * 5975 (option C): the Nest's two further answers in the receipt's shape —
 * `held` (kept, none of the owner's devices took it yet) and `undeliverable`
 * (nobody took it within MAIL_HOLD_MS, deleted). Same strings as the core's
 * `answerSigned` (card 10 part nestMail).
 */
export const MAIL_HOLD_MS = 7 * 24 * 60 * 60 * 1000;
export function mailAnswerSignedData(kind, id, from, nest, at) {
  const word = { ack: 'nest-mail-ack', held: 'nest-mail-held', undeliverable: 'nest-mail-undeliverable', withdrawn: 'nest-mail-withdrawn' }[kind];
  if (!word) throw new Error(`unknown answer ${kind}`);
  return `aregoland/${word}/v1|${id}|${idHex(from)}|${idHex(nest)}|${at}`;
}

/** What the Nest signs in its receipt. */
export function mailAckSignedData(id, from, nest, at) {
  return `aregoland/nest-mail-ack/v1|${id}|${idHex(from)}|${idHex(nest)}|${at}`;
}

async function verify(jwk, sigB64, data) {
  try {
    const { subtle } = globalThis.crypto;
    const key = await subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', x: jwk.x, y: jwk.y }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
    return await subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, Buffer.from(String(sigB64), 'base64'), new TextEncoder().encode(data));
  } catch {
    return false;
  }
}

/**
 * Checks one `nest_mail` frame. `{ ok: true, item }` or `{ ok: false, why }`.
 * `item` = what is kept: `{ id, from, jwk, inner, sig, to, kind, at }`.
 */
export async function checkMail(msg, { nestId, nestPrivateJwk }) {
  if (!msg || msg.type !== 'nest_mail' || msg.v !== 1) return { ok: false, why: 'form' };
  const { id, from, jwk, sealed } = msg;
  if (typeof id !== 'string' || !ID_RE.test(id)) return { ok: false, why: 'id' };
  if (typeof from !== 'string' || !DEVICE_RE.test(from) || idHex(from) === idHex(nestId)) return { ok: false, why: 'from' };
  if (!jwk || typeof jwk !== 'object' || jwk.kty !== 'EC' || jwk.crv !== 'P-256' || typeof jwk.x !== 'string' || typeof jwk.y !== 'string') return { ok: false, why: 'jwk' };
  if (typeof sealed !== 'string' || !sealed || sealed.length > MAIL_MAX_SEALED_CHARS) return { ok: false, why: 'size' };
  let derived = null;
  try { derived = await deriveDeviceIdFromJwk(jwk); } catch { derived = null; }
  if (!derived || idHex(derived) !== idHex(from)) return { ok: false, why: 'not-self-certified' };
  let opened = null;
  for (const form of idForms(nestId)) {
    opened = await openSealed(nestPrivateJwk, form, sealed);
    if (opened) break;
  }
  if (!opened || typeof opened !== 'object') return { ok: false, why: 'sealed' };
  const { inner, sig, to, kind, at } = opened;
  if (typeof inner !== 'string' || !inner || typeof sig !== 'string') return { ok: false, why: 'inner' };
  // 5975: `hold` lies inside the seal — nobody on the way can strip it, and a
  // Nest from before simply does not read it (it answers the old receipt).
  const hold = opened.hold === 1;
  if (!(await verify(jwk, sig, mailSignedData(nestId, from, id, inner)))) return { ok: false, why: 'signature' };
  return {
    ok: true,
    item: {
      id, from, jwk: { kty: 'EC', crv: 'P-256', x: jwk.x, y: jwk.y }, inner, sig,
      to: typeof to === 'string' ? to : '', kind: typeof kind === 'string' ? kind.slice(0, 64) : '',
      at: typeof at === 'string' ? at : '',
    },
    hold,
  };
}

/**
 * 4353d: a mail that came over the contact line (`nest-contact-line.js`). The
 * line already proved the sender holds my card, opened the seal of the line
 * and checked the body against `size`/`sha`; the head is the mail in clear:
 *
 *   {type:'nest_mail', v:2, id, from, jwk, inner, sig, to, kind, at}
 *
 * Checked here as an inbox mail is: the form, `from` is the fingerprint of
 * `jwk` AND the device the line runs to, the contact's signature over the
 * same signed string as v1. A body is allowed only for a `nest:body` inner
 * whose payload names exactly the body that came; without it the body is empty.
 * `{ ok: true, item }` or `{ ok: false, why }`.
 */
export async function checkLineMail(head, { nestId, peerId, size, sha }) {
  let msg = null;
  try { msg = JSON.parse(head); } catch { msg = null; }
  if (!msg || msg.type !== 'nest_mail' || msg.v !== 2) return { ok: false, why: 'form' };
  const { id, from, jwk, inner, sig, to, kind, at } = msg;
  if (typeof id !== 'string' || !ID_RE.test(id)) return { ok: false, why: 'id' };
  if (typeof from !== 'string' || !DEVICE_RE.test(from) || idHex(from) === idHex(nestId) || idHex(from) !== idHex(peerId)) return { ok: false, why: 'from' };
  if (!jwk || jwk.kty !== 'EC' || jwk.crv !== 'P-256' || typeof jwk.x !== 'string' || typeof jwk.y !== 'string') return { ok: false, why: 'jwk' };
  if (typeof inner !== 'string' || !inner || inner.length > LINE_INNER_MAX_CHARS || typeof sig !== 'string') return { ok: false, why: 'inner' };
  let derived = null;
  try { derived = await deriveDeviceIdFromJwk(jwk); } catch { derived = null; }
  if (!derived || idHex(derived) !== idHex(from)) return { ok: false, why: 'not-self-certified' };
  // 5975: the head travels sealed by the line; a Nest from before ignores `hold`.
  const hold = msg.hold === 1;
  if (!(await verify(jwk, sig, mailSignedData(nestId, from, id, inner)))) return { ok: false, why: 'signature' };
  let named = null;
  try {
    const i = JSON.parse(inner);
    if (i?.tag === NEST_BODY_TAG) named = JSON.parse(i.payload)?.body ?? null;
  } catch { named = null; }
  if (named) {
    if (!Number.isSafeInteger(named.size) || named.size <= 0 || !SHA_RE.test(String(named.sha))) return { ok: false, why: 'body' };
    if (named.size !== size || named.sha !== sha) return { ok: false, why: 'body' };
  } else if (size !== 0) {
    return { ok: false, why: 'body' };
  }
  return {
    ok: true,
    item: {
      id, from, jwk: { kty: 'EC', crv: 'P-256', x: jwk.x, y: jwk.y }, inner, sig,
      to: typeof to === 'string' ? to : '', kind: typeof kind === 'string' ? kind.slice(0, 64) : '',
      at: typeof at === 'string' ? at : '',
    },
    body: !!named,
    hold,
  };
}

/**
 * 4354g: a mail another person's Nest CARRIES over my contact line — what a
 * contact's device sealed to me (the inbox form, v1, sealed to this Nest and
 * signed by its author) while that contact's devices are off. The line runs
 * to the carrying Nest, not to the author: `ackTo` must name it, and the seal
 * and signature are checked exactly as for an inbox mail (`checkMail`). The
 * carrying Nest cannot read it. A body only for a `nest:body` inner that names
 * exactly the body that came. `{ ok: true, item, body }` or `{ ok: false, why }`.
 */
export async function checkCarriedLineMail(head, { nestId, nestPrivateJwk, peerId, size, sha }) {
  let msg = null;
  try { msg = JSON.parse(head); } catch { msg = null; }
  if (!msg || msg.type !== 'nest_mail' || msg.v !== 1) return { ok: false, why: 'form' };
  if (typeof msg.ackTo !== 'string' || idHex(msg.ackTo) !== idHex(peerId)) return { ok: false, why: 'carrier' };
  if (idHex(msg.from) === idHex(peerId)) return { ok: false, why: 'from' };
  const r = await checkMail(msg, { nestId, nestPrivateJwk });
  if (!r.ok) return r;
  let named = null;
  try {
    const i = JSON.parse(r.item.inner);
    if (i?.tag === NEST_BODY_TAG) named = JSON.parse(i.payload)?.body ?? null;
  } catch { named = null; }
  if (named) {
    if (!Number.isSafeInteger(named.size) || named.size <= 0 || !SHA_RE.test(String(named.sha))) return { ok: false, why: 'body' };
    if (named.size !== size || named.sha !== sha) return { ok: false, why: 'body' };
  } else if (size !== 0) {
    return { ok: false, why: 'body' };
  }
  return { ok: true, item: r.item, body: !!named, hold: r.hold };
}

/** The receipt frame the Nest sends into the sender's inbox. */
export async function buildMailAck({ id, from, nestId, identity, at = new Date().toISOString() }) {
  return buildMailAnswer({ kind: 'ack', id, from, nestId, identity, at });
}

const ANSWER_TYPE = { ack: 'nest_mail_ack', held: 'nest_mail_held', undeliverable: 'nest_mail_undeliverable', withdrawn: 'nest_mail_withdrawn' };
/** 5975: one of the Nest's three signed answers (`ack`, `held`, `undeliverable`) in the receipt's shape. */
export async function buildMailAnswer({ kind, id, from, nestId, identity, at = new Date().toISOString() }) {
  const type = ANSWER_TYPE[kind];
  if (!type) throw new Error(`unknown answer ${kind}`);
  const key = await importPrivateKey(identity.privateKeyJwk);
  const sig = await signWithKey(key, mailAnswerSignedData(kind, id, from, nestId, at));
  const { kty, crv, x, y } = identity.publicKeyJwk;
  return { type, v: 1, id, nest: nestId, at, jwk: { kty, crv, x, y }, sig };
}

/**
 * The kept items, in the Nest's account database (`store.db`, better-sqlite3).
 * Only this Nest's own devices read them (over its HTTP door, part 5).
 *
 * 5145: once a device laid the account's mail key (`setMailKey`), every item
 * is kept SEALED to it (`nest-mail-seal.js`): the row holds the PWv1 text
 * (`sealed = 1`), no sender (5212), a body only as the nest-rest
 * object under the mail's own key — the Nest cannot open any of it. Rows from
 * before the key (plain) are sealed by the Nest itself as soon as the key is
 * here and their plain copies wiped (`resealPlain`).
 */
export function openMailStore(db, { now = () => Date.now(), bodiesDir = null, child = false, log = () => {}, diag = null, foundMax = () => FOUND_MAX_BYTES } = {}) {
  // 5355: the owner's diagnostics ring (nest-diag.js) — an error by its word only.
  const noteError = (code) => { try { diag?.error('mail', code); } catch { /* the ring is extra */ } };
  // 5673: at a child's place a row's plain time is only its day (UTC) — it
  // still expires after MAIL_KEEP_MS, but the disk names no hour of arrival
  // (the exact `at` lies inside the sealed row).
  const keptAt = (t) => (child ? Math.floor(t / KEPT_DAY_MS) * KEPT_DAY_MS : t);
  db.exec(`CREATE TABLE IF NOT EXISTS nest_mail (
    id TEXT PRIMARY KEY, sender TEXT NOT NULL, body TEXT NOT NULL, kept_at INTEGER NOT NULL, seq INTEGER NOT NULL
  )`);
  db.exec('CREATE INDEX IF NOT EXISTS nest_mail_seq ON nest_mail (seq)');
  // 4353d: a mail that came over the contact line may carry a body of any
  // size — it lies as a file in `bodiesDir` (named by the mail id), its size here.
  const cols = db.prepare('PRAGMA table_info(nest_mail)').all().map((c) => c.name);
  if (!cols.includes('body_size')) db.exec('ALTER TABLE nest_mail ADD COLUMN body_size INTEGER NOT NULL DEFAULT 0');
  // 5145: 1 = `body` is the PWv1 text to the mail key, `sender` empty (5212), the body file sealed.
  if (!cols.includes('sealed')) db.exec('ALTER TABLE nest_mail ADD COLUMN sealed INTEGER NOT NULL DEFAULT 0');
  // 5815: when the row became a found item (ms), NULL while it is mail that waits.
  if (!cols.includes('found_at')) db.exec('ALTER TABLE nest_mail ADD COLUMN found_at INTEGER');
  // 5975: the ask tag (`mailAskTag`) a held mail's sender finds it by; NULL for rows from before.
  if (!cols.includes('ask_tag')) db.exec('ALTER TABLE nest_mail ADD COLUMN ask_tag TEXT');
  // 7218: the tag its sender takes it back by (`mailWithdrawTag`); NULL for rows from before.
  if (!cols.includes('withdraw_tag')) db.exec('ALTER TABLE nest_mail ADD COLUMN withdraw_tag TEXT');
  // 5975 C6: the earlier end of a probe mail's hold (`probeHoldMs`), NULL for every other mail.
  if (!cols.includes('hold_until')) db.exec('ALTER TABLE nest_mail ADD COLUMN hold_until INTEGER');
  // 5975: what became of a mail — `ack` (my device took it) or `undeliverable`
  // (nobody did within MAIL_HOLD_MS) — kept MAIL_OUTCOME_KEEP_MS; no sender, no content.
  db.exec('CREATE TABLE IF NOT EXISTS nest_mail_outcome (id TEXT PRIMARY KEY, tag TEXT, outcome TEXT NOT NULL, at INTEGER NOT NULL)');
  if (!db.prepare('PRAGMA table_info(nest_mail_outcome)').all().some((c) => c.name === 'withdraw_tag')) db.exec('ALTER TABLE nest_mail_outcome ADD COLUMN withdraw_tag TEXT');
  // 5975ah (Aras 5975aq): the found items from before option C (5815) go 7 days
  // after this Nest first ran with C — the day is written once, the owner sees
  // them in the Diagnose card until then. No answer goes out: their senders saw
  // „delivered" back then.
  db.exec('CREATE TABLE IF NOT EXISTS nest_mail_meta (k TEXT PRIMARY KEY, v INTEGER NOT NULL)');
  db.prepare("INSERT OR IGNORE INTO nest_mail_meta (k, v) VALUES ('found_drop_at', ?)").run(now() + MAIL_HOLD_MS);
  const foundDropAt = () => db.prepare("SELECT v FROM nest_mail_meta WHERE k = 'found_drop_at'").get()?.v ?? Infinity;
  /** 5975: who hears of an outcome now — the mailbox, which tells the sender when it is known (this run). */
  let onOutcome = () => {};
  const noteOutcome = (id, tag, outcome, t, from, withdrawTag = null) => {
    db.prepare('INSERT OR REPLACE INTO nest_mail_outcome (id, tag, outcome, at, withdraw_tag) VALUES (?, ?, ?, ?, ?)').run(id, tag ?? null, outcome, keptAt(t), withdrawTag);
    try { onOutcome({ id, outcome, from }); } catch { /* the push is extra; the ask finds it */ }
  };
  // 5212: a sealed row used to keep `sha256(id, sender id)` as its sender. The
  // mail id lies plain here and my contacts' device ids lie in the account
  // store (`contact_line_refs`), so whoever holds the disk could test every
  // row against every contact. Such tags are wiped (the freed pages too, see
  // `compact` below); the sender of a sealed row is known in memory only.
  const hadTags = db.prepare("UPDATE nest_mail SET sender = '' WHERE sealed = 1 AND sender <> ''").run().changes;
  db.exec('CREATE TABLE IF NOT EXISTS nest_mail_key (k INTEGER PRIMARY KEY CHECK (k = 1), jwk TEXT NOT NULL, wrapped TEXT NOT NULL, created_at INTEGER NOT NULL)');
  if (bodiesDir) mkdirSync(bodiesDir, { recursive: true });
  const bodyPath = (id) => (bodiesDir ? join(bodiesDir, id) : null);
  const dropBody = (id) => { const p = bodyPath(id); if (p) { try { unlinkSync(p); } catch { /* none */ } } };
  const nextSeq = () => (db.prepare('SELECT MAX(seq) AS m FROM nest_mail').get()?.m ?? 0) + 1;
  /** The waiting rows alone — what MAIL_MAX_BYTES bounds (5815: found items have their own cap). */
  const rowBytes = () => db.prepare('SELECT COALESCE(SUM(LENGTH(body)), 0) AS b FROM nest_mail WHERE found_at IS NULL').get().b;
  /** 5815: what the found items take, rows and bodies. */
  const foundBytes = () => db.prepare('SELECT COALESCE(SUM(LENGTH(body) + body_size), 0) AS b FROM nest_mail WHERE found_at IS NOT NULL').get().b;
  /** 5815: the waiting rows — what MAIL_MAX_ITEMS bounds and the owner sees as „Im Postfach". */
  const waitingCount = () => db.prepare('SELECT COUNT(*) AS n FROM nest_mail WHERE found_at IS NULL').get().n;
  /** Rows and bodies — what counts against the Nest's storage limit. */
  const bytesUsed = () => db.prepare('SELECT COALESCE(SUM(LENGTH(body) + body_size), 0) AS b FROM nest_mail').get().b;
  // 5126: the per-sender share, in memory only (see MAIL_SENDER_MAX_ITEMS).
  const shares = new Map(); // idHex(sender) → { n, bytes }
  const shareOf = new Map(); // mail id → { who, bytes }
  const shareAdd = (id, from, bytes) => {
    const who = idHex(from);
    const sh = shares.get(who) ?? { n: 0, bytes: 0 };
    sh.n++; sh.bytes += bytes;
    shares.set(who, sh);
    shareOf.set(id, { who, bytes });
  };
  const shareDrop = (id) => {
    const o = shareOf.get(id);
    if (!o) return;
    shareOf.delete(id);
    const sh = shares.get(o.who);
    if (!sh) return;
    sh.n--; sh.bytes -= o.bytes;
    if (sh.n <= 0) shares.delete(o.who);
  };
  for (const r of db.prepare('SELECT id, sender, LENGTH(body) AS b FROM nest_mail WHERE sealed = 0').all()) shareAdd(r.id, r.sender, r.b);
  /** 5212: who sent a kept mail — from the row while plain, else only what this run took or sealed (`shareOf`). */
  const senderOf = (id) => shareOf.get(id)?.who ?? null;
  /** A plain row (from before the mail key) still names its sender. */
  const plainSender = (id) => db.prepare('SELECT sender FROM nest_mail WHERE id = ? AND sealed = 0').get(id)?.sender || null;
  /**
   * 5975 (option C, Aras 5975y): a waiting row my devices did not take within
   * MAIL_HOLD_MS is deleted with its body; its outcome `undeliverable` is
   * remembered (and told to its sender when known). Outcomes older than
   * MAIL_OUTCOME_KEEP_MS go. Found items from before (5815) go once the day
   * written at the first run with C has come (5975ah). Answers how many were deleted.
   */
  const expire = (t) => {
    db.prepare('DELETE FROM nest_mail_outcome WHERE at < ?').run(t - MAIL_OUTCOME_KEEP_MS);
    const old = db.prepare('SELECT id, ask_tag, withdraw_tag FROM nest_mail WHERE found_at IS NULL AND (kept_at < ? OR hold_until < ?) ORDER BY seq').all(t - MAIL_HOLD_MS, t);
    let gone = 0;
    for (const r of old) {
      const from = senderOf(r.id) ?? plainSender(r.id);
      if (!db.prepare('DELETE FROM nest_mail WHERE id = ?').run(r.id).changes) continue;
      shareDrop(r.id);
      if (bodiesDir && ID_RE.test(r.id)) dropBody(r.id);
      noteOutcome(r.id, r.ask_tag, 'undeliverable', t, from, r.withdraw_tag);
      gone++;
    }
    if (gone) log(`[nest-mail] ${gone} nicht abgeholte Post nach 7 Tagen gelöscht, Absender erfährt „unzustellbar".`);
    if (t >= foundDropAt()) {
      let found = 0;
      for (const r of db.prepare('SELECT id FROM nest_mail WHERE found_at IS NOT NULL').all()) {
        if (!db.prepare('DELETE FROM nest_mail WHERE id = ?').run(r.id).changes) continue;
        shareDrop(r.id);
        if (bodiesDir && ID_RE.test(r.id)) dropBody(r.id);
        found++;
      }
      if (found) log(`[nest-mail] ${found} alte Fundsachen gelöscht (5975).`);
      gone += found;
    }
    return gone;
  };
  /** 5145: the account's mail key `{ jwk, wrapped }`, or null while no device laid one. */
  const mailKey = () => {
    const r = db.prepare('SELECT jwk, wrapped FROM nest_mail_key WHERE k = 1').get();
    if (!r) return null;
    try { return { jwk: JSON.parse(r.jwk), wrapped: r.wrapped }; } catch { return null; }
  };
  /** The plain copy of everything gone for good: freed pages overwritten, WAL cut, file rebuilt (4307g). */
  const compact = () => {
    try {
      db.pragma('secure_delete = ON');
      db.pragma('wal_checkpoint(TRUNCATE)');
      db.exec('VACUUM');
      db.pragma('wal_checkpoint(TRUNCATE)');
    } catch (err) { log(`[nest-mail] Verdichten fehlgeschlagen: ${err.message}`); }
  };
  if (hadTags) { compact(); log(`[nest-mail] ${hadTags} Absender-Kennzeichen gelöscht.`); }
  let resealing = null;
  /** 5148q: plain rows that do not parse — kept, skipped by `list`. */
  const unreadable = new Set();
  /**
   * 5145: every plain row (and its plain body) sealed to the mail key, the
   * plain copies wiped. One run at a time; a row that fails stays as it was
   * for the next run (the start, the next key read). Answers how many moved.
   */
  const resealPlain = () => {
    resealing ??= (async () => {
      const key = mailKey();
      if (!key) return 0;
      let moved = 0;
      for (const r of db.prepare('SELECT id, sender, body, body_size FROM nest_mail WHERE sealed = 0 ORDER BY seq').all()) {
        try {
          const item = JSON.parse(r.body);
          let size = 0;
          if (r.body_size > 0 && item.body) {
            const plain = bodyPath(r.id);
            const tmp = `${plain}.sealing`;
            const s = await sealFile(plain, tmp, r.body_size);
            if (s.sha !== item.body.sha) { await wipeFile(tmp); throw new Error('body hash'); }
            size = await padFile(tmp, s.sealedSize); // 5672: the disk shows the bucket
            renameSync(tmp, plain);
            item.body = { size: item.body.size, sha: item.body.sha, rest: { key: s.key.toString('base64'), size: s.sealedSize } };
          }
          const sealed = await sealRow(key.jwk, item);
          // 5212: the sender stays in memory (`shareOf`, filled at the start) — the row keeps none.
          db.prepare("UPDATE nest_mail SET body = ?, sender = '', sealed = 1, body_size = ? WHERE id = ? AND sealed = 0")
            .run(sealed, size, r.id);
          moved++;
        } catch (err) {
          log(`[nest-mail] Versiegeln fehlgeschlagen (${r.id}): ${err.message}`);
          noteError('reseal_failed');
        }
      }
      if (moved) { compact(); log(`[nest-mail] ${moved} ältere Post versiegelt.`); }
      return moved;
    })().finally(() => { resealing = null; });
    return resealing;
  };
  let padding = null;
  /**
   * 5672: body files of rows sealed before the padding came get their pad
   * now (random bytes up to the bucket of their sealed size, `body_size` the
   * bucket). The row inside keeps the true sealed size, so the app reads as
   * before. One run at a time; answers how many were padded.
   */
  const padBodies = () => {
    padding ??= (async () => {
      let n = 0;
      for (const r of db.prepare('SELECT id, body_size FROM nest_mail WHERE sealed = 1 AND body_size > 0').all()) {
        if (padBucket(r.body_size) === r.body_size) continue;
        try {
          const size = await padFile(bodyPath(r.id), r.body_size);
          db.prepare('UPDATE nest_mail SET body_size = ? WHERE id = ? AND body_size = ?').run(size, r.id, r.body_size);
          n++;
        } catch (err) {
          log(`[nest-mail] Auffüllen fehlgeschlagen (${r.id}): ${err.message}`);
        }
      }
      if (n) log(`[nest-mail] ${n} ältere Anhänge aufgefüllt.`);
      return n;
    })().finally(() => { padding = null; });
    return padding;
  };
  return {
    mailKey,
    padBodies,
    /**
     * 5145: lays the account's mail key — taken only while none lies here
     * (`'set'`), the same again is `'same'`, another one `'exists'`: the first
     * device's key stays (every device opens it through the rest secret).
     * Then the plain rows from before are sealed.
     */
    setMailKey(key) {
      const had = mailKey();
      if (had) return had.jwk.x === key.jwk.x && had.jwk.y === key.jwk.y && had.wrapped === key.wrapped ? 'same' : 'exists';
      db.prepare('INSERT OR IGNORE INTO nest_mail_key (k, jwk, wrapped, created_at) VALUES (1, ?, ?, ?)').run(JSON.stringify(key.jwk), key.wrapped, now());
      void resealPlain();
      return 'set';
    },
    resealPlain,
    /** How many rows still lie plain. */
    plainCount: () => db.prepare('SELECT COUNT(*) AS n FROM nest_mail WHERE sealed = 0').get().n,
    /** 5145: the key a body coming over the line is sealed to — null while there is none (then it lies plain as before). */
    sealsBodies: () => !!mailKey(),
    /**
     * `true` = newly kept, `false` = already here (the same id again from the
     * same sender), `'taken'` = the id is kept for ANOTHER sender (5125: the
     * id is readable in the inbox frame — whoever sees it first must not throw
     * the real mail away while its sender gets a receipt), `null` = full.
     * 5212: a sealed row names no sender — one this run did not take counts
     * as `'taken'`: no receipt, the sender keeps it and sends again (once my
     * device took the row, it is kept anew; my device drops the double by id). 4353d: `body = { path, size, sha }` — a checked body file, moved
     * into `bodiesDir`; there is no cap on its size here (the line asked the
     * disk before it took a byte). 5145: `body.rest = { key, size }` when the
     * line sealed it as it came (`createFsBodies` with `seal`); with a mail
     * key the row is kept sealed — a body that came plain is refused then
     * (`null`, the sender tries again and it comes sealed).
     */
    async put(item, body = null) {
      const t = now();
      expire(t);
      // 5975: an id with an outcome is not kept again — the sender gets that outcome
      // (`{ outcome }`); the same id from another packet is another sender's (`'taken'`).
      const tag = mailAskTag(item.id, sha256hex(item.inner));
      const done = db.prepare('SELECT tag, outcome FROM nest_mail_outcome WHERE id = ?').get(item.id);
      if (done) return done.tag === tag ? { outcome: done.outcome } : 'taken';
      const known = db.prepare('SELECT sender, sealed FROM nest_mail WHERE id = ?').get(item.id);
      if (known) {
        const same = known.sealed ? senderOf(item.id) === idHex(item.from) : idHex(known.sender) === idHex(item.from);
        return same ? false : 'taken';
      }
      if (waitingCount() >= MAIL_MAX_ITEMS) return null; // full: no receipt, the sender keeps it
      const mine = shares.get(idHex(item.from));
      if (mine && mine.n >= MAIL_SENDER_MAX_ITEMS) return null; // 5126: this sender's share is full
      const key = mailKey();
      if (key && body && !body.rest) return null;
      const kept = body
        ? { ...item, body: body.rest ? { size: body.size, sha: body.sha, rest: { key: body.rest.key.toString('base64'), size: body.rest.size } } : { size: body.size, sha: body.sha } }
        : item;
      const text = key ? await sealRow(key.jwk, kept) : JSON.stringify(kept);
      if (rowBytes() + text.length > MAIL_MAX_BYTES) return null;
      if ((shares.get(idHex(item.from))?.bytes ?? 0) + text.length > MAIL_SENDER_MAX_BYTES) return null;
      // Sealing took a moment: the same id may have come meanwhile.
      if (db.prepare('SELECT 1 FROM nest_mail WHERE id = ?').get(item.id)) return false;
      let bodySize = 0;
      if (body) {
        const to = bodyPath(item.id);
        if (!to) return null;
        // 5672: a sealed body lies padded to its bucket; the row names the true sealed size.
        try { bodySize = body.rest ? await padFile(body.path, body.rest.size) : body.size; } catch { return null; }
        if (db.prepare('SELECT 1 FROM nest_mail WHERE id = ?').get(item.id)) return false;
        renameSync(body.path, to);
      }
      const shortHold = probeHoldMs(item.inner);
      db.prepare('INSERT INTO nest_mail (id, sender, body, kept_at, seq, body_size, sealed, ask_tag, hold_until, withdraw_tag) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .run(item.id, key ? '' : item.from, text, keptAt(t), nextSeq(), bodySize, key ? 1 : 0, tag, shortHold ? t + shortHold : null, mailWithdrawTag(item.id, mailWithdrawKey(item.inner)));
      shareAdd(item.id, item.from, text.length);
      return true;
    },
    /** 4353d: where the body of a kept mail lies — null when it has none. Its size is what lies there (sealed; 5672: padded to its bucket). */
    bodyFile(id) {
      const r = db.prepare('SELECT body_size FROM nest_mail WHERE id = ?').get(String(id));
      return r && r.body_size > 0 ? { path: bodyPath(String(id)), size: r.body_size } : null;
    },
    /**
     * Items after `since` (seq), oldest first. 5145: `sealed: true` (an app
     * that opens them, `?v=2`) = the sealed rows `{ seq, id, sealed }`; without
     * it only the plain rows from before, as ever — an older app never gets
     * what it cannot open, so it never drops it.
     */
    list(since = 0, limit = 200, { sealed = false } = {}) {
      const rows = db.prepare('SELECT seq, id, body FROM nest_mail WHERE seq > ? AND sealed = ? ORDER BY seq LIMIT ?').all(since, sealed ? 1 : 0, limit);
      if (sealed) return rows.map((r) => ({ seq: r.seq, id: r.id, sealed: r.body }));
      // 5148q: a plain row that no longer reads (a damaged disk, a hand edit)
      // is skipped, never thrown away — it may be a contact's mail. It stays
      // in the table and is counted as `unreadable` for the owner's page.
      const out = [];
      for (const r of rows) {
        try { out.push({ seq: r.seq, ...JSON.parse(r.body) }); } catch {
          if (!unreadable.has(r.id)) { unreadable.add(r.id); log(`[nest-mail] Zeile nicht lesbar, bleibt liegen (seq ${r.seq})`); noteError('unreadable'); }
        }
      }
      return out;
    },
    /** 5148q: how many plain rows the list skipped because they do not read. */
    unreadableCount: () => unreadable.size,
    /**
     * 5355: the „Fundsachen" of the Diagnose card — the rows that do not read,
     * kept as they are: their size and when they came, nothing else.
     */
    unreadableRows() {
      const get = db.prepare('SELECT kept_at, LENGTH(body) + body_size AS size FROM nest_mail WHERE id = ?');
      const out = [];
      for (const id of unreadable) {
        const r = get.get(id);
        if (r) out.push({ at: r.kept_at, size: r.size });
        else unreadable.delete(id);
      }
      return out.sort((a, b) => b.at - a.at);
    },
    /** 5975: waiting rows past MAIL_HOLD_MS are deleted and answered undeliverable now (also at every `put`). Answers how many. */
    sweepFound: () => expire(now()),
    /**
     * 5815: every found item for the Diagnose card, newest first — `why`
     * `unreadable` (5148q, a plain row that does not read) or `unassigned`
     * (5815, no device of mine took it in MAIL_KEEP_MS). Size and the day it
     * came only — never an id, a sender or content.
     */
    foundRows() {
      const out = this.unreadableRows().map((r) => ({ ...r, why: 'unreadable' }));
      const get = db.prepare('SELECT id, kept_at, LENGTH(body) + body_size AS size FROM nest_mail WHERE found_at IS NOT NULL ORDER BY kept_at DESC, seq DESC');
      for (const r of get.all()) if (!unreadable.has(r.id)) out.push({ at: r.kept_at, size: r.size, why: 'unassigned' });
      return out.sort((a, b) => b.at - a.at);
    },
    /** 5815: how many found items lie here and what they take. */
    foundState: () => ({ count: db.prepare('SELECT COUNT(*) AS n FROM nest_mail WHERE found_at IS NOT NULL').get().n, bytes: foundBytes() }),
    /** My devices took these: they go. */
    take(ids) {
      const del = db.prepare('DELETE FROM nest_mail WHERE id = ?');
      const tagOf = db.prepare('SELECT ask_tag, withdraw_tag FROM nest_mail WHERE id = ?');
      const t = now();
      let n = 0;
      for (const id of ids) {
        if (typeof id !== 'string') continue;
        // 5975: the sender and tag are read before the row goes — the late receipt needs them.
        const from = senderOf(id) ?? plainSender(id);
        const tags = tagOf.get(id);
        const gone = del.run(id).changes;
        if (gone) shareDrop(id);
        if (gone && bodiesDir && ID_RE.test(id)) dropBody(id);
        if (gone) noteOutcome(id, tags?.ask_tag ?? null, 'ack', t, from, tags?.withdraw_tag ?? null);
        n += gone;
      }
      return n;
    },
    /**
     * 5975: a sender's `nest_mail_ask` — what became of its mail: `held` (it
     * still waits here), `ack` (my device took it), `undeliverable`, or null
     * when the id with this proof is not known (no answer then).
     */
    ask(id, proof) {
      if (typeof id !== 'string' || !ID_RE.test(id) || typeof proof !== 'string' || !SHA_RE.test(proof)) return null;
      expire(now());
      const tag = mailAskTag(id, proof);
      if (db.prepare('SELECT 1 FROM nest_mail WHERE id = ? AND ask_tag = ?').get(id, tag)) return 'held';
      return db.prepare('SELECT outcome FROM nest_mail_outcome WHERE id = ? AND tag = ?').get(id, tag)?.outcome ?? null;
    },
    /**
     * 7218: its sender takes a waiting mail back — deleted with its body, the
     * outcome `withdrawn` remembered. Else what became of it before, or null
     * when the id with this key is not known (no answer then).
     */
    withdraw(id, key) {
      if (typeof id !== 'string' || !ID_RE.test(id) || typeof key !== 'string' || !SHA_RE.test(key)) return null;
      const t = now();
      expire(t);
      const tag = mailWithdrawTag(id, key);
      const row = db.prepare('SELECT ask_tag FROM nest_mail WHERE id = ? AND withdraw_tag = ?').get(id, tag);
      if (!row) return db.prepare('SELECT outcome FROM nest_mail_outcome WHERE id = ? AND withdraw_tag = ?').get(id, tag)?.outcome ?? null;
      db.prepare('DELETE FROM nest_mail WHERE id = ?').run(id);
      shareDrop(id);
      if (bodiesDir) dropBody(id);
      // No `from`: the mailbox answers the withdrawal itself.
      db.prepare('INSERT OR REPLACE INTO nest_mail_outcome (id, tag, outcome, at, withdraw_tag) VALUES (?, ?, ?, ?, ?)').run(id, row.ask_tag ?? null, 'withdrawn', keptAt(t), tag);
      return 'withdrawn';
    },
    /** 5975: the mailbox hears every outcome (`{ id, outcome, from }`, `from` null when not known this run). */
    setOutcomeListener(fn) { onOutcome = typeof fn === 'function' ? fn : () => {}; },
    count: () => db.prepare('SELECT COUNT(*) AS n FROM nest_mail').get().n,
    /** 7434: does this mail still wait for one of my devices? */
    waits: (id) => !!db.prepare('SELECT 1 FROM nest_mail WHERE id = ?').get(String(id)),
    /** 5815: the rows still waiting for my devices (found items not counted). */
    waitingCount,
    /** 4220bo: what the kept mail takes — counts against the Nest's storage limit like the sync store. */
    bytesUsed,
  };
}

/**
 * The mailbox on the Nest's line: joins `inbox:<Nest>` with the line proof on
 * every (re)login, checks and keeps `nest_mail`, answers with `nest_mail_ack`.
 * Returns `{ lineUp(), handle(msg) }` — `handle` is `true` for its own frames.
 * 5673: `inboxClosed` (a child's place) — `nest_mail` is swallowed unkept.
 * 5675: `takesNew()` false (a leaving place) — inbox and line mail are refused, no receipt.
 */
export function createNestMailbox({ line, nestId, identity, mailStore, inboxClosed = false, takesNew = () => true, log = () => {}, onRefuse = () => {}, onKept = () => {} }) {
  // 5355: an inbox mail kept by its sender because this Nest said no — counted for the owner's Diagnose card.
  const refused = (why) => { try { onRefuse(why); } catch { /* the ring is extra */ } };
  // 6291: a NEWLY kept mail (not a double, not an outcome) wakes the owner's devices (nest-mail-wake.js).
  const keptNew = (kept, item) => { if (kept === true) { try { onKept(item); } catch { /* the wake is extra */ } } };
  const inbox = `inbox:${nestId}`;
  // 5975: who sent (in the form its inbox room is named) and who carried a mail
  // this run (`ackTo`), so its later answer reaches both.
  const carriers = new Map(); // mail id → { from, ackTo }
  const CARRIERS_MAX = 5_000;
  /**
   * A sender known only by its bare upper-case hex (the store's memory): its
   * inbox room may be named in either written form — today's lower-case hex
   * (376) or the older `AC-XXXX-…` — so the answer goes to both.
   */
  const roomForms = (hex) => (/^[0-9A-F]{24}$/.test(hex) ? [hex.toLowerCase(), `AC-${hex.match(/.{4}/g).join('-')}`] : [hex]);
  const sendAnswer = async (kind, id, from, ackTo) => {
    if (typeof from !== 'string' || !DEVICE_RE.test(from)) return;
    const answer = await buildMailAnswer({ kind, id, from, nestId, identity });
    // 4220cl: a packet the sender's NEST carried (its devices are off) names
    // that Nest in `ackTo` — the receipt goes there as well, so it can take
    // the order out of the sender's outbox.
    const rooms = [`inbox:${from}`];
    if (typeof ackTo === 'string' && DEVICE_RE.test(ackTo) && idHex(ackTo) !== idHex(from) && idHex(ackTo) !== idHex(nestId)) rooms.push(`inbox:${ackTo}`);
    for (const room of rooms) {
      line.send({ type: 'join', roomId: room });
      line.send({ ...answer, room });
      line.send({ type: 'leave', roomId: room });
    }
  };
  const noteCarrier = (id, from, ackTo) => {
    if (carriers.size >= CARRIERS_MAX) carriers.delete(carriers.keys().next().value);
    carriers.set(id, { from, ackTo: typeof ackTo === 'string' ? ackTo : null });
  };
  /** 5975: the answer to a mail as it was kept — `held` for a sender that knows C, else the old immediate receipt. */
  const answerOf = (kept, hold) => (kept && typeof kept === 'object' ? kept.outcome : hold ? 'held' : 'ack');
  // 5975: a mail's outcome (my device took it / nobody did in 7 days) goes to its
  // sender at once when this run knows who it is; else the sender's ask finds it.
  mailStore.setOutcomeListener?.(({ id, outcome, from }) => {
    const known = carriers.get(id);
    carriers.delete(id);
    const forms = known?.from ? [known.from] : from ? roomForms(from) : [];
    forms.forEach((to, i) => {
      void sendAnswer(outcome, id, to, i === 0 ? known?.ackTo ?? null : null).catch((err) => log(`[nest-mail] Antwort nicht gesendet: ${err.message}`));
    });
  });
  // 5975: one answer per asking sender at most every ASK_GAP_MS (an ask makes the Nest sign).
  const ASK_GAP_MS = 10_000;
  const asked = new Map(); // idHex(from) → last answer (ms)
  const askMay = (from) => {
    const t = Date.now();
    const who = idHex(from);
    if (t - (asked.get(who) ?? 0) < ASK_GAP_MS) return false;
    if (asked.size >= CARRIERS_MAX) asked.clear();
    asked.set(who, t);
    return true;
  };
  return {
    /**
     * 4353d: a transfer of the contact line (`createContactLine`'s
     * `onTransfer`). Kept like an inbox mail, the body moved next to it; the
     * answer's `extra` is the same signed `nest_mail_ack` the inbox gets — it
     * rides back on the line's receipt, which is the sender's „delivered".
     */
    async takeLine({ peerId, head, body, size, sha }) {
      // 5675: a leaving place takes nothing new — the sender keeps it.
      if (!takesNew()) return { ok: false, why: 'leaving' };
      // 4354g: v1 = carried by the author's Nest (sealed to me); v2 = from the author's device.
      let v = 0;
      try { v = JSON.parse(head)?.v; } catch { v = 0; }
      const r = v === 1
        ? await checkCarriedLineMail(head, { nestId, nestPrivateJwk: identity.privateKeyJwk, peerId, size, sha })
        : await checkLineMail(head, { nestId, peerId, size, sha });
      if (!r.ok) { log(`[nest-mail] Leitungspost verworfen: ${r.why}`); return { ok: false, why: r.why }; }
      const kept = await mailStore.put(r.item, r.body ? { path: body.path, size, sha, rest: body.rest ?? null } : null);
      if (kept === null) return { ok: false, why: 'full' };
      if (kept === 'taken') { log('[nest-mail] Leitungspost verworfen: id eines anderen Absenders'); return { ok: false, why: 'id-taken' }; }
      keptNew(kept, r.item);
      // 4354g: a carried mail names its carrier — the later answer (5975) goes there too.
      noteCarrier(r.item.id, r.item.from, v === 1 ? peerId : null);
      return { ok: true, extra: await buildMailAnswer({ kind: answerOf(kept, r.hold), id: r.item.id, from: r.item.from, nestId, identity }) };
    },
    async lineUp() {
      const nonce = line.nonce?.();
      if (!nonce) return;
      try {
        line.send(await buildRoomJoin({ deviceId: nestId, identity, roomId: inbox, nonce }));
      } catch (err) {
        log(`[nest-mail] Postfach nicht erreichbar: ${err.message}`);
      }
    },
    handle(msg) {
      if (msg?.type === 'nest_mail_ask') {
        // 5975: a sender asks what became of its held mail — no body, the proof is
        // its packet's hash. Unknown → no answer; known → the signed answer to its inbox
        // (and to the carrying Nest in `ackTo`, C4).
        if (inboxClosed) return true;
        const { id, from, proof } = msg;
        if (msg.v !== 1 || typeof from !== 'string' || !DEVICE_RE.test(from) || idHex(from) === idHex(nestId)) return true;
        const kind = mailStore.ask(id, proof);
        if (!kind || !askMay(from)) return true;
        // 5975 C4: the sender's Nest that carries the mail (its devices are off) asks
        // in its name and names itself in `ackTo` — the answer goes there too.
        void sendAnswer(kind, id, from, typeof msg.ackTo === 'string' ? msg.ackTo : null).catch((err) => log(`[nest-mail] Antwort nicht gesendet: ${err.message}`));
        return true;
      }
      if (msg?.type === 'nest_mail_withdraw') {
        // 7218: the sender deleted the message — also at a child's place, whose
        // line mail it is: nothing is kept for it. Unknown → no answer.
        const { id, from, key } = msg;
        if (msg.v !== 1 || typeof from !== 'string' || !DEVICE_RE.test(from) || idHex(from) === idHex(nestId)) return true;
        const kind = mailStore.withdraw(id, key);
        if (!kind) return true;
        if (kind === 'withdrawn') { carriers.delete(id); log('[nest-mail] Post vom Absender zurückgenommen.'); }
        void sendAnswer(kind, id, from, null).catch((err) => log(`[nest-mail] Antwort nicht gesendet: ${err.message}`));
        return true;
      }
      if (msg?.type !== 'nest_mail') return false;
      // 5673 (5148p §F6): a child's place takes no inbox mail — only line mail
      // after a knock under a contact's own key. No receipt: the sender keeps
      // it and sends again over the line.
      if (inboxClosed) return true;
      // 5675: a leaving place (read-only until its wipe) — swallowed unkept, no receipt.
      if (!takesNew()) return true;
      void (async () => {
        const r = await checkMail(msg, { nestId, nestPrivateJwk: identity.privateKeyJwk });
        if (!r.ok) { log(`[nest-mail] verworfen: ${r.why}`); return; }
        const kept = await mailStore.put(r.item);
        if (kept === null) { log('[nest-mail] Postfach voll — keine Quittung, der Absender behält es.'); refused('full'); return; }
        // 5125: the id is kept for another sender — no receipt, the sender keeps it and sends again.
        if (kept === 'taken') { log('[nest-mail] verworfen: id eines anderen Absenders — keine Quittung.'); refused('id_taken'); return; }
        keptNew(kept, r.item);
        noteCarrier(r.item.id, r.item.from, msg.ackTo);
        await sendAnswer(answerOf(kept, r.hold), r.item.id, r.item.from, msg.ackTo);
      })().catch((err) => log(`[nest-mail] Fehler: ${err.message}`));
      return true;
    },
  };
}
