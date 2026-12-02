// Opening and claiming a guest place (5670, plan 5593c task 3 of 6).
//
// The owner's device asks its Nest (owner door, byte-server.js POST
// /nest/places) to open a place for a contact. The Nest makes, under
// `places/<id>/`:
//  - the place's OWN device identity (identity.json) — never the owner's;
//  - its tag (what the guest's app sends in `X-Nest-Place`);
//  - a one-time claim secret, good for CLAIM_TTL_MS. Kept only as the key
//    derived from it (`place_claim_key`), so the claim itself is never on disk.
// and a row `invited` in the owner's registry (places.js). The owner's app
// hands {tag, claim, deviceId, keyHalf} to the guest sealed end to end.
//
// The guest's app claims it (POST /nest/place/claim, X-Nest-Place: tag, the
// body sealed with the claim's key — the claim never travels in clear):
//   { nest_key, nest_auth, eudi_hash, storage_proof }
// nest_key/nest_auth are derived from the GUEST's account secret (4307g, never
// the secret); storage_proof is the claiming guest device's voucher over
// `<its id>identity_link_storage<place id><hash><ts>` (5670b). The place links
// its OWN identity at our server as a storage device under the GUEST's
// eudi_hash — our server sees one more storage device of the guest's account
// and never a link between the guest's and the owner's accounts. Then it is
// `active` and starts like any place (index.js startPlace): its own line,
// mesh, mailbox, contact line and carrier.
//
// The owner may withdraw an invitation not yet claimed; an expired one goes by
// itself (sweep).
//
// 5675 (Aras 5593f): removing an ACTIVE place — by the owner's DELETE, or by
// lowering guests_max below the places there (`trim`) — starts its leaving
// (places.js): 30 days read-only with a notice to the guest's devices
// (`onLeaving`, index.js wakes them), then the sweep wipes it. The wipe stops
// the place (`onStop`), keeps only what the unlink needs (identity.json and
// leave.json: the guest's eudi_hash and the place's device id), drops the
// registry row (the share is free) and lets the place's own identity unlink
// itself at our server (account-pairing.js unlinkStorageSelf). Only then the
// folder goes; an unlink the server did not take is tried again each sweep.

