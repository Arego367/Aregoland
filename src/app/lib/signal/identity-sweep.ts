/**
 * 3277: the Signal stores of an identity that no longer lies on this device.
 *
 * Each identity has its own Signal store and key-manager meta
 * (`identity-scope.ts`). When a profile is deleted, its databases — private
 * identity key, pre-keys, sessions — and its native mirror file go with it.
 * The deleted ACTIVE profile (3274, before the one view) still has its store
 * open in that page; the start after the reload sweeps it
 * ({@link sweepLeftSignalIdentities}).
 */

import { dropIdbMirrorFile, listIdbMirrorDbs } from '@/app/lib/native/idb-mirror';
import { dropHandoverDbs } from '@/app/lib/native/handover';
import { OLM_STORE_DB, SIGNAL_META_DB, SIGNAL_STORE_DB, activeSignalIdentityId, signalDbIdentity, signalDbName } from './identity-scope';
import { listIdentities } from '@/app/lib/identities/registry';

/** Prefix of a profile's put-away stand (`profiles.ts`), read raw like identity-scope.ts. */
const SNAPSHOT_PREFIX = '__p_';

/** `true` once the database is gone; a blocked or failed delete is `false` (the next sweep tries again). */
function deleteDb(name: string): Promise<boolean> {
  return new Promise((resolve) => {
    let req: IDBOpenDBRequest;
    try {
      req = indexedDB.deleteDatabase(name);
    } catch {
      resolve(false);
      return;
    }
    req.onsuccess = () => resolve(true);
    req.onerror = () => resolve(false);
    req.onblocked = () => resolve(false);
  });
}

/**
 * Drop one separated identity's Signal store, meta and mirror file. Never the
 * identity this page runs under, and never the main identity's unsuffixed
 * stores (3284): every non-separated profile shares those.
 */
export async function dropSignalIdentity(identityId: string): Promise<boolean> {
  if (!identityId || identityId === activeSignalIdentityId()) return false;
  const store = signalDbName(SIGNAL_STORE_DB, identityId);
  const meta = signalDbName(SIGNAL_META_DB, identityId);
  // 3534d: and its Olm account and sessions (`src/app/lib/olm/store.ts`).
  const olm = signalDbName(OLM_STORE_DB, identityId);
  const results = await Promise.all([
    deleteDb(store),
    deleteDb(meta),
    deleteDb(olm),
    dropIdbMirrorFile(store),
    dropIdbMirrorFile(olm),
  ]);
  // N4 (3501): and out of the handover file, once the databases are gone.
  results.push(await dropHandoverDbs([store, meta, olm]));
  return results.every(Boolean);
}

/**
 * Drop every identity store (`<base>.<id>`) whose id is not in `keep` and is
 * not the active one — `keep` is every profile that lies on this device, listed
 * or found as a snapshot (2098l). Without `indexedDB.databases()` only the
 * mirror files are read. Returns the ids dropped.
 */
export async function sweepLeftSignalIdentities(keep: Iterable<string>): Promise<string[]> {
  const kept = new Set(keep);
  const active = activeSignalIdentityId();
  if (active) kept.add(active);
  // 3301: every identity the registry still holds keeps its store — it is in
  // use (or will be again) whether or not a profile row points at it.
  for (const own of listIdentities()) kept.add(own.id);
  // Whatever still has a put-away stand here (`__p_<id>__…`, profiles.ts) is
  // kept too, even if the caller missed it: what this drops cannot come back.
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    const cut = k?.startsWith(SNAPSHOT_PREFIX) ? k.indexOf('__', SNAPSHOT_PREFIX.length) : -1;
    if (k && cut > SNAPSHOT_PREFIX.length) kept.add(k.slice(SNAPSHOT_PREFIX.length, cut));
  }
  const names: string[] = [];
  try {
    if (typeof indexedDB !== 'undefined' && indexedDB.databases) {
      for (const db of await indexedDB.databases()) if (db.name) names.push(db.name);
    }
  } catch { /* not listable here — the mirror files below still count */ }
  try { names.push(...(await listIdbMirrorDbs())); } catch { /* no mirror */ }
  const left = new Set<string>();
  for (const name of names) {
    const id = signalDbIdentity(SIGNAL_STORE_DB, name) ?? signalDbIdentity(SIGNAL_META_DB, name) ?? signalDbIdentity(OLM_STORE_DB, name);
    if (id && !kept.has(id)) left.add(id);
  }
  const dropped: string[] = [];
  for (const id of left) if (await dropSignalIdentity(id)) dropped.push(id);
  return dropped;
}
