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
// handlers as a packet from the line. Kept items wait for my devices for at
// most MAIL_KEEP_MS; at most MAIL_MAX_ITEMS lie here.

import { createHash } from 'node:crypto';
import { openSealed } from '../wishes-crypto.js';
import { importPrivateKey, signWithKey } from '../identity.js';
import { deriveDeviceIdFromJwk } from './account-crypto.js';
import { buildRoomJoin } from './nest-mesh.js';

// 4220bo: 8 MiB of medium (a file, a moment, an attachment as ONE mail), base64
// in the frame and base64 again in the seal (16/9), plus room — under the
// server's frame cap `WS_FRAME_MAX`, which is sized the same way.
export const MAIL_MAX_SEALED_CHARS = Math.ceil((8 * 1024 * 1024 * 16) / 9) + 128 * 1024;
/** All kept mail together; above it the Nest takes nothing more (no receipt) until my devices took some. */
export const MAIL_MAX_BYTES = 2 * 1024 * 1024 * 1024;
export const MAIL_MAX_ITEMS = 20_000;
export const MAIL_KEEP_MS = 60 * 24 * 60 * 60 * 1000;
const ID_RE = /^[A-Za-z0-9_-]{8,80}$/;
const DEVICE_RE = /^[A-Za-z0-9-]{8,80}$/;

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
  if (!(await verify(jwk, sig, mailSignedData(nestId, from, id, inner)))) return { ok: false, why: 'signature' };
  return {
    ok: true,
    item: {
      id, from, jwk: { kty: 'EC', crv: 'P-256', x: jwk.x, y: jwk.y }, inner, sig,
      to: typeof to === 'string' ? to : '', kind: typeof kind === 'string' ? kind.slice(0, 64) : '',
      at: typeof at === 'string' ? at : '',
    },
  };
}

/** The receipt frame the Nest sends into the sender's inbox. */
export async function buildMailAck({ id, from, nestId, identity, at = new Date().toISOString() }) {
  const key = await importPrivateKey(identity.privateKeyJwk);
  const sig = await signWithKey(key, mailAckSignedData(id, from, nestId, at));
  const { kty, crv, x, y } = identity.publicKeyJwk;
  return { type: 'nest_mail_ack', v: 1, id, nest: nestId, at, jwk: { kty, crv, x, y }, sig };
}

/**
 * The kept items, in the Nest's account database (`store.db`, better-sqlite3).
 * Only this Nest's own devices read them (over its HTTP door, part 5).
 */
export function openMailStore(db, { now = () => Date.now() } = {}) {
  db.exec(`CREATE TABLE IF NOT EXISTS nest_mail (
    id TEXT PRIMARY KEY, sender TEXT NOT NULL, body TEXT NOT NULL, kept_at INTEGER NOT NULL, seq INTEGER NOT NULL
  )`);
  db.exec('CREATE INDEX IF NOT EXISTS nest_mail_seq ON nest_mail (seq)');
  const nextSeq = () => (db.prepare('SELECT MAX(seq) AS m FROM nest_mail').get()?.m ?? 0) + 1;
  const bytesUsed = () => db.prepare('SELECT COALESCE(SUM(LENGTH(body)), 0) AS b FROM nest_mail').get().b;
  return {
    /** `true` = newly kept, `false` = already here (the same id again). */
    put(item) {
      const t = now();
      db.prepare('DELETE FROM nest_mail WHERE kept_at < ?').run(t - MAIL_KEEP_MS);
      if (db.prepare('SELECT 1 FROM nest_mail WHERE id = ?').get(item.id)) return false;
      const count = db.prepare('SELECT COUNT(*) AS n FROM nest_mail').get().n;
      if (count >= MAIL_MAX_ITEMS) return null; // full: no receipt, the sender keeps it
      const body = JSON.stringify(item);
      if (bytesUsed() + body.length > MAIL_MAX_BYTES) return null;
      db.prepare('INSERT INTO nest_mail (id, sender, body, kept_at, seq) VALUES (?, ?, ?, ?, ?)')
        .run(item.id, item.from, body, t, nextSeq());
      return true;
    },
    /** Items after `since` (seq), oldest first. */
    list(since = 0, limit = 200) {
      return db.prepare('SELECT seq, body FROM nest_mail WHERE seq > ? ORDER BY seq LIMIT ?').all(since, limit)
        .map((r) => ({ seq: r.seq, ...JSON.parse(r.body) }));
    },
    /** My devices took these: they go. */
    take(ids) {
      const del = db.prepare('DELETE FROM nest_mail WHERE id = ?');
      let n = 0;
      for (const id of ids) if (typeof id === 'string') n += del.run(id).changes;
      return n;
    },
    count: () => db.prepare('SELECT COUNT(*) AS n FROM nest_mail').get().n,
    /** 4220bo: what the kept mail takes — counts against the Nest's storage limit like the sync store. */
    bytesUsed,
  };
}

/**
 * The mailbox on the Nest's line: joins `inbox:<Nest>` with the line proof on
 * every (re)login, checks and keeps `nest_mail`, answers with `nest_mail_ack`.
 * Returns `{ lineUp(), handle(msg) }` — `handle` is `true` for its own frames.
 */
export function createNestMailbox({ line, nestId, identity, mailStore, log = () => {} }) {
  const inbox = `inbox:${nestId}`;
  const sendAck = async (item, ackTo) => {
    const ack = await buildMailAck({ id: item.id, from: item.from, nestId, identity });
    // 4220cl: a packet the sender's NEST carried (its devices are off) names
    // that Nest in `ackTo` — the receipt goes there as well, so it can take
    // the order out of the sender's outbox.
    const rooms = [`inbox:${item.from}`];
    if (typeof ackTo === 'string' && DEVICE_RE.test(ackTo) && idHex(ackTo) !== idHex(item.from) && idHex(ackTo) !== idHex(nestId)) rooms.push(`inbox:${ackTo}`);
    for (const room of rooms) {
      line.send({ type: 'join', roomId: room });
      line.send({ ...ack, room });
      line.send({ type: 'leave', roomId: room });
    }
  };
  return {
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
      if (msg?.type !== 'nest_mail') return false;
      void (async () => {
        const r = await checkMail(msg, { nestId, nestPrivateJwk: identity.privateKeyJwk });
        if (!r.ok) { log(`[nest-mail] verworfen: ${r.why}`); return; }
        const kept = mailStore.put(r.item);
        if (kept === null) { log('[nest-mail] Postfach voll — keine Quittung, der Absender behält es.'); return; }
        await sendAck(r.item, msg.ackTo);
      })().catch((err) => log(`[nest-mail] Fehler: ${err.message}`));
      return true;
    },
  };
}
