// The line between a contact's device and my Nest (cover 4353; plan 4332 part 5).
//
// A contact's device reaches my Nest as one of my devices does: over a direct
// line, any size. Who may open such a line is decided by one secret, the
// CONTACT-LINE KEY of this Nest:
//
//   * the Nest makes it once (32 random bytes, b64url) and keeps it in its
//     account store (`contact_line_key`) — a rotation of the account material
//     does not touch it, so the cards my contacts hold stay good;
//   * it names it only to my own devices, inside the sealed answer of
//     GET /nest/mail (`nest.line`, sealed to the account material);
//   * my device puts it on my Nest card, signed by my account key
//     (`nest-card.ts`, `line`), and the card travels to my contacts with my
//     device list over their end-to-end line — never through the server;
//   * the pair room, the knock and the piece seal of the line are derived from
//     it (part 2, `4353c`): a device that does not hold my card cannot name the
//     room nor prove a knock.

import { randomBytes, createHash, createHmac, createCipheriv, createDecipheriv, timingSafeEqual } from 'node:crypto';
import { createReadStream, existsSync, mkdirSync, readdirSync, statSync, writeFileSync, readFileSync, unlinkSync, truncateSync, openSync, writeSync, fsyncSync, closeSync } from 'node:fs';
import { appendFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createNestMesh, buildRoomJoin } from './nest-mesh.js';
import { importPrivateKey, signWithKey } from '../identity.js';
import { deriveDeviceIdFromJwk } from './account-crypto.js';
import { createBodySealer } from './nest-mail-seal.js';

export const CONTACT_LINE_KEY = 'contact_line_key';
/** 32 bytes in b64url without padding. */
export const LINE_KEY_RE = /^[A-Za-z0-9_-]{43}$/;

/** The Nest's contact-line key — made on first use, then always the same. `null` without a store. */
export function contactLineKey(store) {
  if (!store?.get || !store?.set) return null;
  const had = store.get(CONTACT_LINE_KEY);
  if (typeof had === 'string' && LINE_KEY_RE.test(had)) return had;
  const fresh = randomBytes(32).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  store.set(CONTACT_LINE_KEY, fresh);
  return fresh;
}

// ── One key per contact (5146; finding 8 of 5120, Aras Q985) ────────────────
//
// The shared key above is no longer handed to contacts: each contact gets a key
// of its own, so a removed contact loses its line and contacts cannot read each
// other's line traffic.
//
//   * my device names a contact by a REF = b64url(HMAC(<shared key>, contact
//     anchor id))[0..22] — only my devices hold the shared key, so neither the
//     server (which passes the knock) nor anyone else can tie a ref to a person;
//   * it asks this Nest (sealed, POST /nest/line/keys) for the keys of its refs;
//     the Nest makes a fresh random key for a ref it does not know and keeps
//     the register `contact_line_refs` {ref: {key, at}} in the account store;
//     my device names with each call the contact's device ids, so the Nest knows
//     under which key to knock when it brings one of them something — 5293:
//     those ids it keeps in MEMORY only, never on its disk (whoever holds the
//     disk would read every contact's devices, grouped per contact). After a
//     start the Nest names a fresh `lineBoot` in the sealed mail answer, and my
//     device hands the ids again at its next mail round; until then a delivery
//     knocks under the key the device knocked on last (`peers`);
//   * the card my device hands to ONE contact carries only that contact's key
//     (the line part's form is unchanged); the contact's knock names the key's
//     id, kid = b64url(sha256('aregoland/nest-line-kid/v1|' + key))[0..22]
//     (knock v2), and the line of that contact — pair room, knock, seal — is
//     derived from that key alone;
//   * removing (or blocking) a contact = my device drops its ref (POST
//     /nest/line/drop): the Nest forgets the key, the line is closed and no
//     knock under it is taken again; a contact added again gets a fresh key;
//   * once my device says so (`end: true` with its keys call, set when all my
//     devices' paths use the contacts' own keys; `contact_line_registered`) the
//     Nest takes no knock under the shared key any more (CEO 5146c, Q1 A).

export const CONTACT_LINE_REFS = 'contact_line_refs';
export const CONTACT_LINE_REGISTERED = 'contact_line_registered';

// ── 6116bp: refs the disk cannot test ──────────────────────────────────────
//
// A v1 ref is HMAC(shared key, anchor id) — and the shared key lies on this
// disk (`contact_line_key`), so whoever holds the disk and can name an anchor
// id could test whether that person is a contact. A v2 ref is HMAC(ref key,
// anchor id) under a REF KEY my devices derive from the place's rest secret R
// (`nest-card.ts` `lineRefKey`), which this Nest never holds. The keys stay
// on the disk under their refs, so a knock is taken after a start as before.
//   * a keys call with `v: 2` marks every ref it names (`v: 2` in the row) and
//     may MOVE a contact's row from its v1 ref (`moves` {v2 ref: v1 ref}): the
//     key goes along, so the card the contact holds stays good;
//   * the first such call notes `contact_line_refs2_at`; LINE_REFS_V1_KEEP_MS
//     later every row no v2 call named is dropped (an app before 6116bp, or a
//     contact no device lists any more) — whichever v2 call comes after that;
//   * the store gets `secure_delete`, so a moved ref leaves no old page behind.
export const CONTACT_LINE_REFS2_AT = 'contact_line_refs2_at';
/** Unmarked (v1) rows are kept this long after the first v2 call, then dropped. */
export const LINE_REFS_V1_KEEP_MS = 30 * 24 * 60 * 60_000;
/** 16 bytes in b64url without padding. */
export const LINE_REF_RE = /^[A-Za-z0-9_-]{22}$/;
/** At most this many contacts hold a key of this Nest. */
export const MAX_LINE_REFS = 5000;
/** At most this many refs in one request. */
export const LINE_REFS_PER_CALL = 500;
/** At most this many device ids per ref. */
export const LINE_DEVICES_PER_REF = 64;

const newLineKey = () => randomBytes(32).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

// 5293: the device ids per ref, in memory only — per account store, so a
// fresh store (another account, a test) starts empty. `lineBoot` tells my
// devices that this memory began anew.
const heldDevices = new WeakMap();
const boots = new WeakMap();
const DEVICE_HEX_RE = /^[0-9A-F]{8,80}$/;

function held(store) {
  let m = heldDevices.get(store);
  if (!m) { m = new Map(); heldDevices.set(store, m); }
  return m;
}

/** 5293: the id of this Nest's device memory — new at every start; my device hands the ids again when it changes. */
export function lineBoot(store) {
  if (!store || typeof store !== 'object') return null;
  let b = boots.get(store);
  if (!b) { b = randomBytes(12).toString('base64url'); boots.set(store, b); }
  return b;
}

// ── 5673: a child's place — the register only the child's devices open ──────
//
// On a guardian's Nest the host's root reads the disk. The plain register
// would tell it how many contacts the child has, when each came (`at`), and —
// since the shared key lies on the same disk and a ref is HMAC(shared key,
// anchor id) — whether a contact it can name is among them. So a child's
// place (`setChildLine`, index.js) keeps it otherwise:
//   * on disk only `contact_line_vault`: ALWAYS CHILD_LINE_ROWS rows, each
//     b64url(iv ‖ AES-GCM(vault key, {r, k} padded to VAULT_ROW_PLAIN)) — a
//     free row is random bytes of the same length. Every write seals every
//     row anew and shuffles them: the rows say neither how many nor which one
//     is new; no time is kept;
//   * the VAULT KEY (32 bytes, b64url) comes from the child's devices with
//     each keys/drop call (`vault`, POST /nest/line/keys|drop) and lies in
//     MEMORY only, like the 5293 ids. After a start the register is locked
//     until a device hands it again (the mail answer says `lineVault:
//     'locked'`); meanwhile no knock under a contact's key is taken (the
//     contact tries again later). `contact_line_vault_check` (an HMAC under
//     the key) only refuses another key, so a wrong key never overwrites;
//   * the shared key never opens a line here (`lineRegistered` is true): only
//     a contact's own key does — the allow-list of 5148p §F6.
export const CONTACT_LINE_VAULT = 'contact_line_vault';
export const CONTACT_LINE_VAULT_CHECK = 'contact_line_vault_check';
/** A child's register always holds this many rows (free ones are random). */
export const CHILD_LINE_ROWS = 1000;
/** Every row's plain text is padded to this many bytes before sealing. */
const VAULT_ROW_PLAIN = 96;
const VAULT_ROW_SEALED = 12 + VAULT_ROW_PLAIN + 16;
const VAULT_KEY_RE = /^[A-Za-z0-9_-]{43}$/;
/** store → { key: Buffer|null, reg: { ref: key } | null } — only a child's place has one. */
const vaults = new WeakMap();

