// 3510cn — THE NODE'S OLM ACCOUNT (card 6.73).
//
// A main node of a whole house is going to read the house (3510co–cq): the
// members hand it their channel keys and the house state over 1:1 Olm
// sessions, as they do to each other's devices. This is the node's end:
//
//  * ONE Olm account per node (the core of daemon/olm-core.js), with a
//    fallback key — sessions open on it, Olm v1 without one-time keys like the
//    app. The fallback key turns over weekly; vodozemac keeps the previous one,
//    so a message on it still opens.
//  * SEALED AT REST: account and sessions are stored as vodozemac pickles,
//    encrypted under a key derived from the node's own private key (HKDF-SHA-256
//    over its `d`). On a node set up by the installer that key lies sealed to
//    the machine (3510bp) and reaches the service only in memory — so the
//    pickles on disk are worth nothing without it.
//  * ITS BUNDLE: `{ v:1, node_id, olm:{ identityKey, fallbackKey, sig } }`, `sig`
//    by the node key over `canonicalNodeOlmBundleString`. Members check it only
//    against the node key in the founder-signed house grant (3510am) —
//    src/app/lib/node-olm-bundle.ts — never on the server's word.
//  * WHO MAY OPEN A SESSION: the first (pre-key) message only from the Olm
//    identity key that the sender's own signed bundle carries
//    (daemon/member-bundle.js — the app's rule `decideOlmTrust`); a key bound
//    before keeps counting for later pre-key messages. No first use on trust.
//  * 3510cy: it also WRITES to member devices (`encrypt`), on their sessions or
//    on a new outbound one from their checked bundle (house-state.js `olmKeys`).
//  * Removal (Aras 3510bf): `wipe()` deletes the account and every session —
//    keys only; daemon/revocation.js calls it.

import { loadOlmCore, OLM_NORMAL, OLM_PRE_KEY } from './olm-core.js';
import { memberOlmIdentityKey } from './member-bundle.js';
import { importPrivateKey, signWithKey } from './identity.js';

export const FALLBACK_ROTATE_MS = 7 * 24 * 60 * 60 * 1000;
export const SESSIONS_KEPT = 5;
const PICKLE_INFO = 'aregoland/node/olm-pickle/v1';

export class OlmUntrustedError extends Error {
  constructor(peer) { super(`olm_untrusted ${peer}`); this.name = 'OlmUntrustedError'; this.peer = peer; }
}
export class OlmStaleKeyError extends Error {
  constructor(peer) { super(`olm_stale_key ${peer}`); this.name = 'OlmStaleKeyError'; this.peer = peer; }
}
export class OlmNoSessionError extends Error {
  constructor(peer) { super(`olm_no_session ${peer}`); this.name = 'OlmNoSessionError'; this.peer = peer; }
}

/** What the node key signs for its bundle (mirror: src/app/lib/node-olm-bundle.ts). */
export function canonicalNodeOlmBundleString(nodeId, identityKey, fallbackKey) {
  return [nodeId, 'node-olm-bundle:v1', identityKey, fallbackKey].join(':');
}

/** The 32-byte pickle key: HKDF-SHA-256 over the node's private scalar. */
export async function pickleKeyFor(privateKeyJwk, nodeId) {
  const d = Buffer.from(String(privateKeyJwk?.d ?? ''), 'base64url');
  if (d.length !== 32) throw new Error('node_key_without_d');
  const ikm = await globalThis.crypto.subtle.importKey('raw', d, { name: 'HKDF' }, false, ['deriveBits']);
  const bits = await globalThis.crypto.subtle.deriveBits(
    { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info: new TextEncoder().encode(`${PICKLE_INFO}|${nodeId}`) },
    ikm, 256,
  );
  return new Uint8Array(bits);
}

