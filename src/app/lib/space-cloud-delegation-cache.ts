// Aufgabe 418w (Delegation Teil 2 / Schritt 2, Card 6.74 / 10.7): lokaler Cache
// der empfangenen Delegations-Nachweise (`DelegationGrant`).
//
// Wozu: Der Gründer verteilt einen signierten, selbst-tragenden Berechtigungs-
// Nachweis (`space-cloud-delegation.ts`, Schritt 1) über die Haus-Sync an die
// berechtigten Mitglieder. Hat ein Mitglied den Grant einmal entpackt und gegen
// den Gründer geprüft (`verifyDelegationGrant`), behält es ihn lokal; er schaltet
// die Verwalter-Knöpfe auf diesem Gerät frei. `loadUsableDelegation` prüft die
// Echtheit bei jedem Lesen erneut — ein Gründer-Wechsel entwertet alte Grants.
//
// Cache-Schlüssel `(spaceId, granteeDeviceId)` — genau EIN aktiver Grant pro
// Raum und eigenem Gerät. „Erneuern" (neues `issued_at`/`expires_at`, Schritt 4)
// ersetzt den alten Eintrag; ein älterer, verspätet eintreffender Grant darf den
// jüngeren NICHT überschreiben (deshalb der `issued_at`-Vergleich beim Ablegen).
//
// IndexedDB statt localStorage — analog dem Ordner-Schlüssel-Cache
// (`space-cloud-folder-key-cache.ts`); der Grant ist zwar kein rohes Schlüssel-
// Material, aber kein neues Storage-Konzept erfinden.

import type { DelegationGrant } from '@/app/lib/space-cloud-delegation';
import { isGrantUsable, verifyDelegationGrant } from '@/app/lib/space-cloud-delegation';
import { cardsReady, whenCards, queryCard, CoreCard } from '@/app/lib/core/app-core';
import { loadSpaces } from '@/app/lib/spaces-domain';
import { isFounderSender } from "@/app/lib/founder-acting";

const DB_NAME = 'aregoland-space-cloud-delegations';
const DB_VERSION = 1;
const STORE = 'delegations';

interface CachedDelegation {
  /** Composite-Key `${spaceId}::${granteeDeviceId}` */
  key: string;
  spaceId: string;
  granteeDeviceId: string;
  grant: DelegationGrant;
  updatedAt: number;
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('space_cloud_delegation_cache_indexeddb_unavailable'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) {
        db.createObjectStore(STORE, { keyPath: 'key' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function recordKey(spaceId: string, granteeDeviceId: string): string {
  return `${spaceId}::${granteeDeviceId}`;
}

function getRecord(db: IDBDatabase, key: string): Promise<CachedDelegation | null> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readonly');
    tx.onabort = () => reject(tx.error ?? new Error('space_cloud_delegation_cache_tx_aborted'));
    const req = tx.objectStore(STORE).get(key);
    req.onsuccess = () => resolve((req.result as CachedDelegation) ?? null);
    req.onerror = () => reject(req.error);
  });
}

/** Open, use, close — every call used to open a connection and leave it open
 *  (one more per cache read, for the lifetime of the page). */
async function withDb<T>(work: (db: IDBDatabase) => Promise<T>): Promise<T> {
  const db = await openDb();
  try {
    return await work(db);
  } finally {
    db.close();
  }
}

/** Legt einen entpackten Grant lokal ab. Ein älterer Grant (kleineres
 *  `issued_at`) überschreibt einen schon gecachten jüngeren NICHT — schützt vor
 *  einem verspätet eintreffenden Live-Push oder Catch-up nach einer Erneuerung. */
// 3835cr: which grant is kept is the core's (part `houseKeys`, card 10 10.54).
const askKeys = <T>(q: Record<string, unknown>): T => queryCard<T>(CoreCard.Cloud, { houseKeys: q });

/** A grant worth keeping names its house and grantee (v1). */
function grantCacheable(grant: DelegationGrant | null | undefined): grant is DelegationGrant {
  return askKeys({ q: 'grantCacheable', grant: JSON.stringify(grant ?? null) });
}

/** A newer grant replaces the kept one; the same or an older one does not. */
function grantReplaces(existing: DelegationGrant | null, grant: DelegationGrant): boolean {
  return askKeys({ q: 'grantReplaces', existing: JSON.stringify(existing), grant: JSON.stringify(grant) });
}

export async function cacheDelegation(grant: DelegationGrant): Promise<void> {
  if (typeof indexedDB === 'undefined') return;
  if (!cardsReady()) await whenCards();
  if (!grantCacheable(grant)) return;
  const key = recordKey(grant.space_id, grant.grantee_device_id);
  await withDb(async (db) => {
    const existing = await getRecord(db, key);
    if (!grantReplaces(existing ? existing.grant : null, grant)) return;
    const full: CachedDelegation = {
      key,
      spaceId: grant.space_id,
      granteeDeviceId: grant.grantee_device_id,
      grant,
      updatedAt: Date.now(),
    };
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put(full);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error ?? new Error('space_cloud_delegation_cache_tx_aborted'));
    });
  });
}

/** 7012: takes the founder's grants for cleared houses off this device (key `<house>::<device>`). */
export async function forgetDelegationsForSpaces(spaceIds: readonly string[]): Promise<void> {
  if (typeof indexedDB === 'undefined' || spaceIds.length === 0) return;
  const gone = new Set(spaceIds);
  await withDb((db) => new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    const cursor = tx.objectStore(STORE).openCursor();
    cursor.onsuccess = () => {
      const at = cursor.result;
      if (!at) return;
      if (gone.has((at.value as CachedDelegation).spaceId)) at.delete();
      at.continue();
    };
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error('space_cloud_delegation_cache_tx_aborted'));
  }));
}

/** Holt den gecachten Grant des eigenen Geräts für einen Raum — `null`, wenn
 *  keiner abgelegt ist. Liefert den Grant auch dann, wenn er bereits abgelaufen
 *  ist; die Gültigkeits-Vorprüfung trifft der Aufrufer (`isGrantUsable`). */
export async function loadDelegation(
  spaceId: string,
  myDeviceId: string,
): Promise<DelegationGrant | null> {
  if (typeof indexedDB === 'undefined') return null;
  const rec = await withDb((db) => getRecord(db, recordKey(spaceId, myDeviceId)));
  return rec ? rec.grant : null;
}

/** Holt den gecachten Grant nur, wenn er für `requiredCap` noch nutzbar ist
 *  (richtiges Haus/Gerät/Capability, nicht abgelaufen) UND vom Gründer stammt,
 *  den dieses Gerät für das Haus kennt (`verifyDelegationGrant`, S17). */
export async function loadUsableDelegation(
  spaceId: string,
  myDeviceId: string,
  requiredCap: string,
  now: number = Date.now(),
): Promise<DelegationGrant | null> {
  // 3835cp: the grant's window is the core's — wait for its cards module.
  if (!cardsReady()) await whenCards();
  const grant = await loadDelegation(spaceId, myDeviceId);
  if (!grant || !isGrantUsable(grant, spaceId, myDeviceId, requiredCap, now)) return null;
  const space = loadSpaces().find((s) => s.id === spaceId);
  // 3510ab: issued by any device of the founder.
  return (await verifyDelegationGrant(grant, space ? (id) => isFounderSender(space, id) : null)) ? grant : null;
}