/** 5673: this store is a child's place — its register goes into the vault. */
export function setChildLine(store) {
  if (!store || typeof store !== 'object') return;
  if (!vaults.has(store)) vaults.set(store, { key: null, reg: null });
  try { store.db?.pragma?.('secure_delete = ON'); } catch { /* none */ }
}
/** 5673: is this a child's place? */
export function isChildLine(store) { return !!store && typeof store === 'object' && vaults.has(store); }
/** 5673: 'open' | 'locked' for a child's place, null for any other. */
export function lineVaultState(store) {
  const v = isChildLine(store) ? vaults.get(store) : null;
  return v ? (v.reg ? 'open' : 'locked') : null;
}
const vaultCheck = (key) => createHmac('sha256', key).update('aregoland/nest-line-vault/v1|check').digest('base64url');
function sealVaultRow(key, ref, lineKey) {
  const plain = Buffer.from(JSON.stringify({ r: ref, k: lineKey }).padEnd(VAULT_ROW_PLAIN, ' '), 'utf8');
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key, iv);
  return Buffer.concat([iv, c.update(plain), c.final(), c.getAuthTag()]).toString('base64url');
}
function openVaultRow(key, row) {
  try {
    const b = Buffer.from(String(row), 'base64url');
    if (b.length !== VAULT_ROW_SEALED) return null;
    const d = createDecipheriv('aes-256-gcm', key, b.subarray(0, 12));
    d.setAuthTag(b.subarray(12 + VAULT_ROW_PLAIN));
    const o = JSON.parse(Buffer.concat([d.update(b.subarray(12, 12 + VAULT_ROW_PLAIN)), d.final()]).toString('utf8'));
    return LINE_REF_RE.test(String(o?.r ?? '')) && LINE_KEY_RE.test(String(o?.k ?? '')) ? o : null;
  } catch { return null; }
}
/** Seals the whole register anew: CHILD_LINE_ROWS rows, shuffled, free ones random. */
function writeVault(store, v) {
  const rows = Object.entries(v.reg).slice(0, CHILD_LINE_ROWS).map(([ref, k]) => sealVaultRow(v.key, ref, k));
  while (rows.length < CHILD_LINE_ROWS) rows.push(randomBytes(VAULT_ROW_SEALED).toString('base64url'));
  for (let i = rows.length - 1; i > 0; i--) {
    const j = randomBytes(4).readUInt32BE(0) % (i + 1);
    [rows[i], rows[j]] = [rows[j], rows[i]];
  }
  store.set(CONTACT_LINE_VAULT, JSON.stringify(rows));
}
/**
 * 5673: a child's device hands the vault key. `'open'` (now or already open
 * with it), `'mismatch'` (another key laid it — nothing changes), `'bad'`.
 * The first key lays the vault; a plain register from before moves in and is
 * wiped from the disk.
 */
export function unlockLineVault(store, keyB64) {
  const v = isChildLine(store) ? vaults.get(store) : null;
  if (!v || typeof keyB64 !== 'string' || !VAULT_KEY_RE.test(keyB64)) return 'bad';
  const key = Buffer.from(keyB64, 'base64url');
  if (key.length !== 32) return 'bad';
  const check = vaultCheck(key);
  const had = store.get(CONTACT_LINE_VAULT_CHECK);
  if (had) {
    const a = Buffer.from(String(had));
    const b = Buffer.from(check);
    if (a.length !== b.length || !timingSafeEqual(a, b)) return 'mismatch';
  }
  if (v.reg && v.key && v.key.equals(key)) return 'open';
  const reg = {};
  let rows = [];
  try { rows = JSON.parse(store.get(CONTACT_LINE_VAULT) || '[]'); } catch { rows = []; }
  if (Array.isArray(rows)) for (const row of rows) { const o = openVaultRow(key, row); if (o) reg[o.r] = o.k; }
  // A plain register from before (a place made before 5673) moves in.
  const plain = plainRegister(store);
  for (const [ref, row] of Object.entries(plain)) if (!reg[ref] && Object.keys(reg).length < CHILD_LINE_ROWS) reg[ref] = row.key;
  v.key = key;
  v.reg = reg;
  if (!had) store.set(CONTACT_LINE_VAULT_CHECK, check);
  if (!had || Object.keys(plain).length || !Array.isArray(rows) || rows.length !== CHILD_LINE_ROWS) writeVault(store, v);
  if (store.get(CONTACT_LINE_REFS)) store.set(CONTACT_LINE_REFS, '');
  return 'open';
}

/** The register on disk `{ref: {key, at}}` — only well-formed rows. 5293: device ids a register from before kept are moved into memory and wiped from the disk. 5673: a child's place reads its open vault (nothing while locked). */
function readRegister(store) {
  const v = isChildLine(store) ? vaults.get(store) : null;
  if (v) {
    const out = {};
    for (const [ref, key] of Object.entries(v.reg ?? {})) out[ref] = { key, at: '' };
    return out;
  }
  return plainRegister(store);
}

/** 5673: a register as the given rows — into the vault at a child's place, else plain. */
function writeRegister(store, reg) {
  const v = isChildLine(store) ? vaults.get(store) : null;
  if (!v) { store.set(CONTACT_LINE_REFS, JSON.stringify(reg)); return; }
  if (!v.reg) return;
  v.reg = Object.fromEntries(Object.entries(reg).map(([ref, row]) => [ref, row.key]));
  writeVault(store, v);
}

function plainRegister(store) {
  let raw = null;
  try { raw = JSON.parse(store?.get?.(CONTACT_LINE_REFS) || '{}'); } catch { raw = null; }
  const out = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  let plain = false;
  const mem = store && typeof store === 'object' ? held(store) : null;
  for (const [ref, row] of Object.entries(raw)) {
    if (!LINE_REF_RE.test(ref) || !row || !LINE_KEY_RE.test(String(row.key ?? ''))) continue;
    if (row.devices !== undefined) {
      plain = true;
      const devices = Array.isArray(row.devices) ? row.devices.filter((d) => typeof d === 'string' && DEVICE_HEX_RE.test(d)).slice(0, LINE_DEVICES_PER_REF) : [];
      if (mem && devices.length && !mem.has(ref)) mem.set(ref, devices);
    }
    out[ref] = { key: row.key, at: String(row.at ?? ''), ...(row.v === 2 ? { v: 2 } : {}) };
  }
  if (plain && store?.set) store.set(CONTACT_LINE_REFS, JSON.stringify(out));
  return out;
}

/** The register `{ref: {key, at, devices}}` — `devices` from memory (5293), never from the disk. */
export function lineRefs(store) {
  const reg = readRegister(store);
  const mem = store && typeof store === 'object' ? held(store) : null;
  const out = {};
  for (const [ref, row] of Object.entries(reg)) out[ref] = { ...row, devices: mem?.get(ref) ?? [] };
  return out;
}

/** The id a knock names for a line key (5146, knock v2). */
export function lineKid(key) {
  return createHash('sha256').update(`aregoland/nest-line-kid/v1|${key}`, 'utf8').digest('base64url').slice(0, 22);
}

/** The ref whose key has this id, or null. */
export function lineRefOfKid(store, kid) {
  if (typeof kid !== 'string' || !LINE_REF_RE.test(kid)) return null;
  for (const [ref, row] of Object.entries(lineRefs(store))) if (lineKid(row.key) === kid) return ref;
  return null;
}

