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
// itself (sweep). Removing an ACTIVE place is task 5675 (30 days read-only,
// Aras 5593f) — refused here.

import { join } from 'node:path';
import { existsSync, rmSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { loadOrCreateIdentity } from '../identity.js';
import { openNestStore } from './account-store.js';
import { deriveDeviceIdFromJwk, nestKeyHalf, storageProofOf } from './account-crypto.js';
import { deriveNestByteMaterial, materialFromWire } from './nest-byte-crypto.js';
import { linkAsStorageDevice } from './account-pairing.js';

/** How long an invitation can be claimed. */
export const CLAIM_TTL_MS = 24 * 60 * 60 * 1000;
const EUDI_HASH_RE = /^[A-Za-z0-9+/=_.:-]{8,256}$/;

const b64url = (n) => randomBytes(n).toString('base64url');

/**
 * `registry` (places.js), `splitLimit()` → the limit the shares split,
 * `onClaimed({ id, dir, tag })` starts the claimed place. `hostable` false
 * (an S3 backend) opens none.
 * `link` is the storage link at our server (tests put their own).
 */
export function createPlaceDoors({ dataDir, registry, splitLimit, serverUrl, deviceName = '', hostable = true, onClaimed = async () => {}, link = linkAsStorageDevice, now = () => Date.now(), log = () => {} }) {
  const root = join(dataDir, 'places');
  /** tag → { id, dir, tag, identity, deviceId, store, key, until, taking } — invitations not yet claimed. */
  const pending = new Map();

  function forget(entry, { wipe }) {
    pending.delete(entry.tag);
    try { entry.store.close(); } catch { /* egal */ }
    if (wipe) rmSync(entry.dir, { recursive: true, force: true });
  }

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

    /** Withdraws an invitation not yet claimed. An active place is 5675's (`active`). */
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

    /** Expired invitations go by themselves (their share is free again). */
    sweep() {
      for (const e of [...pending.values()]) {
        if (e.taking || e.until > now()) continue;
        forget(e, { wipe: true });
        registry.remove(e.id);
        log(`[nest-place] Einladung ${e.id} abgelaufen — entfernt.`);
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
