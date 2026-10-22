// 3510ct — THE NODE CHECKS WHO SIGNED (card 6.73).
//
// The node takes the house state as a member device takes it (3510cu), so it
// asks the same questions of every signed record. This file holds the base of
// those questions, copied from the app because the daemon runs without its
// build — kept equal to it by tests/house-verify-parity.smoke.mjs, which puts
// the same records through both and wants the same verdict every time:
//
//  * THE ACCOUNT-KEY CHAIN (src/app/lib/account-key-cert.ts): device id →
//    device key (self-certifying) → account key (the device key signed
//    `aregoland-account-key-cert:v1:<key>`) → the payload (signed by the
//    account key). `verifyStoredAccountKeyChain` for records a house keeps,
//    `verifyAccountKeyChain` / `verifyAccountKeyCertificate` for living proofs
//    (they also refuse a retired account key).
//  * THE ACCOUNT-KEY LINEAGE (src/app/lib/account-key-lineage.ts): signed
//    successions old → new key; a key with a known successor is retired. The
//    app keeps the edges per origin (the device that carried them) in local
//    storage; the node keeps them the same way in its database
//    (`node_account_lineage`), with the same caps.
//  * MEMBER DEVICE PROOFS (src/app/lib/space-member-devices.ts): a member's
//    account-signed list of its other devices, each with its own certificate.
//
// Signatures may be raw ECDSA or a passkey assertion (member-bundle.js); a
// succession is raw ECDSA only, as in the app (`verifyData`).

import { isKeySelfCertifying, verifyAnyIdentitySignature } from './member-bundle.js';

const { subtle } = globalThis.crypto;
const KEY_ALGO = { name: 'ECDSA', namedCurve: 'P-256' };
const CERT_DOMAIN = 'aregoland-account-key-cert:v1:';
const SUCCESSION_DOMAIN = 'aregoland-account-key-succession:v1:';
const DEVICES_DOMAIN = 'aregoland-space-member-devices:v2:';
const FUTURE_TOLERANCE_MS = 5 * 60 * 1000;

export const MAX_CARRIED_SUCCESSIONS = 16;
export const EDGES_PER_ORIGIN = 32;
export const MAX_ORIGINS = 1024;
export const MAX_MEMBER_DEVICES = 32;

function canonicalPub(jwk) {
  if (!jwk) return '';
  return JSON.stringify({ kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y });
}

/** Raw ECDSA only — the app's `verifyData` (a passkey form is refused). */
export async function verifyData(publicKeyJwk, signature, data) {
  if (typeof signature !== 'string' || signature.startsWith('WA1:')) return false;
  try {
    const key = await subtle.importKey('jwk', publicKeyJwk, KEY_ALGO, false, ['verify']);
    return await subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key,
      new Uint8Array(Buffer.from(signature, 'base64')), new TextEncoder().encode(data));
  } catch {
    return false;
  }
}

/** The app's fingerprint of a key: its device-id form (hex of 12 bytes of SHA-256 over the raw key). */
export async function accountKeyFingerprint(jwk) {
  if (!canonicalPub(jwk) || !jwk) return '';
  try {
    const key = await subtle.importKey('jwk', { kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y }, KEY_ALGO, true, ['verify']);
    const raw = new Uint8Array(await subtle.exportKey('raw', key));
    const hash = new Uint8Array(await subtle.digest('SHA-256', raw));
    return Buffer.from(hash.slice(0, 12)).toString('hex');
  } catch {
    return '';
  }
}

// ── the account-key chain ───────────────────────────────────────────────────

async function certificateHolds({ deviceId, identityPublicKeyJwk, accountKeyJwk, accountKeyCert }) {
  if (!deviceId || !identityPublicKeyJwk || !accountKeyJwk || !accountKeyCert) return false;
  try {
    if (!(await isKeySelfCertifying(deviceId, identityPublicKeyJwk))) return false;
    return await verifyAnyIdentitySignature(identityPublicKeyJwk, accountKeyCert, CERT_DOMAIN + canonicalPub(accountKeyJwk));
  } catch {
    return false;
  }
}

/** For records a house KEEPS: the chain, without asking whether the key was retired since. */
export async function verifyStoredAccountKeyChain({ senderDeviceId, identityPublicKeyJwk, accountKeyJwk, accountKeyCert, payload, accountSignature }) {
  if (!accountSignature || !accountKeyJwk) return false;
  try {
    if (!(await certificateHolds({ deviceId: senderDeviceId, identityPublicKeyJwk, accountKeyJwk, accountKeyCert }))) return false;
    return await verifyAnyIdentitySignature(accountKeyJwk, accountSignature, payload);
  } catch {
    return false;
  }
}

// ── the lineage ─────────────────────────────────────────────────────────────

function successionCanonical(r) {
  return SUCCESSION_DOMAIN + JSON.stringify({ kind: r.kind, prev: canonicalPub(r.prev), next: canonicalPub(r.next), at: r.at });
}