/** The ref whose devices name this device (my device said so), or null. */
export function lineRefOfDevice(store, deviceId) {
  const hex = idHex(deviceId);
  if (!hex) return null;
  for (const [ref, row] of Object.entries(lineRefs(store))) if (row.devices.includes(hex)) return ref;
  return null;
}

/** The key of one ref, or null when the register does not hold it. */
export function lineKeyOf(store, ref) {
  if (typeof ref !== 'string' || !LINE_REF_RE.test(ref)) return null;
  return lineRefs(store)[ref]?.key ?? null;
}

/** Has one of my devices registered its contacts? Then the shared key opens no line. */
export function lineRegistered(store) {
  // 5673: at a child's place the shared key never opens a line.
  if (isChildLine(store)) return true;
  return !!store?.get?.(CONTACT_LINE_REGISTERED);
}

/**
 * The keys of `refs` — a fresh one for a ref not yet known. `{ keys, made, full }`;
 * a ref beyond MAX_LINE_REFS gets no key (`full` counts them). `devices`
 * `{ref: [deviceId]}` = that contact's devices now (replaces the ones before;
 * 5293: kept in memory only).
 * `end` = from now on the shared key opens no line (it stays so).
 * 6116bp: `v2` = the refs are v2 (marked); `moves` {v2 ref: v1 ref} = a row
 * the register holds under its v1 ref moves to the v2 ref with its key.
 */
export function lineKeysFor(store, refs, now = Date.now(), { end = false, devices = null, v2 = false, moves = null } = {}) {
  const keys = {};
  let made = 0;
  let full = 0;
  if (!store?.get || !store?.set || !Array.isArray(refs)) return { keys, made, full };
  // 5673: a child's register stays shut until a device handed the vault key.
  if (lineVaultState(store) === 'locked') return { keys, made, full, locked: true };
  const max = isChildLine(store) ? CHILD_LINE_ROWS : MAX_LINE_REFS;
  const reg = readRegister(store);
  const mem = held(store);
  const at = isChildLine(store) ? '' : new Date(now).toISOString();
  let changed = false;
  if (v2) changed = startRefs2(store, reg, now) || changed;
  for (const ref of refs.slice(0, LINE_REFS_PER_CALL)) {
    if (typeof ref !== 'string' || !LINE_REF_RE.test(ref)) continue;
    const from = v2 && moves && typeof moves === 'object' ? moves[ref] : undefined;
    if (!reg[ref] && typeof from === 'string' && from !== ref && LINE_REF_RE.test(from) && reg[from]) {
      reg[ref] = { key: reg[from].key, at: reg[from].at };
      delete reg[from];
      if (mem.has(from)) { mem.set(ref, mem.get(from)); mem.delete(from); }
      changed = true;
    }
    if (!reg[ref]) {
      if (Object.keys(reg).length >= max) { full++; continue; }
      reg[ref] = { key: newLineKey(), at };
      made++;
    }
    if (v2 && reg[ref].v !== 2 && !isChildLine(store)) { reg[ref] = { ...reg[ref], v: 2 }; changed = true; }
    const named = devices && typeof devices === 'object' ? devices[ref] : undefined;
    if (Array.isArray(named)) {
      const next = [...new Set(named.filter((d) => typeof d === 'string').map(idHex).filter((d) => DEVICE_HEX_RE.test(d)))].slice(0, LINE_DEVICES_PER_REF);
      if (next.length) mem.set(ref, next);
      else mem.delete(ref);
    }
    keys[ref] = reg[ref].key;
  }
  if (made || changed) writeRegister(store, reg);
  if (end && !lineRegistered(store)) store.set(CONTACT_LINE_REGISTERED, at);
  return { keys, made, full };
}

/**
 * 6116bp: the first v2 call notes its time and switches `secure_delete` on;
 * LINE_REFS_V1_KEEP_MS after it, the rows no v2 call marked go (from `reg`).
 * Answers whether `reg` changed. A child's place keeps its rows sealed in the
 * vault: nothing to mark or drop there.
 */
function startRefs2(store, reg, now) {
  if (isChildLine(store)) return false;
  try { store.db?.pragma?.('secure_delete = ON'); } catch { /* none */ }
  const first = Number(store.get(CONTACT_LINE_REFS2_AT));
  if (!Number.isFinite(first) || first <= 0) { store.set(CONTACT_LINE_REFS2_AT, String(now)); return false; }
  if (now - first < LINE_REFS_V1_KEEP_MS) return false;
  const mem = held(store);
  let gone = false;
  for (const [ref, row] of Object.entries(reg)) {
    if (row.v === 2) continue;
    delete reg[ref];
    mem.delete(ref);
    gone = true;
  }
  return gone;
}

/** 6116bp: does this Nest take v2 refs? (named in the mail answer as `lineRefs: 2`) */
export const LINE_REFS_VERSION = 2;

/** Forgets the keys of `refs`. Answers how many were known. */
export function dropLineRefs(store, refs) {
  if (!store?.get || !store?.set || !Array.isArray(refs)) return 0;
  if (lineVaultState(store) === 'locked') return 0;
  const reg = readRegister(store);
  const mem = held(store);
  let n = 0;
  for (const ref of refs.slice(0, LINE_REFS_PER_CALL)) {
    if (typeof ref !== 'string') continue;
    mem.delete(ref);
    if (reg[ref]) { delete reg[ref]; n++; }
  }
  if (n) writeRegister(store, reg);
  return n;
}

// ── The line (4353c) ────────────────────────────────────────────────────────
//
// Everything below is spoken the same in the app (`src/app/lib/nest/nest-contact-line.ts`);
// `tests/nest-contact-line.smoke.mjs` runs the app's half against this one.
//
//   key bytes  = utf8(<line key>)
//   channelId  = b64url(HKDF-SHA256(key bytes, salt '', info 'aregoland-nest-contact-line/v1|channel'))[0..32]
//   pair room  = 'ncl:' + b64url(sha256(`<channelId>|<sorted own|peer>`))[0..32]
//                — the mesh's own form (`nestPairRoom`), so the app's DeviceSyncMesh meets it
//   seal key   = HKDF(…, info '…|seal')  → AES-GCM-256
//   knock key  = HKDF(…, info '…|knock') → HMAC-SHA256
//
// THE KNOCK. Who wants the line sends into the other side's inbox
//   {type:'nest_line_knock', v:1, from, to, jwk, at, proof, sig}
//     data  = `aregoland/nest-line-knock/v1|<to>|<from>|<at>`   (ids bare upper-case hex)
//     proof = HMAC(knock key, data)        — only a holder of my card can make it
//     sig   = from's identity key over `<data>|<proof>`, `from` = fingerprint of `jwk`
// and joins the pair room. The Nest joins the room of a contact ONLY after such
// a knock; the app answers a knock only from a Nest whose card it holds (and
// whose card names exactly that key). A knock older or newer than KNOCK_SKEW_MS
// is not taken.
//
// THE WIRE on the channel: every frame is b64(iv ‖ AES-GCM(seal key, json)),
// with additional data `aregoland/nest-line-frame/v1|<sender>|<receiver>` — the
// server, which passes the room's signaling, can neither read nor forge one, and
// a frame cannot be turned back at its sender. Nothing of it goes over the
// server's relay path (`relay: false`): direct, or over TURN (the relay of
// cover 4333 hands out the TURN credentials, `nest-ice.js`).
//
// ONE TRANSFER = a head (≤ HEAD_MAX_CHARS of text) and a body of any size:
//   sender   {t:'offer', id, size, sha, head}
//   receiver {t:'need', id, from}        — from = bytes it holds already (resume)
//            | {t:'refuse', id, why}      — 'full' (disk), 'size', 'hash', 'form', or the handler's
//            | {t:'done', id, receipt}    — it had it all already
//   sender   {t:'piece', id, at, d}      — at = byte offset, d = b64 of ≤ PIECE_BYTES
//   receiver {t:'ack', id, upto}         — every ACK_EVERY pieces; the sender keeps ≤ WINDOW unacked
//   receiver {t:'done', id, receipt: {at, sig}, extra?}
//     sig = receiver's identity key over
//           `aregoland/nest-line-receipt/v1|<id>|<sha body>|<size>|<sha head>|<sender>|<receiver>|<at>`
// The receipt is checked by the sender against the key it expects for that peer
// (the Nest's key on its card; the contact's key from its knock). `extra` is the
// handler's own answer (e.g. the mailbox's signed receipt, 4353d). There is no
// cap on `size` — only the receiver's disk (`mayTake`).

