/**
 * 3301 (F3): the person's identities travel among their own devices.
 *
 * The pot `own_identities` carries one entry per identity — name, AL-ID,
 * picture, when made, and the places bound to it (`registry.ts`) — never a key,
 * never the account secret, never this device's id under it. It runs only on
 * the MAIN identity's sync: every own device stands in the main cluster, and a
 * device that carries only some profile must not learn the others from it.
 *
 * Hidden identities (2.7.4) never travel by themselves (CEO 3301e): they are
 * neither sent nor taken over a hidden entry here. Removal does not travel
 * through this pot — deleting an identity on all own devices is its own path
 * (3301 F7).
 *
 * An entry for an identity this device does not carry yet is the cue for the
 * join (`identity-join.ts`): this device makes its own key for it and asks an
 * own device that carries it to sign it into the identity's cluster.
 */

import { activeSignalIdentityId } from '@/app/lib/signal/identity-scope';
import { definePot, registerSyncPot, syncUpsert } from '@/app/lib/sync-engine';
import {
  IDENTITIES_CHANGED_EVENT, getIdentity, listBindings, listIdentities, putIdentity, replaceBindingsOf,
  type IdentityRecord,
} from './registry';

export interface OwnIdentityItem {
  id: string;
  nickname: string;
  alId: string | null;
  avatar: string | null;
  createdAt: string;
  updatedAt: string;
  bindings: { kind: string; ref: string }[];
}

export const POT_OWN_IDENTITIES = definePot<OwnIdentityItem>('own_identities');

/** The list runs on the main identity's sync only (see the head). */
export function onMainIdentity(): boolean {
  return activeSignalIdentityId() === null;
}

export function toOwnIdentityItem(record: IdentityRecord): OwnIdentityItem {
  return {
    id: record.id,
    nickname: record.nickname,
    alId: record.alId,
    avatar: record.avatar,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    bindings: listBindings().filter((b) => b.identityId === record.id).map(({ kind, ref }) => ({ kind, ref })),
  };
}

function isItem(v: unknown): v is OwnIdentityItem {
  const i = v as Partial<OwnIdentityItem> | null;
  return !!i && typeof i === 'object' && typeof i.id === 'string' && i.id !== ''
    && typeof i.nickname === 'string' && typeof i.updatedAt === 'string' && Array.isArray(i.bindings);
}

/** Listeners for an entry taken over from another own device (the join listens). */
const takenOver = new Set<(id: string) => void>();
export function onOwnIdentityTakenOver(listener: (id: string) => void): () => void {
  takenOver.add(listener);
  return () => takenOver.delete(listener);
}

let applying = false;

/**
 * Take over an entry from another own device. A hidden identity here stays as
 * it is; an entry for one this device holds hidden is not touched.
 */
export function applyOwnIdentityItem(item: unknown): boolean {
  if (!isItem(item) || !onMainIdentity()) return false;
  const before = getIdentity(item.id);
  if (before?.hidden) return false;
  if (before && before.updatedAt && before.updatedAt >= item.updatedAt) return false;
  applying = true;
  try {
    const ok = putIdentity({
      id: item.id,
      deviceIds: before?.deviceIds ?? [],
      alId: typeof item.alId === 'string' && item.alId ? item.alId : before?.alId ?? null,
      nickname: item.nickname,
      avatar: typeof item.avatar === 'string' && item.avatar ? item.avatar : null,
      createdAt: typeof item.createdAt === 'string' && item.createdAt ? item.createdAt : before?.createdAt ?? item.updatedAt,
      hidden: false,
      updatedAt: item.updatedAt,
    }, { keepStamp: true });
    if (!ok) return false;
    replaceBindingsOf(item.id, item.bindings);
  } finally {
    applying = false;
  }
  for (const listener of takenOver) {
    try { listener(item.id); } catch { /* a listener never stops the take-over */ }
  }
  return true;
}

/** What this device sends: every identity that is not hidden. */
export function readOwnIdentityItems(): OwnIdentityItem[] {
  if (!onMainIdentity()) return [];
  return listIdentities().filter((r) => !r.hidden).map(toOwnIdentityItem);
}

let wired = false;

export function initIdentityListSync(): void {
  if (wired) return;
  wired = true;
  registerSyncPot<OwnIdentityItem>({
    pot: POT_OWN_IDENTITIES,
    idOf: (item) => item.id,
    updatedAtOf: (item) => item.updatedAt,
    applyUpsert: (item) => applyOwnIdentityItem(item),
    // Removal is 3301 F7's own path, never a side effect of this list.
    applyRemove: () => false,
    readState: readOwnIdentityItems,
    accept: () => onMainIdentity(),
  });
  if (typeof window !== 'undefined') {
    window.addEventListener(IDENTITIES_CHANGED_EVENT, () => {
      if (applying) return;
      for (const item of readOwnIdentityItems()) syncUpsert(POT_OWN_IDENTITIES, item);
    });
  }
}