import { join } from 'node:path';
import { existsSync, rmSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { loadOrCreateIdentity } from '../identity.js';
import { openNestStore } from './account-store.js';
import { deriveDeviceIdFromJwk, nestKeyHalf, storageProofOf } from './account-crypto.js';
import { deriveNestByteMaterial, materialFromWire } from './nest-byte-crypto.js';
import { linkAsStorageDevice, unlinkStorageSelf } from './account-pairing.js';

/** How long an invitation can be claimed — 7 days (5736), as long as the
 *  invitation may lie unread in the guest's mailbox before it is delivered. */
export const CLAIM_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const EUDI_HASH_RE = /^[A-Za-z0-9+/=_.:-]{8,256}$/;
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
/** 5675: what a wiped place keeps until its identity is unlinked at our server. */
const LEAVE_FILE = 'leave.json';
const KEEP_AT_WIPE = new Set(['identity.json', LEAVE_FILE]);

const b64url = (n) => randomBytes(n).toString('base64url');

/**
 * `registry` (places.js), `splitLimit()` → the limit the shares split,
 * `onClaimed({ id, dir, tag })` starts the claimed place. `hostable` false
 * (an S3 backend) opens none.
 * `link` is the storage link at our server (tests put their own), `unlink`
 * the place's own unlink at its wipe (5675).
 * 5675: `onLeaving({ id, until })` — a place started leaving (index.js wakes
 * its devices); `onStop(id)` — stop a running place before its wipe.
 */
export function createPlaceDoors({ dataDir, registry, splitLimit, serverUrl, deviceName = '', hostable = true, onClaimed = async () => {}, onLeaving = () => {}, onStop = async () => {}, link = linkAsStorageDevice, unlink = unlinkStorageSelf, now = () => Date.now(), log = () => {} }) {
  const root = join(dataDir, 'places');
  /** tag → { id, dir, tag, identity, deviceId, store, key, until, taking } — invitations not yet claimed. */
  const pending = new Map();

  function forget(entry, { wipe }) {
    pending.delete(entry.tag);
    try { entry.store.close(); } catch { /* egal */ }
    if (wipe) rmSync(entry.dir, { recursive: true, force: true });
  }

  /** 5675: starts an active place's leaving; tells index.js the first time. */
  function leave(row) {
    const was = row.leavingUntil;
    const r = registry.leave(row.id);
    if (!r.ok) return r;
    if (was == null) {
      log(`[nest-place] Gast-Platz ${row.id} wird entfernt — nur noch lesbar bis ${new Date(r.until).toISOString()}.`);
      try { onLeaving({ id: row.id, until: r.until }); } catch (err) { log(`[nest-place] Hinweis an ${row.id}: ${err.message}`); }
    }
    return { ok: true, until: r.until };
  }

  /**
   * 5675: the wipe of a place whose end has come. Stops it, keeps only what
   * the unlink needs, frees its row, then unlinks (`tryUnlink`).
   */
  async function wipe(row) {
    const dir = join(root, row.id);
    try { await onStop(row.id); } catch (err) { log(`[nest-place] Gast-Platz ${row.id} nicht anhaltbar: ${err.message}`); return; }
    const leaveFile = join(dir, LEAVE_FILE);
    if (existsSync(join(dir, 'nest.db')) && !existsSync(leaveFile)) {
      const store = openNestStore(dir);
      let acct = null;
      try { acct = store.loadAccount(); } finally { store.close(); }
      if (acct?.eudiHash && acct?.deviceId) {
        writeFileSync(leaveFile, JSON.stringify({ eudiHash: acct.eudiHash, deviceId: acct.deviceId }), { mode: 0o600 });
      }
    }
    if (existsSync(dir)) {
      for (const name of readdirSync(dir)) {
        if (!KEEP_AT_WIPE.has(name)) rmSync(join(dir, name), { recursive: true, force: true });
      }
    }
    registry.remove(row.id);
    log(`[nest-place] Gast-Platz ${row.id} nach 30 Tagen gelöscht.`);
    await tryUnlink(row.id);
  }

  /** 5675: a wiped place's identity unlinks itself; then its folder goes. Again next sweep if refused. */
  async function tryUnlink(id) {
    const dir = join(root, id);
    const leaveFile = join(dir, LEAVE_FILE);
    if (!existsSync(leaveFile) || !existsSync(join(dir, 'identity.json'))) {
      rmSync(dir, { recursive: true, force: true });
      return true;
    }
    try {
      const { eudiHash, deviceId } = JSON.parse(readFileSync(leaveFile, 'utf8'));
      const identity = await loadOrCreateIdentity(dir, { fromCredentials: false });
      await unlink({ serverUrl, eudiHash, identity, deviceId, log });
    } catch (err) {
      log(`[nest-place] Gast-Platz ${id}: Abmelden beim Server noch offen (${err.message}) — nächste Runde.`);
      return false;
    }
    rmSync(dir, { recursive: true, force: true });
    log(`[nest-place] Gast-Platz ${id}: Identität beim Server abgemeldet, Ordner entfernt.`);
    return true;
  }

  let wiping = false;

  async function loadEntry(id, dir) {
    const store = openNestStore(dir);
    const tag = store.get('place_tag');
    const keyB64 = store.get('place_claim_key');
    const until = Number(store.get('place_claim_until'));
    if (!tag || !keyB64 || store.isPaired()) { store.close(); return null; }
    const identity = await loadOrCreateIdentity(dir, { fromCredentials: false });
    const deviceId = await deriveDeviceIdFromJwk(identity.publicKeyJwk);
    return { id, dir, tag, identity, deviceId, store, key: Buffer.from(keyB64, 'base64'), until, taking: false };
  }

  return {
    /** The invitations of the registry still `invited` (at start). */
    async loadPending() {
      for (const p of registry.list().filter((r) => r.state === 'invited')) {
        const dir = join(root, p.id);
        if (!existsSync(join(dir, 'nest.db'))) continue;
        try {
          const e = await loadEntry(p.id, dir);
          if (e) pending.set(e.tag, e);
        } catch (err) { log(`[nest-place] Einladung ${p.id} nicht lesbar: ${err.message}`); }
      }
    },

    /** A pending invitation by its tag, or null. */
    pendingByTag(tag) { return pending.get(tag) ?? null; },

    /**
     * Opens a place. `{ name, child?, share? }` → `{ ok, place: { id, tag,
     * claim, deviceId, publicKeyJwk, keyHalf, share, until } }` or
     * `{ ok: false, error }` (the registry's: full, no_limit, over_limit, bad_request).
     */
    async open({ name, child = false, share = null } = {}) {
      if (share != null && !Number.isSafeInteger(share)) return { ok: false, error: 'bad_request' };
      // A guest place keeps its objects in its own folder — not on one shared S3 bucket.
      if (!hostable) return { ok: false, error: 'no_own_disk' };
      const id = b64url(12);
      const added = registry.add({ id, name: typeof name === 'string' ? name : '', child: child === true, share, limit: await splitLimit() });
      if (!added.ok) return added;
      const dir = join(root, id);
      let store = null;
      try {
        const identity = await loadOrCreateIdentity(dir, { fromCredentials: false });
        const deviceId = await deriveDeviceIdFromJwk(identity.publicKeyJwk);
        const tag = b64url(18);
        const claim = b64url(32);
        const { key } = deriveNestByteMaterial(claim);
        const until = now() + CLAIM_TTL_MS;
        store = openNestStore(dir);
        store.set('place_tag', tag);
        store.set('place_claim_key', key.toString('base64'));
        store.set('place_claim_until', String(until));
        pending.set(tag, { id, dir, tag, identity, deviceId, store, key, until, taking: false });
        const publicKeyJwk = { kty: identity.publicKeyJwk.kty, crv: identity.publicKeyJwk.crv, x: identity.publicKeyJwk.x, y: identity.publicKeyJwk.y };
        // The key half binds the place's key to its tag, as Code S does for a Nest (2949al).
        const keyHalf = await nestKeyHalf(publicKeyJwk, tag.slice(0, 6));
        log(`[nest-place] Gast-Platz ${id} geöffnet (Einladung bis ${new Date(until).toISOString()}).`);
        return { ok: true, place: { id, tag, claim, deviceId, publicKeyJwk, keyHalf, share: added.place.share, until } };
      } catch (err) {
        try { store?.close(); } catch { /* egal */ }
        registry.remove(id);
        rmSync(dir, { recursive: true, force: true });
        log(`[nest-place] Gast-Platz nicht anlegbar: ${err.message}`);
        return { ok: false, error: 'open_failed' };
      }
    },

    /**
     * 5675: the owner's removal (DELETE /nest/places/<id>). An invitation is
     * withdrawn (`{ ok }`); an active place starts leaving (`{ ok, until }`).
     */
    remove(id) {
      const row = registry.get(id);
      if (!row) return { ok: false, error: 'not_found' };
      if (row.state === 'invited') return this.withdraw(id);
      return leave(row);
    },

    /**
     * 5675: after guests_max went down — the places over it go (invitations
     * withdrawn, active places leaving). → `[{ id, until? }]`.
     */
    trim() {
      const out = [];
      for (const row of registry.overMax()) {
        const r = row.state === 'invited' ? this.withdraw(row.id) : leave(row);
        if (r.ok) out.push(r.until ? { id: row.id, until: r.until } : { id: row.id });
      }
      return out;
    },

    /** Withdraws an invitation not yet claimed. An active place leaves through `remove` (`active`). */
    withdraw(id) {
      const row = registry.get(id);
      if (!row) return { ok: false, error: 'not_found' };
      if (row.state !== 'invited') return { ok: false, error: 'active' };
      const entry = [...pending.values()].find((e) => e.id === row.id);
      if (entry?.taking) return { ok: false, error: 'claiming' };
      if (entry) forget(entry, { wipe: true });
      else rmSync(join(root, row.id), { recursive: true, force: true });
      registry.remove(row.id);
      log(`[nest-place] Einladung ${row.id} zurückgezogen.`);
      return { ok: true };
    },

    /**
     * Expired invitations go by themselves (their share is free again).
     * 5675: and a leaving place whose 30 days are over is wiped; a wiped one
     * whose unlink is still open is tried again. The promise ends with the wipes.
     */
    async sweep() {
      for (const e of [...pending.values()]) {
        if (e.taking || e.until > now()) continue;
        forget(e, { wipe: true });
        registry.remove(e.id);
        log(`[nest-place] Einladung ${e.id} abgelaufen — entfernt.`);
      }
      if (wiping) return;
      wiping = true;
      try {
        for (const row of registry.due()) await wipe(row);
        if (existsSync(root)) {
          for (const d of readdirSync(root, { withFileTypes: true })) {
            if (!d.isDirectory() || !ID_RE.test(d.name) || registry.get(d.name)) continue;
            if (existsSync(join(root, d.name, LEAVE_FILE))) await tryUnlink(d.name);
          }
        }
      } catch (err) {
        log(`[nest-place] Aufräumen: ${err.message}`);
      } finally {
        wiping = false;
      }
    },

    /**
     * The claim, its body already opened with the entry's key (byte-server.js).
     * → `{ status, body }`; 200 `{ ok, deviceId }` once the place is linked,
     * saved, active and started.
     */
    async take(entry, payload) {
      if (entry.taking) return { status: 409, body: { ok: false, error: 'claiming' } };
      if (entry.until <= now()) return { status: 410, body: { ok: false, error: 'claim_expired' } };
      const row = registry.get(entry.id);
      if (!row || row.state !== 'invited') return { status: 410, body: { ok: false, error: 'claim_gone' } };
      const material = materialFromWire(payload?.nest_key, payload?.nest_auth);
      const eudiHash = typeof payload?.eudi_hash === 'string' ? payload.eudi_hash.trim() : '';
      if (!material || !EUDI_HASH_RE.test(eudiHash)) return { status: 400, body: { ok: false, error: 'bad_request' } };
      const storageProof = storageProofOf(payload?.storage_proof);
      if (!storageProof) return { status: 400, body: { ok: false, error: 'storage_proof_required' } };
      entry.taking = true;
      try {
        try {
          await link({ serverUrl, eudiHash, identity: entry.identity, deviceId: entry.deviceId, storageProof, log });
        } catch (err) {
          // The server's refusal (e.g. a stale voucher) — the claim stays good for another try.
          log(`[nest-place] Gast-Platz ${entry.id}: Verknüpfung abgelehnt (${err.message}).`);
          return { status: 409, body: { ok: false, error: 'link_refused' } };
        }
        entry.store.saveAccount({
          eudiHash, material, deviceId: entry.deviceId, deviceName,
          cloudDeviceMode: 'storage', linkedAt: new Date(now()).toISOString(),
        });
        // Single use: the claim's key goes, the place is the guest's now.
        entry.store.set('place_claim_key', '');
        entry.store.set('place_claim_until', '');
        registry.activate(entry.id);
        pending.delete(entry.tag);
        entry.store.close();
        log(`[nest-place] Gast-Platz ${entry.id} beansprucht — startet.`);
        try {
          await onClaimed({ id: entry.id, dir: entry.dir, tag: entry.tag });
        } catch (err) {
          log(`[nest-place] Gast-Platz ${entry.id} nicht startbar: ${err.message} (startet beim nächsten Neustart).`);
        }
        return { status: 200, body: { ok: true, deviceId: entry.deviceId } };
      } finally {
        entry.taking = false;
      }
    },

    close() {
      for (const e of [...pending.values()]) forget(e, { wipe: false });
    },
  };
}