export const LINE_ROOM_PREFIX = 'ncl:';
export const PIECE_BYTES = 192 * 1024;
export const WINDOW = 8;
export const ACK_EVERY = 4;
export const HEAD_MAX_CHARS = 1024 * 1024;
export const KNOCK_SKEW_MS = 10 * 60_000;
export const REPLY_TIMEOUT_MS = 20_000;
export const IDLE_TIMEOUT_MS = 30_000;
/** After the last piece the receiver hashes the whole body — a large one takes a while. */
export const DONE_TIMEOUT_MS = 5 * 60_000;
/** A knocked peer without traffic for this long is let go (its room left). */
export const PEER_IDLE_MS = 10 * 60_000;
/**
 * 5126: an incoming transfer with no new piece for this long is let go (head
 * out of memory, its space no longer reserved). The `.part` stays on disk, so
 * the sender's next offer resumes from it; one being hashed is never let go.
 */
export const INCOMING_IDLE_MS = 2 * 60_000;
/** 5126: at most this many transfers from one peer are open at once. */
export const MAX_INCOMING_PER_PEER = 8;
/** 5126: what one line link may hold of frames still in pieces (a head + a window of pieces). */
export const LINE_JOINER_MAX_CHARS = 16 * 1024 * 1024;
/** How long `deliver` waits for the channel to open after a knock. */
export const OPEN_WAIT_MS = 45_000;
const ID_RE = /^[A-Za-z0-9_-]{8,80}$/;
const DEVICE_RE = /^[A-Za-z0-9-]{8,80}$/;
const SHA_RE = /^[0-9a-f]{64}$/;

const enc = new TextEncoder();
const dec = new TextDecoder();
const idHex = (id) => (typeof id === 'string' ? id.replace(/^AC-/i, '').replace(/-/g, '').toUpperCase() : '');
const b64url = (bytes) => Buffer.from(bytes).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const sha256hex = (text) => createHash('sha256').update(text, 'utf8').digest('hex');

async function hkdfBits(lineKey, info, bits = 256) {
  const { subtle } = globalThis.crypto;
  const base = await subtle.importKey('raw', enc.encode(lineKey), 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info: enc.encode(`aregoland-nest-contact-line/v1|${info}`) }, base, bits));
}

/** The three things derived from a line key. */
export async function deriveLine(lineKey) {
  const { subtle } = globalThis.crypto;
  const channelId = b64url(await hkdfBits(lineKey, 'channel')).slice(0, 32);
  const sealKey = await subtle.importKey('raw', await hkdfBits(lineKey, 'seal'), { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
  const knockKey = await subtle.importKey('raw', await hkdfBits(lineKey, 'knock'), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
  return { channelId, sealKey, knockKey };
}

export function knockSignedData(to, from, at, kid = null) {
  // 5146: a v2 knock names the id of the key it is made under.
  if (kid) return `aregoland/nest-line-knock/v2|${idHex(to)}|${idHex(from)}|${kid}|${at}`;
  return `aregoland/nest-line-knock/v1|${idHex(to)}|${idHex(from)}|${at}`;
}

export function frameAad(sender, receiver) {
  return `aregoland/nest-line-frame/v1|${idHex(sender)}|${idHex(receiver)}`;
}

export function receiptSignedData({ id, sha, size, headSha, sender, receiver, at }) {
  return `aregoland/nest-line-receipt/v1|${id}|${sha}|${size}|${headSha}|${idHex(sender)}|${idHex(receiver)}|${at}`;
}

async function verifyEc(jwk, sigB64, data) {
  try {
    const { subtle } = globalThis.crypto;
    const key = await subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', x: jwk.x, y: jwk.y }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
    return await subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, Buffer.from(String(sigB64), 'base64'), enc.encode(data));
  } catch {
    return false;
  }
}

/** The knock frame of `from` (this identity) for `to`. 5146: with `kid` (the key's id, `lineKid`), a v2 knock. */
export async function buildKnock({ from, to, identity, knockKey, kid = null, now = Date.now() }) {
  const at = new Date(now).toISOString();
  const data = knockSignedData(to, from, at, kid);
  const proof = Buffer.from(await globalThis.crypto.subtle.sign('HMAC', knockKey, enc.encode(data))).toString('base64');
  const sig = await signWithKey(await importPrivateKey(identity.privateKeyJwk), `${data}|${proof}`);
  const { kty, crv, x, y } = identity.publicKeyJwk;
  return kid
    ? { type: 'nest_line_knock', v: 2, from, to, kid, jwk: { kty, crv, x, y }, at, proof, sig }
    : { type: 'nest_line_knock', v: 1, from, to, jwk: { kty, crv, x, y }, at, proof, sig };
}

/**
 * Checks a knock for `ownId`. v1 under `knockKey` (the shared key's; null = v1 is
 * not taken), 5146 v2 under `knockKeyFor(kid)` (null = no key with that id).
 * `{ ok, from, jwk, kid }` or `{ ok: false, why }`.
 */
export async function checkKnock(msg, { ownId, knockKey = null, knockKeyFor = async () => null, now = Date.now() }) {
  if (!msg || msg.type !== 'nest_line_knock' || (msg.v !== 1 && msg.v !== 2)) return { ok: false, why: 'form' };
  const { from, to, jwk, at, proof, sig } = msg;
  const kid = msg.v === 2 ? msg.kid : null;
  if (msg.v === 2 && (typeof kid !== 'string' || !LINE_REF_RE.test(kid))) return { ok: false, why: 'form' };
  if (typeof from !== 'string' || !DEVICE_RE.test(from) || idHex(from) === idHex(ownId)) return { ok: false, why: 'from' };
  if (typeof to !== 'string' || idHex(to) !== idHex(ownId)) return { ok: false, why: 'to' };
  if (!jwk || jwk.kty !== 'EC' || jwk.crv !== 'P-256' || typeof jwk.x !== 'string' || typeof jwk.y !== 'string') return { ok: false, why: 'jwk' };
  if (typeof at !== 'string' || !Number.isFinite(Date.parse(at)) || Math.abs(now - Date.parse(at)) > KNOCK_SKEW_MS) return { ok: false, why: 'time' };
  if (typeof proof !== 'string' || typeof sig !== 'string') return { ok: false, why: 'form' };
  const key = kid ? await knockKeyFor(kid) : knockKey;
  if (!key) return { ok: false, why: kid ? 'kid' : 'shared' };
  const data = knockSignedData(to, from, at, kid);
  let proven = false;
  try { proven = await globalThis.crypto.subtle.verify('HMAC', key, Buffer.from(proof, 'base64'), enc.encode(data)); } catch { proven = false; }
  if (!proven) return { ok: false, why: 'proof' };
  let derived = null;
  try { derived = await deriveDeviceIdFromJwk(jwk); } catch { derived = null; }
  if (!derived || idHex(derived) !== idHex(from)) return { ok: false, why: 'not-self-certified' };
  if (!(await verifyEc(jwk, sig, `${data}|${proof}`))) return { ok: false, why: 'signature' };
  return { ok: true, from, jwk: { kty: 'EC', crv: 'P-256', x: jwk.x, y: jwk.y }, kid };
}

/** `jwk` when `deviceId` is its fingerprint, else null. */
async function selfCertified(jwk, deviceId) {
  if (!jwk || jwk.kty !== 'EC' || jwk.crv !== 'P-256' || typeof jwk.x !== 'string' || typeof jwk.y !== 'string') return null;
  try { return idHex(await deriveDeviceIdFromJwk(jwk)) === idHex(deviceId) ? jwk : null; } catch { return null; }
}

export async function sealFrame(sealKey, sender, receiver, obj) {
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await globalThis.crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(frameAad(sender, receiver)) }, sealKey, enc.encode(JSON.stringify(obj))));
  const out = new Uint8Array(12 + ct.length);
  out.set(iv, 0);
  out.set(ct, 12);
  return Buffer.from(out).toString('base64');
}