export function wellFormedSuccession(c) {
  return !!c
    && c.v === 1
    && (c.kind === 'rotate' || c.kind === 'merge')
    && !!c.prev && typeof c.prev === 'object' && typeof c.prev.x === 'string' && typeof c.prev.y === 'string'
    && !!c.next && typeof c.next === 'object' && typeof c.next.x === 'string' && typeof c.next.y === 'string'
    && typeof c.at === 'string'
    && typeof c.prevSig === 'string' && !!c.prevSig
    && typeof c.nextSig === 'string' && !!c.nextSig
    && canonicalPub(c.prev) !== canonicalPub(c.next);
}

export async function verifyAccountKeySuccession(raw) {
  if (!wellFormedSuccession(raw)) return false;
  const canon = successionCanonical(raw);
  return (await verifyData(raw.prev, raw.prevSig, canon)) && (await verifyData(raw.next, raw.nextSig, canon));
}

async function edgeOf(rec) {
  const prev = await accountKeyFingerprint(rec.prev);
  const next = await accountKeyFingerprint(rec.next);
  return prev && next && prev !== next ? [prev, next] : null;
}

const FP_RE = /^[0-9A-Za-z_-]{8,64}$/;

/**
 * The node's lineage store — the app's model: verified edges per origin (the
 * device that carried them), capped, persisted; plus edges proven this run.
 */