export function ensureNodeOlmTables(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS node_olm (
      key   TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS node_olm_sessions (
      peer         TEXT PRIMARY KEY,
      identity_key TEXT NOT NULL,
      pickles      TEXT NOT NULL,
      updated_at   INTEGER NOT NULL
    );
  `);
}

/**
 * The node's Olm side. `db` is the daemon's SQLite handle, `identity` its key
 * pair (identity.js), `nodeId` its id from the pairing.
 */
export async function createNodeOlm({ db, identity, nodeId, now = () => Date.now(), log = () => {} }) {
  const core = await loadOlmCore();
  ensureNodeOlmTables(db);
  const pickleKey = await pickleKeyFor(identity.privateKeyJwk, nodeId);
  const getVal = db.prepare('SELECT value FROM node_olm WHERE key = ?');
  const putVal = db.prepare('INSERT INTO node_olm (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
  const getPeer = db.prepare('SELECT identity_key, pickles FROM node_olm_sessions WHERE peer = ?');
  const putPeer = db.prepare(`INSERT INTO node_olm_sessions (peer, identity_key, pickles, updated_at) VALUES (?, ?, ?, ?)
    ON CONFLICT(peer) DO UPDATE SET identity_key = excluded.identity_key, pickles = excluded.pickles, updated_at = excluded.updated_at`);
  const delPeer = db.prepare('DELETE FROM node_olm_sessions WHERE peer = ?');

  let account;
  const stored = getVal.get('account');
  if (stored) {
    // A pickle that does not open is not replaced quietly: the house knows this
    // node by its keys, a fresh account would be a silent identity change.
    account = core.OlmAccount.fromPickle(stored.value, pickleKey);
  } else {
    account = new core.OlmAccount();
    account.generateFallbackKey();
    putVal.run('account', account.pickle(pickleKey));
    putVal.run('fallback_at', String(now()));
    log('[olm] Olm-Konto des Knotens angelegt');
  }
  const saveAccount = () => putVal.run('account', account.pickle(pickleKey));
  let signKey = null;

  // One operation per peer at a time (pickles read, changed, written back).
  const chains = new Map();
  function serial(peer, fn) {
    const prev = chains.get(peer) ?? Promise.resolve();
    const run = prev.then(fn, fn);
    chains.set(peer, run.catch(() => {}));
    return run;
  }

  function loadSessions(peer) {
    const row = getPeer.get(peer);
    if (!row) return { bound: null, sessions: [] };
    const sessions = [];
    for (const p of JSON.parse(row.pickles)) {
      try { sessions.push(core.OlmSession.fromPickle(p, pickleKey)); } catch { /* unreadable: dropped at the next save */ }
    }
    return { bound: row.identity_key, sessions };
  }
  function saveSessions(peer, bound, sessions) {
    const kept = sessions.slice(0, SESSIONS_KEPT);
    for (const s of sessions.slice(SESSIONS_KEPT)) s.free();
    putPeer.run(peer, bound, JSON.stringify(kept.map((s) => s.pickle(pickleKey))), now());
    for (const s of kept) s.free();
  }

  return {
    nodeId,
    identityKey: () => account.curve25519Key(),
    fallbackKey: () => account.fallbackKey() ?? null,

    /** Turns the fallback key over when a week has passed; true when it did. */
    rotateIfDue() {
      const at = Number(getVal.get('fallback_at')?.value ?? 0);
      if (now() - at < FALLBACK_ROTATE_MS) return false;
      account.generateFallbackKey();
      saveAccount();
      putVal.run('fallback_at', String(now()));
      log('[olm] Fallback-Schlüssel erneuert');
      return true;
    },

    /** The node's signed bundle, for the server and through it the members. */
    async bundle() {
      signKey ??= await importPrivateKey(identity.privateKeyJwk);
      const identityKey = account.curve25519Key();
      const fallbackKey = account.fallbackKey();
      if (!fallbackKey) throw new Error('olm_no_fallback_key');
      const sig = await signWithKey(signKey, canonicalNodeOlmBundleString(nodeId, identityKey, fallbackKey));
      return { v: 1, node_id: nodeId, olm: { identityKey, fallbackKey, sig } };
    },

    /**
     * Opens a member's message. `sender` is the device id the server proved;
     * a pre-key message also needs that device's key and bundle (they travel
     * with it). Returns the plaintext bytes.
     */
    decrypt({ sender, type, body, senderPublicKeyJwk = null, senderBundle = null }) {
      return serial(sender, async () => {
        const { bound, sessions } = loadSessions(sender);
        const bytes = body instanceof Uint8Array ? body : new Uint8Array(body);
        if (type === OLM_NORMAL) {
          for (let i = 0; i < sessions.length; i++) {
            let plain;
            try { plain = sessions[i].decrypt(OLM_NORMAL, bytes); } catch { continue; }
            if (i > 0) sessions.unshift(...sessions.splice(i, 1));
            saveSessions(sender, bound, sessions);
            return plain;
          }
          for (const s of sessions) s.free();
          throw new OlmNoSessionError(sender);
        }
        if (type !== OLM_PRE_KEY) { for (const s of sessions) s.free(); throw new Error(`olm_message_type ${type}`); }
        for (let i = 0; i < sessions.length; i++) {
          if (!sessions[i].matchesPreKey(bytes)) continue;
          const plain = sessions[i].decrypt(OLM_PRE_KEY, bytes);
          if (i > 0) sessions.unshift(...sessions.splice(i, 1));
          saveSessions(sender, bound, sessions);
          return plain;
        }
        const senderKey = core.preKeyIdentityKey(bytes);
        const bundleKey = senderBundle && senderPublicKeyJwk
          ? await memberOlmIdentityKey(sender, senderPublicKeyJwk, senderBundle)
          : null;
        const trusted = bundleKey ? senderKey === bundleKey : (bound ? senderKey === bound : false);
        if (!trusted) { for (const s of sessions) s.free(); throw new OlmUntrustedError(sender); }
        let inbound;
        try {
          inbound = account.createInboundSession(senderKey, bytes);
        } catch (err) {
          for (const s of sessions) s.free();
          if (/one-time key/i.test(String(err?.message ?? err))) throw new OlmStaleKeyError(sender);
          throw err;
        }
        const plain = inbound.plaintext;
        const session = inbound.takeSession();
        inbound.free();
        if (!session) { for (const s of sessions) s.free(); throw new Error('olm_inbound_without_session'); }
        // A new identity key for this device re-anchors it: the old sessions go.
        const keep = bound && bound !== senderKey ? (sessions.forEach((s) => s.free()), []) : sessions;
        saveSessions(sender, senderKey, [session, ...keep]);
        saveAccount();
        return plain;
      });
    },

    /**
     * 3510cy: seals for a member device — on its newest session, or on a new
     * outbound one from `keys` (its Olm keys out of its checked bundle in the
     * house state). Keys naming another identity key than the one bound
     * re-anchor the device (its old sessions go). Returns { type, body }.
     */
    encrypt(peer, plaintext, keys = null) {
      return serial(peer, async () => {
        let { bound, sessions } = loadSessions(peer);
        if (keys && bound && bound !== keys.identityKey) { for (const x of sessions) x.free(); sessions = []; }
        if (keys) bound = keys.identityKey;
        if (sessions.length === 0) {
          if (!keys) throw new OlmNoSessionError(peer);
          sessions.unshift(account.createOutboundSession(keys.identityKey, keys.fallbackKey));
        }
        const out = sessions[0].encrypt(plaintext instanceof Uint8Array ? plaintext : new TextEncoder().encode(String(plaintext)));
        const result = { type: out.messageType, body: new Uint8Array(out.body) };
        out.free();
        saveSessions(peer, bound, sessions);
        return result;
      });
    },

    /** Drops what the node holds for one device (it left the house, or re-anchored). */
    dropPeer(peer) { delPeer.run(peer); },

    /** Removal (3510bf): every Olm key of this node goes — account and sessions. */
    wipe() {
      db.exec('DELETE FROM node_olm_sessions; DELETE FROM node_olm;');
      try { account.free(); } catch {}
    },
  };
}