export async function openFrame(sealKey, sender, receiver, raw) {
  try {
    const bytes = Buffer.from(String(raw), 'base64');
    if (bytes.length < 29) return null;
    const plain = await globalThis.crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.subarray(0, 12), additionalData: enc.encode(frameAad(sender, receiver)) }, sealKey, bytes.subarray(12));
    const obj = JSON.parse(dec.decode(plain));
    return obj && typeof obj === 'object' && !Array.isArray(obj) ? obj : null;
  } catch {
    return null;
  }
}

/** A half-finished body nobody came back for in this long is swept (resume ends there). */
export const PART_STALE_MS = 7 * 24 * 60 * 60_000;

/**
 * Bodies on the Nest's disk: `<dir>/<peer>-<id>.part` + `.json` (size, sha,
 * headSha) for resume. On start, what lay untouched for PART_STALE_MS goes.
 *
 * 5145: `seal()` true (the account laid its mail key, `nest-mail.js`) = the
 * body is sealed AS IT COMES (`createBodySealer`, the nest-rest piece format
 * under a fresh key of this one mail): the `.part` holds only sealed pieces,
 * the rest of an unfinished piece waits in memory, and no `.json` names the
 * plain hash. Its key lies only in memory until the mail is kept (inside the
 * sealed row); a transfer broken off resumes from memory, after a restart it
 * starts again at 0. `finish` then answers `rest: { key, size }` too.
 */
export function createFsBodies(dir, { now = () => Date.now(), seal = () => false, hideNames = false } = {}) {
  mkdirSync(dir, { recursive: true });
  try {
    for (const f of readdirSync(dir)) {
      if (!/\.(part|json)$/.test(f)) continue;
      const p = join(dir, f);
      try { if (now() - statSync(p).mtimeMs > PART_STALE_MS) unlinkSync(p); } catch { /* gone */ }
    }
  } catch { /* unreadable: nothing swept */ }
  // 5673: at a child's place a file name never names the contact's device —
  // a hash of (device, mail id), stable for the resume, linking nothing.
  const base = hideNames
    ? (peerId, id) => join(dir, createHash('sha256').update(`aregoland/nest-line-part/v1|${idHex(peerId)}|${id}`, 'utf8').digest('hex').slice(0, 40))
    : (peerId, id) => join(dir, `${idHex(peerId)}-${id}`);
  /** 5145: `<base>` → { meta, sealer } of a body sealed as it comes. */
  const sealing = new Map();
  /** A plain `.part` from before the mail key: overwritten with zeros, not just cut. */
  const zeroPart = (path) => {
    let fd = null;
    try {
      const size = statSync(path).size;
      if (!size) return;
      fd = openSync(path, 'r+');
      const zero = Buffer.alloc(Math.min(size, 1024 * 1024));
      for (let at = 0; at < size; at += zero.length) writeSync(fd, zero, 0, Math.min(zero.length, size - at), at);
      fsyncSync(fd);
    } catch { /* none */ } finally { if (fd !== null) { try { closeSync(fd); } catch { /* closed */ } } }
  };
  return {
    open(peerId, id, meta) {
      const b = base(peerId, id);
      if (seal() && meta.size > 0) {
        const had = sealing.get(b);
        if (had && had.meta.size === meta.size && had.meta.sha === meta.sha && had.meta.headSha === meta.headSha && existsSync(`${b}.part`)) return had.sealer.got();
        sealing.delete(b);
        if (existsSync(`${b}.json`)) { zeroPart(`${b}.part`); try { unlinkSync(`${b}.json`); } catch { /* gone */ } }
        writeFileSync(`${b}.part`, '', { mode: 0o600 });
        sealing.set(b, { meta: { size: meta.size, sha: meta.sha, headSha: meta.headSha }, sealer: createBodySealer(meta.size) });
        return 0;
      }
      sealing.delete(b);
      let had = null;
      try { had = JSON.parse(readFileSync(`${b}.json`, 'utf8')); } catch { had = null; }
      const same = had && had.size === meta.size && had.sha === meta.sha && had.headSha === meta.headSha;
      if (!same || !existsSync(`${b}.part`)) {
        writeFileSync(`${b}.part`, '');
        writeFileSync(`${b}.json`, JSON.stringify(meta));
        return 0;
      }
      const have = statSync(`${b}.part`).size;
      if (have > meta.size) { truncateSync(`${b}.part`, 0); return 0; }
      return have;
    },
    async append(peerId, id, bytes) {
      const b = base(peerId, id);
      const st = sealing.get(b);
      if (!st) { await appendFile(`${b}.part`, bytes); return; }
      const out = st.sealer.push(bytes);
      if (out.length) await appendFile(`${b}.part`, out);
    },
    async finish(peerId, id) {
      const b = base(peerId, id);
      const path = `${b}.part`;
      const st = sealing.get(b);
      if (st) {
        sealing.delete(b);
        // Not whole: a hash nobody signed — the engine refuses it.
        if (!st.sealer.done()) return { sha: '', path };
        return { sha: st.sealer.sha(), path, rest: { key: st.sealer.key, size: st.sealer.sealedSize } };
      }
      const h = createHash('sha256');
      await new Promise((resolve, reject) => {
        createReadStream(path).on('data', (c) => h.update(c)).on('end', resolve).on('error', reject);
      });
      return { sha: h.digest('hex'), path };
    },
    drop(peerId, id) {
      const b = base(peerId, id);
      sealing.delete(b);
      for (const f of [`${b}.part`, `${b}.json`]) { try { unlinkSync(f); } catch { /* gone */ } }
    },
  };
}

/**
 * The transfer engine of one side. `sendRaw(peerId, raw)` puts a sealed frame
 * on the channel (`false` = no open channel); `take(raw, peerId)` gets every
 * frame that came. `peerJwk(peerId)` is the key a receipt of that peer must be
 * signed with. `onTransfer({peerId, id, head, body, size, sha})` decides about a
 * received transfer: `{ ok: true, extra? }` or `{ ok: false, why }`.
 */