export function createLineage(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS node_account_lineage (
    origin TEXT PRIMARY KEY,
    edges  TEXT NOT NULL,
    at     INTEGER NOT NULL
  )`);
  let stored = new Map();
  const sessionOnly = new Map();
  let proven = new Map();
  let successors = new Map();
  for (const row of db.prepare('SELECT origin, edges, at FROM node_account_lineage').all().slice(0, MAX_ORIGINS)) {
    let edges = [];
    try { edges = JSON.parse(row.edges); } catch { edges = []; }
    edges = (Array.isArray(edges) ? edges : [])
      .filter((e) => Array.isArray(e) && e.length === 2 && typeof e[0] === 'string' && typeof e[1] === 'string'
        && FP_RE.test(e[0]) && FP_RE.test(e[1]) && e[0] !== e[1])
      .slice(-EDGES_PER_ORIGIN);
    if (edges.length) stored.set(row.origin, { edges, at: row.at });
  }
  const put = db.prepare('INSERT INTO node_account_lineage (origin, edges, at) VALUES (?, ?, ?) ON CONFLICT(origin) DO UPDATE SET edges = excluded.edges, at = excluded.at');

  const addTo = (map, a, b) => {
    let set = map.get(a);
    if (!set) { set = new Set(); map.set(a, set); }
    if (set.has(b)) return false;
    set.add(b);
    return true;
  };
  function rebuild() {
    successors = new Map();
    for (const part of [...stored.values(), ...sessionOnly.values()]) for (const [p, n] of part.edges) addTo(successors, p, n);
    for (const [p, ns] of proven) for (const n of ns) addTo(successors, p, n);
  }
  rebuild();
  function heldElsewhere(prev, next, part) {
    if (part.edges.some(([a, b]) => a === prev && b !== next)) return true;
    for (const other of [...stored.values(), ...sessionOnly.values()]) {
      if (other === part) continue;
      if (other.edges.some(([a]) => a === prev)) return true;
    }
    return false;
  }
  async function extraEdges(extra) {
    if (!Array.isArray(extra) || extra.length === 0) return [];
    const out = [];
    for (const r of extra.slice(-MAX_CARRIED_SUCCESSIONS)) {
      if (!(await verifyAccountKeySuccession(r))) continue;
      const e = await edgeOf(r);
      if (e) out.push(e);
    }
    return out;
  }

  return {
    /** `absorbAccountKeySuccessions`: verified successions carried by `origin`; returns how many were new. */
    async absorb(raw, origin) {
      if (!Array.isArray(raw) || raw.length === 0 || !origin) return 0;
      const edges = [];
      for (const r of raw.slice(-MAX_CARRIED_SUCCESSIONS)) {
        if (!(await verifyAccountKeySuccession(r))) continue;
        const e = await edgeOf(r);
        if (e) edges.push(e);
      }
      if (!edges.length) return 0;
      let learned = 0;
      if (proven.size > 8192) proven = new Map();
      for (const [prev, next] of edges) {
        if (!successors.get(prev)?.has(next)) learned++;
        addTo(proven, prev, next);
      }
      const persisted = stored.has(origin) || stored.size < MAX_ORIGINS;
      const pot = persisted ? stored : sessionOnly;
      const part = pot.get(origin) ?? { edges: [], at: 0 };
      let changed = false;
      for (const e of edges) {
        if (part.edges.some((x) => x[0] === e[0] && x[1] === e[1])) continue;
        if (part.edges.length >= EDGES_PER_ORIGIN) {
          const idx = part.edges.findIndex(([prev, next]) => heldElsewhere(prev, next, part));
          if (idx < 0) continue;
          part.edges.splice(idx, 1);
        }
        part.edges.push(e);
        changed = true;
      }
      part.at = Date.now();
      pot.set(origin, part);
      rebuild();
      if (changed && persisted) put.run(origin, JSON.stringify(part.edges), part.at);
      return learned;
    },
    /** `isAccountKeyRetired`: has the key a known successor (here, or in the carried `extra`)? */
    async isRetired(jwk, extra) {
      const fp = await accountKeyFingerprint(jwk);
      if (!fp) return false;
      const out = new Set(successors.get(fp) ?? []);
      for (const [a, b] of await extraEdges(extra)) if (a === fp) out.add(b);
      return out.size > 0;
    },
    /** Removal (3510cn): the lineage goes with the node's other keys. */
    wipe() {
      db.exec('DELETE FROM node_account_lineage');
      stored = new Map(); sessionOnly.clear(); proven = new Map(); rebuild();
    },
  };
}

/** `verifyAccountKeyChain`: for a LIVING proof — and the account key must not be retired. */
export async function verifyAccountKeyChain(lineage, params) {
  if (!params.accountKeyJwk || await lineage.isRetired(params.accountKeyJwk)) return false;
  return verifyStoredAccountKeyChain(params);
}

/** `verifyAccountKeyCertificate`: device → account key, the key not retired. */
export async function verifyAccountKeyCertificate(lineage, params) {
  if (!params.accountKeyJwk || await lineage.isRetired(params.accountKeyJwk)) return false;
  return certificateHolds(params);
}

/** `signedWithRetiredKey` (3510cd/ce): a record signed with a key that has a known successor. */
export async function signedWithRetiredKey(lineage, record) {
  const jwk = record?.founder_account_key_jwk;
  if (!jwk) return false;
  try { return await lineage.isRetired(jwk); } catch { return false; }
}

// ── member device proofs ────────────────────────────────────────────────────

function canonicalMemberDevices(spaceId, memberId, devices, issuedAt) {
  const sorted = [...devices]
    .map((d) => ({
      id: d.deviceId,
      key: JSON.stringify({ kty: d.publicKeyJwk?.kty, crv: d.publicKeyJwk?.crv, x: d.publicKeyJwk?.x, y: d.publicKeyJwk?.y }),
      cert: d.accountKeyCert,
    }))
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return DEVICES_DOMAIN + JSON.stringify({ spaceId, memberId, devices: sorted, issuedAt });
}

export async function verifyMemberDevices(lineage, spaceId, memberId, proof, now, extraLineage) {
  if (!proof || !spaceId || !memberId) return false;
  const issued = typeof proof.issuedAt === 'string' ? Date.parse(proof.issuedAt) : NaN;
  if (!issued || Number.isNaN(issued)) return false;
  if (issued > (typeof now === 'number' ? now : Date.now()) + FUTURE_TOLERANCE_MS) return false;
  if (!proof.accountKeyJwk || await lineage.isRetired(proof.accountKeyJwk, extraLineage)) return false;
  if (!Array.isArray(proof.devices)) return false;
  const ids = proof.devices.map((d) => d?.deviceId);
  if (ids.some((id) => typeof id !== 'string' || !id)) return false;
  if (ids.includes(memberId)) return false;
  if (new Set(ids).size !== ids.length) return false;
  if (proof.devices.length > MAX_MEMBER_DEVICES) return false;
  if (!(await verifyAccountKeyChain(lineage, {
    senderDeviceId: memberId,
    identityPublicKeyJwk: proof.identityPublicKeyJwk,
    accountKeyJwk: proof.accountKeyJwk,
    accountKeyCert: proof.accountKeyCert,
    payload: canonicalMemberDevices(spaceId, memberId, proof.devices, proof.issuedAt),
    accountSignature: proof.sig,
  }))) return false;
  for (const d of proof.devices) {
    if (!(await verifyAccountKeyCertificate(lineage, {
      deviceId: d.deviceId,
      identityPublicKeyJwk: d.publicKeyJwk,
      accountKeyJwk: proof.accountKeyJwk,
      accountKeyCert: d.accountKeyCert,
    }))) return false;
  }
  return true;
}

/** `computeBestMemberDevices`: per member the newest valid proof of local + incoming; successions absorbed under `origin`. */
export async function computeBestMemberDevices(lineage, spaceId, localMembers, incomingMembers, now, origin) {
  const best = new Map();
  const batch = [];
  for (const m of [...(localMembers ?? []), ...(incomingMembers ?? [])]) {
    const chain = m?.memberDevices?.accountKeyLineage;
    if (Array.isArray(chain)) batch.push(...chain.slice(-16));
  }
  if (origin) {
    for (const m of incomingMembers ?? []) {
      const chain = m?.memberDevices?.accountKeyLineage;
      if (Array.isArray(chain) && chain.length) await lineage.absorb(chain, origin);
    }
  }
  const consider = async (memberId, proof) => {
    if (!proof || !memberId) return;
    const cur = best.get(memberId);
    if (cur && !(Date.parse(proof.issuedAt) > Date.parse(cur.issuedAt))) return;
    if (!(await verifyMemberDevices(lineage, spaceId, memberId, proof, now, batch))) return;
    best.set(memberId, proof);
  };
  for (const m of localMembers ?? []) await consider(m.deviceId, m.memberDevices);
  for (const m of incomingMembers ?? []) await consider(m.deviceId, m.memberDevices);
  return best;
}