export function createLineTransfers({
  me, identity, sealKey, sendRaw, peerJwk, bodies, onTransfer, mayTake = () => true, log = () => {},
  now = () => Date.now(), replyMs = REPLY_TIMEOUT_MS, idleMs = IDLE_TIMEOUT_MS, doneMs = DONE_TIMEOUT_MS,
  incomingIdleMs = INCOMING_IDLE_MS, maxPerPeer = MAX_INCOMING_PER_PEER, onRefuse = () => {},
}) {
  const incoming = new Map(); // `${peer}|${id}` → state
  const doneCache = new Map(); // `${peer}|${id}` → {sha, frame}
  const outgoing = new Map(); // `${peer}|${id}` → { onFrame }
  // 5126: space of offers still asking `mayTake` — two offers at once cannot both pass on the same free space.
  let asking = 0;
  const reservedBytes = () => { let n = asking; for (const st of incoming.values()) n += Math.max(0, st.size - st.got); return n; };
  /** 5126: lets go of transfers idle for `incomingIdleMs` (not one whose last piece is in). */
  const sweepIdle = () => {
    const t = now();
    for (const [key, st] of incoming) {
      if (st.got < st.size && t - st.at > incomingIdleMs) incoming.delete(key);
    }
  };
  const openFrom = (peerId) => { let n = 0; for (const k of incoming.keys()) if (k.startsWith(`${peerId}|`)) n++; return n; };
  let signKey = null;
  const sign = async (data) => {
    signKey ??= await importPrivateKey(identity.privateKeyJwk);
    return signWithKey(signKey, data);
  };
  // 5146: `sealKey` may be `(peerId) => key` — the Nest's side holds one key per contact.
  const keyFor = typeof sealKey === 'function' ? sealKey : () => sealKey;
  const out = async (peerId, obj) => {
    // 5355: every refusal the sender gets is counted for the owner's Diagnose card (its word only).
    if (obj?.t === 'refuse') { try { onRefuse(obj.why); } catch { /* the ring is extra */ } }
    const k = keyFor(peerId);
    return k ? sendRaw(peerId, await sealFrame(k, me, peerId, obj)) : false;
  };

  const finishIncoming = async (peerId, key, st) => {
    const { sha, path, rest } = await bodies.finish(peerId, st.id);
    if (sha !== st.sha) {
      bodies.drop(peerId, st.id);
      incoming.delete(key);
      await out(peerId, { t: 'refuse', id: st.id, why: 'hash' });
      return;
    }
    let verdict;
    try { verdict = await onTransfer({ peerId, id: st.id, head: st.head, body: { path, rest: rest ?? null }, size: st.size, sha }); } catch (err) { verdict = { ok: false, why: 'handler' }; log(`[nest-line] Fehler beim Annehmen: ${err.message}`); }
    bodies.drop(peerId, st.id);
    incoming.delete(key);
    if (!verdict?.ok) { await out(peerId, { t: 'refuse', id: st.id, why: String(verdict?.why ?? 'refused').slice(0, 40) }); return; }
    const at = new Date(now()).toISOString();
    const sig = await sign(receiptSignedData({ id: st.id, sha, size: st.size, headSha: st.headSha, sender: peerId, receiver: me, at }));
    const { kty, crv, x, y } = identity.publicKeyJwk;
    const frame = { t: 'done', id: st.id, receipt: { at, sig, jwk: { kty, crv, x, y } }, ...(verdict.extra ? { extra: verdict.extra } : {}) };
    doneCache.set(key, { sha, frame });
    if (doneCache.size > 500) doneCache.delete(doneCache.keys().next().value);
    await out(peerId, frame);
  };

  const onOffer = async (peerId, m) => {
    const key = `${peerId}|${m.id}`;
    if (!ID_RE.test(String(m.id)) || !Number.isSafeInteger(m.size) || m.size < 0 || !SHA_RE.test(String(m.sha))
      || typeof m.head !== 'string' || m.head.length > HEAD_MAX_CHARS) {
      await out(peerId, { t: 'refuse', id: String(m.id).slice(0, 80), why: 'form' });
      return;
    }
    const cached = doneCache.get(key);
    if (cached && cached.sha === m.sha) { await out(peerId, cached.frame); return; }
    const headSha = sha256hex(m.head);
    // The same transfer offered again (the sender broke off and came back):
    // let the pieces still on their way settle, then go on from there.
    const running = incoming.get(key);
    if (running) {
      await running.chain.catch(() => {});
      if (incoming.get(key) === running && running.sha === m.sha && running.size === m.size && running.headSha === headSha) {
        running.at = now();
        await out(peerId, { t: 'need', id: m.id, from: running.got });
        return;
      }
      incoming.delete(key);
    }
    sweepIdle();
    if (openFrom(peerId) >= maxPerPeer) { await out(peerId, { t: 'refuse', id: m.id, why: 'busy' }); return; }
    // What the half-finished bodies still need counts too — many open transfers cannot overrun the disk together.
    const reserved = reservedBytes();
    asking += m.size;
    let may = false;
    try { may = await mayTake(peerId, m.size, reserved); } finally { asking -= m.size; }
    if (!may) { await out(peerId, { t: 'refuse', id: m.id, why: 'full' }); return; }
    const have = bodies.open(peerId, m.id, { size: m.size, sha: m.sha, headSha });
    const st = { id: m.id, size: m.size, sha: m.sha, head: m.head, headSha, got: have, pieces: 0, at: now(), chain: Promise.resolve() };
    incoming.set(key, st);
    if (have === m.size) { st.chain = st.chain.then(() => finishIncoming(peerId, key, st)); return; }
    await out(peerId, { t: 'need', id: m.id, from: have });
  };

  const onPiece = (peerId, m) => {
    const key = `${peerId}|${m.id}`;
    const st = incoming.get(key);
    if (!st || typeof m.d !== 'string') return;
    st.at = now();
    st.chain = st.chain.then(async () => {
      if (incoming.get(key) !== st) return;
      if (m.at !== st.got) { await out(peerId, { t: 'need', id: st.id, from: st.got }); return; }
      const bytes = Buffer.from(m.d, 'base64');
      if (!bytes.length || bytes.length > PIECE_BYTES || st.got + bytes.length > st.size) {
        bodies.drop(peerId, st.id);
        incoming.delete(key);
        await out(peerId, { t: 'refuse', id: st.id, why: 'size' });
        return;
      }
      await bodies.append(peerId, st.id, bytes);
      st.got += bytes.length;
      st.pieces++;
      st.at = now();
      if (st.got === st.size) { await out(peerId, { t: 'ack', id: st.id, upto: st.got }); await finishIncoming(peerId, key, st); return; }
      if (st.pieces % ACK_EVERY === 0) await out(peerId, { t: 'ack', id: st.id, upto: st.got });
    }).catch((err) => log(`[nest-line] Stück verworfen: ${err.message}`));
  };

  // Frames of one peer are opened in the order they came (decryption is async).
  const order = new Map();
  return {
    take(raw, peerId) {
      const run = (order.get(peerId) ?? Promise.resolve()).then(() => takeOne(raw, peerId)).catch(() => false);
      order.set(peerId, run);
      return run;
    },
    incomingCount: () => { sweepIdle(); return incoming.size; },
    send,
  };

  async function takeOne(raw, peerId) {
    const k = keyFor(peerId);
    const m = k ? await openFrame(k, peerId, me, raw) : null;
    if (!m || typeof m.t !== 'string' || typeof m.id !== 'string') return false;
    if (m.t === 'offer') { void onOffer(peerId, m).catch(() => {}); return true; }
    if (m.t === 'piece') { onPiece(peerId, m); return true; }
    outgoing.get(`${peerId}|${m.id}`)?.onFrame(m);
    return true;
  }

  /**
   * Sends one transfer. `body = { size, sha, read(offset, length) → bytes }`
   * (size 0 for a head alone). `{ ok: true, receipt, extra }` once the peer's
   * signed receipt holds, else `{ ok: false, why }` — the caller tries again
   * later and the peer resumes where it stands.
   */
  async function send(peerId, { id, head, body }) {
    const key = `${peerId}|${id}`;
    if (outgoing.has(key)) return { ok: false, why: 'busy' };
    const headSha = sha256hex(head);
    const size = body?.size ?? 0;
    const sha = body?.sha ?? sha256hex('');
    const inbox = [];
    let wake = null;
    outgoing.set(key, { onFrame: (m) => { inbox.push(m); wake?.(); } });
    const next = (ms) => new Promise((resolve) => {
      if (inbox.length) { resolve(inbox.shift()); return; }
      const t = setTimeout(() => { wake = null; resolve(null); }, ms);
      wake = () => { clearTimeout(t); wake = null; resolve(inbox.shift()); };
    });
    try {
      if (!(await out(peerId, { t: 'offer', id, size, sha, head }))) return { ok: false, why: 'no-line' };
      let m = await next(replyMs);
      let acked = 0;
      let offset = 0;
      // Pieces only after THIS offer's answer: a late ack of an earlier try says nothing yet.
      let started = false;
      for (;;) {
        if (!m) return { ok: false, why: 'timeout' };
        if (m.t === 'refuse') return { ok: false, why: String(m.why ?? 'refused') };
        if (m.t === 'done') {
          const r = m.receipt;
          // The key expected for that peer — or, where none is known (my Nest
          // delivering to a contact's device, 4353f), the receipt's own key, if
          // `peerId` is its fingerprint.
          const jwk = (await peerJwk(peerId)) ?? (await selfCertified(r?.jwk, peerId));
          if (!jwk || !r || typeof r.at !== 'string' || typeof r.sig !== 'string'
            || !(await verifyEc(jwk, r.sig, receiptSignedData({ id, sha, size, headSha, sender: me, receiver: peerId, at: r.at })))) {
            return { ok: false, why: 'receipt' };
          }
          return { ok: true, receipt: r, extra: m.extra ?? null };
        }
        if (m.t === 'need' && Number.isSafeInteger(m.from) && m.from >= 0 && m.from <= size) { offset = m.from; acked = m.from; started = true; }
        if (m.t === 'ack' && started && Number.isSafeInteger(m.upto) && m.upto > acked) acked = m.upto;
        // Pieces up to the window past what the peer confirmed.
        while (started && offset < size && offset - acked < WINDOW * PIECE_BYTES) {
          const len = Math.min(PIECE_BYTES, size - offset);
          const bytes = await body.read(offset, len);
          if (!bytes || bytes.length !== len) return { ok: false, why: 'read' };
          if (!(await out(peerId, { t: 'piece', id, at: offset, d: Buffer.from(bytes).toString('base64') }))) return { ok: false, why: 'no-line' };
          offset += len;
        }
        m = await next(offset >= size && acked >= size ? doneMs : idleMs);
      }
    } finally {
      outgoing.delete(key);
    }
  }
}

/**
 * The contact line on the Nest. `line` = `startNestLine`'s handle; feed it every
 * line frame (`handle`) and call `lineUp()` when the line came online.
 * `onTransfer` decides what a contact handed over (4353d wires the mailbox).
 * `joinInbox`: the mailbox joins `inbox:<Nest>` already; without one, the line
 * joins it itself (the knocks come there).
 */
export function createContactLine({
  line, nestId, identity, store, RTCPeerConnection, iceServers = async () => [], dataDir,
  onTransfer = async () => ({ ok: false, why: 'unknown' }), mayTake = () => true, joinInbox = false, sealBodies = () => false,
  log = () => {}, now = () => Date.now(), peerIdleMs = PEER_IDLE_MS, openWaitMs = OPEN_WAIT_MS, onRefuse = () => {},
}) {
  const lineKey = contactLineKey(store);
  if (!lineKey) return null;
  // 5723: at a child's place every lane and every carry to another Nest goes
  // over our TURN only — root on the guardian's host sees no contact's address.
  const relayOnly = isChildLine(store);
  // 5293: a register from before still holding device ids loses them on the disk now (memory keeps them).
  lineRefs(store);
  // 5146: one LANE per key — '' = the shared key (only until my devices
  // registered their contacts), else a contact's ref. A lane is a mesh of its
  // own (channel and seal from its key); one engine serves all of them, so the
  // disk reservations of 5126 count across every contact.
  const lanes = new Map(); // lane → { d, mesh }
  const peers = new Map(); // peerId → { jwk, at, lane }
  const waiting = new Map(); // peerId → [resolve]
  let engine = null;
  let online = false;
  const sharedOpen = () => !lineRegistered(store);
  const laneKey = (lane) => (lane === '' ? (sharedOpen() ? lineKey : null) : lineKeyOf(store, lane));
  const openLane = async (lane) => {
    const key = laneKey(lane);
    // A ref dropped and given again has a fresh key: the old lane goes first.
    if (lanes.has(lane) && lanes.get(lane).key !== key) { closeLane(lane); syncPeers(); }
    if (!key) return null;
    const had = lanes.get(lane);
    if (had) return had;
    const d = await deriveLine(key);
    const again = lanes.get(lane);
    if (again) return again.key === key ? again : null;
    const l = { d, key, mesh: null };
    l.mesh = createNestMesh({
      line, deviceId: nestId, identity, channelId: d.channelId, RTCPeerConnection, iceServers,
      prefix: LINE_ROOM_PREFIX, relay: false, relayOnly, log, joinerMaxChars: LINE_JOINER_MAX_CHARS,
      onFrame: (raw, peerId) => { if (peers.get(peerId)?.lane !== lane) return; touch(peerId); void engine.take(raw, peerId); },
      onPeerReachable: (peerId) => { if (peers.get(peerId)?.lane !== lane) return; for (const r of waiting.get(peerId) ?? []) r(true); waiting.delete(peerId); },
    });
    lanes.set(lane, l);
    if (online) l.mesh.lineUp();
    return l;
  };
  const closeLane = (lane) => {
    const l = lanes.get(lane);
    if (!l) return;
    l.mesh.close();
    lanes.delete(lane);
    for (const [id, p] of peers) if (p.lane === lane) peers.delete(id);
  };
  /** The lane of a peer, while its key still holds. */
  const laneOf = (peerId) => {
    const p = peers.get(peerId);
    if (!p) return null;
    const l = lanes.get(p.lane);
    return l && laneKey(p.lane) === l.key ? l : null;
  };
  const ready = (async () => {
    engine = createLineTransfers({
      me: nestId, identity, log, now, mayTake, onRefuse,
      sealKey: (peerId) => laneOf(peerId)?.d.sealKey ?? null,
      // 5146: a contact dropped meanwhile hands nothing over any more.
      onTransfer: async (t) => (laneOf(t.peerId) ? onTransfer(t) : { ok: false, why: 'gone' }),
      sendRaw: (peerId, raw) => { touch(peerId); const l = laneOf(peerId); return l ? l.mesh.send(peerId, raw) : false; },
      peerJwk: (peerId) => peers.get(peerId)?.jwk ?? null,
      bodies: createFsBodies(join(dataDir, 'contact-line'), { seal: sealBodies, hideNames: isChildLine(store) }),
    });
    // The shared lane stands from the start while it is open (as before 5146).
    if (sharedOpen()) await openLane('');
    return lanes.get('')?.d ?? null;
  })();
  /** 4354g: lines to contacts' Nests, by their line key — dropped after PEER_IDLE_MS unused. */
  const clients = new Map();
  const touch = (peerId) => { const p = peers.get(peerId); if (p) p.at = now(); };
  const syncPeers = () => {
    for (const [lane, l] of lanes) l.mesh.setPeers([...peers].filter(([, p]) => p.lane === lane).map(([id]) => id));
  };
  /** 5146: lanes whose key is gone (a dropped contact; the shared key once registered) are closed. */
  const sweepLanes = () => {
    let changed = false;
    for (const [lane, l] of [...lanes]) {
      if (laneKey(lane) !== l.key) { closeLane(lane); changed = true; log(`[nest-line] Leitung geschlossen (${lane ? 'Kontakt entfernt' : 'gemeinsamer Schlüssel abgelöst'}).`); }
    }
    return changed;
  };
  const sweep = setInterval(() => {
    let changed = sweepLanes();
    for (const [id, p] of peers) {
      if (now() - p.at > peerIdleMs && !(engine?.incomingCount() > 0)) { peers.delete(id); changed = true; }
    }
    // A contact's lane without peers is let go; the shared one stays while open.
    for (const lane of [...lanes.keys()]) {
      if (lane !== '' && ![...peers.values()].some((p) => p.lane === lane)) { closeLane(lane); }
    }
    if (changed) syncPeers();
    for (const [key, c] of clients) {
      if (now() - c.at > peerIdleMs && !(c.engine?.incomingCount() > 0)) { c.mesh?.close(); clients.delete(key); }
    }
  }, 60_000);
  sweep.unref?.();
  const addPeer = (peerId, jwk, lane) => {
    const had = peers.get(peerId);
    peers.set(peerId, { jwk: jwk ?? had?.jwk ?? null, at: now(), lane });
    if (!had || had.lane !== lane) syncPeers();
  };
  /** 5146: the lane a key id names — the shared key's while it is open, else the ref holding that key. */
  const laneOfKid = (kid) => (sharedOpen() && kid === lineKid(lineKey) ? '' : lineRefOfKid(store, kid));
  const knockKeyFor = async (kid) => { const lane = laneOfKid(kid); return lane === null ? null : (await openLane(lane))?.d.knockKey ?? null; };

  return {
    ready,
    async lineUp() {
      await ready;
      online = true;
      sweepLanes();
      for (const l of lanes.values()) l.mesh.lineUp();
      for (const c of clients.values()) c.mesh?.lineUp();
      if (joinInbox) {
        const nonce = line.nonce?.();
        if (nonce) { try { line.send(await buildRoomJoin({ deviceId: nestId, identity, roomId: `inbox:${nestId}`, nonce })); } catch { /* next login */ } }
      }
    },
    /** A line frame. `true` when it was the contact line's. */
    handle(msg) {
      if (msg?.type === 'nest_line_knock') {
        void (async () => {
          await ready;
          const shared = sharedOpen() ? (await openLane(''))?.d.knockKey ?? null : null;
          const r = await checkKnock(msg, { ownId: nestId, knockKey: shared, knockKeyFor, now: now() });
          if (!r.ok) { log(`[nest-line] Anklopfen verworfen: ${r.why}`); return; }
          const lane = r.kid ? laneOfKid(r.kid) : '';
          if (lane === null) return;
          addPeer(r.from, r.jwk, lane);
        })().catch((err) => log(`[nest-line] Fehler: ${err.message}`));
        return true;
      }
      for (const l of lanes.values()) if (l.mesh.handle(msg)) return true;
      for (const c of clients.values()) if (c.mesh?.handle(msg)) return true;
      return false;
    },
    /**
     * My Nest → a contact's device (part 6): knock in its inbox, then send the
     * transfer once the channel stands. `jwk` = that device's key (the receipt
     * must be signed by it). 5146: `ref` = the contact's ref, its own key opens
     * the line; without one, the lane that device knocked on last, else the
     * ref my device named it under, else the shared one while it is open — and
     * that one once more when a contact's lane did not open (a contact whose
     * card is still the shared one). `{ ok, … }` as the engine answers.
     */
    async deliver(peerId, jwk, transfer, door = null, ref = null) {
      await ready;
      sweepLanes();
      if (ref !== null && (typeof ref !== 'string' || !LINE_REF_RE.test(ref))) return { ok: false, why: 'form' };
      const lane = ref ?? peers.get(peerId)?.lane ?? lineRefOfDevice(store, peerId) ?? '';
      const r = await this.deliverOn(lane, peerId, jwk, transfer, door);
      if (!r.ok && r.why === 'no-line' && lane !== '' && ref === null && sharedOpen()) return this.deliverOn('', peerId, jwk, transfer, door);
      return r;
    },
    async deliverOn(lane, peerId, jwk, transfer, door) {
      const l = await openLane(lane);
      if (!l) return { ok: false, why: lane ? 'ref' : 'shared' };
      addPeer(peerId, jwk, lane);
      const knockOnce = async () => {
        // The shared lane knocks v1 (an app from before 5146 knows no other); a contact's lane v2.
        const knock = await buildKnock({ from: nestId, to: peerId, identity, knockKey: l.d.knockKey, kid: lane ? lineKid(l.key) : null, now: now() });
        const room = `inbox:${peerId}`;
        line.send({ type: 'join', roomId: room });
        // 4896: a door (the owner's device sealed it to that device) rides along, blind.
        line.send({ ...knock, ...(door ? { door } : {}), room });
        line.send({ type: 'leave', roomId: room });
      };
      // 4896: a line that stands still learns the door's author by a knock.
      if (door && l.mesh.reachable().includes(peerId)) { await knockOnce(); await new Promise((r) => setTimeout(r, 500)); }
      if (!l.mesh.reachable().includes(peerId)) {
        await knockOnce();
        const up = await new Promise((resolve) => {
          const list = waiting.get(peerId) ?? [];
          list.push(resolve);
          waiting.set(peerId, list);
          setTimeout(() => resolve(false), openWaitMs).unref?.();
        });
        if (!up && !l.mesh.reachable().includes(peerId)) return { ok: false, why: 'no-line' };
      }
      return engine.send(peerId, transfer);
    },
    /**
     * 4353f: one `nest_carry` frame (what `nest-carrier.js` puts into the
     * inbox — sealed and signed by my own device, never by this Nest) over the
     * line to the target device, with a body of any size when the carried
     * packet is a `nest:body` one. `{ ok: true, ack }` = the target's signed
     * `nest_carry_ack` (the carrier takes it as from the inbox), or `{ ok: false, why }`.
     */
    async deliverCarry(target, frame, body = null, door = null, ref = null) {
      if (frame?.type !== 'nest_carry' || typeof frame.id !== 'string' || !ID_RE.test(frame.id)) return { ok: false, why: 'form' };
      // 4896: `door` = `{ from, jwk, sealed }` of the order, for a target that holds no card of this Nest.
      const okDoor = door && typeof door.from === 'string' && typeof door.sealed === 'string' && door.jwk && typeof door.jwk.x === 'string' ? door : null;
      const r = await this.deliver(target, null, { id: frame.id, head: JSON.stringify(frame), body }, okDoor, ref);
      return r.ok ? { ok: true, ack: r.extra ?? null, receipt: r.receipt } : r;
    },
    /**
     * 4354g: my Nest → a CONTACT'S Nest, on that Nest's own line (its key from
     * the carried order, `carry.nest.line`, which my device took from the
     * contact's Nest card): knock with that key, join its room, send the
     * transfer. That Nest's mailbox takes it as a carried mail (`nest-mail.js`
     * `checkCarriedLineMail`); `{ ok: true, ack }` = its signed `nest_mail_ack`.
     * 5146: the knock is v2, naming the id of that key (`lineKid`).
     */
    async deliverToNest(nest, head, body = null) {
      if (!nest || typeof nest.id !== 'string' || !LINE_KEY_RE.test(String(nest.line ?? ''))) return { ok: false, why: 'form' };
      let c = clients.get(nest.line);
      if (!c) {
        const d = await deriveLine(nest.line);
        c = { d, waiting: [], at: now(), mesh: null, engine: null };
        const client = c;
        client.mesh = createNestMesh({
          line, deviceId: nestId, identity, channelId: d.channelId, RTCPeerConnection, iceServers,
          prefix: LINE_ROOM_PREFIX, relay: false, relayOnly, log, joinerMaxChars: LINE_JOINER_MAX_CHARS,
          onFrame: (raw, peerId) => { client.at = now(); void client.engine.take(raw, peerId); },
          onPeerReachable: () => { for (const r of client.waiting.splice(0)) r(true); },
        });
        client.engine = createLineTransfers({
          me: nestId, identity, sealKey: d.sealKey, log, now,
          // Nothing comes back on someone else's line but answers to my own transfers.
          onTransfer: async () => ({ ok: false, why: 'unknown' }), mayTake: () => false,
          sendRaw: (peerId, raw) => { client.at = now(); return client.mesh.send(peerId, raw); },
          peerJwk: () => null,
          bodies: createFsBodies(join(dataDir, 'contact-line-out')),
        });
        clients.set(nest.line, c);
        if (line.isOnline?.()) client.mesh.lineUp();
      }
      c.at = now();
      c.mesh.setPeers([nest.id]);
      if (!c.mesh.reachable().includes(nest.id)) {
        const knock = await buildKnock({ from: nestId, to: nest.id, identity, knockKey: c.d.knockKey, kid: lineKid(nest.line), now: now() });
        const room = `inbox:${nest.id}`;
        line.send({ type: 'join', roomId: room });
        line.send({ ...knock, room });
        line.send({ type: 'leave', roomId: room });
        const up = await new Promise((resolve) => {
          c.waiting.push(resolve);
          setTimeout(() => resolve(false), openWaitMs).unref?.();
        });
        if (!up && !c.mesh.reachable().includes(nest.id)) return { ok: false, why: 'no-line' };
      }
      let id = '';
      try { id = JSON.parse(head)?.id ?? ''; } catch { id = ''; }
      if (!ID_RE.test(String(id))) return { ok: false, why: 'form' };
      const r = await c.engine.send(nest.id, { id, head, body });
      return r.ok ? { ok: true, ack: r.extra ?? null, receipt: r.receipt } : r;
    },
    peers: () => [...peers.keys()],
    reachable: () => [...lanes.values()].flatMap((l) => l.mesh.reachable()),
    /** 5146: closes at once what dropped refs (or the end of the shared key) left standing. */
    sweepLanes: () => { if (sweepLanes()) syncPeers(); },
    close() { clearInterval(sweep); for (const l of lanes.values()) l.mesh.close(); lanes.clear(); for (const c of clients.values()) c.mesh?.close(); clients.clear(); },
  };
}
