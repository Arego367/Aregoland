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
 * neither sent nor taken over a hidden entry here.
 *
 * 3301 (F7): a removal travels — the profile was deleted on the server
 * (`deleteProfile`), and every own device drops its local half of it
 * (`forgetProfileHere`). A device that misses the removal (offline, or the
 * identity was hidden and never in this list) learns it at its next line: the
 * server answers `unknown_identity` (`inbox-identities.ts`).
 *
 * An entry for an identity this device does not carry yet is the cue for the
 * join (`identity-join.ts`): this device makes its own key for it and asks an
 * own device that carries it to sign it into the identity's cluster.
 *
 * Since 5458 (cover 4455) the entry made from a record, the entries sent, the
 * take-over's checks and the record it puts, and the removal's check are
 * card 2's part `identityJoin` (`core/src/cards/account/identity_join.rs`);
 * this file keeps the pot, the listeners and the stores.
 */

import { activeSignalIdentityId } from '@/app/lib/signal/identity-scope';
import { definePot, registerSyncPot, syncRemove, syncUpsert } from '@/app/lib/sync-engine';
import { queryCard, CoreCard } from '@/app/lib/core/app-core';
import {
  IDENTITIES_CHANGED_EVENT, getIdentity, listBindings, listIdentities, putIdentity, replaceBindingsOf,
  type IdentityFields, type IdentityRecord,
} from './registry';

export interface OwnIdentityItem {
  id: string;
  nickname: string;
  alId: string | null;
  avatar: string | null;
  createdAt: string;
  updatedAt: string;
  bindings: { kind: string; ref: string }[];
  /** 3301 (F7): when it lost its last place (null while in use). */
  leftAt?: string | null;
  /** 3301 (U1c): when its card (nickname, picture) last changed. */
  cardAt?: string | null;
  /** 3301 (U2): its own name and status. */
  fields?: IdentityFields;
  /** 3301 (U5): the Haus it left, and the „Behalten" answer. */
  leftPlace?: string | null;
  keptAt?: string | null;
}

export const POT_OWN_IDENTITIES = definePot<OwnIdentityItem>('own_identities');

/** The list runs on the main identity's sync only (see the head). */
export function onMainIdentity(): boolean {
  return activeSignalIdentityId() === null;
}

/** One question of card 2's part `identityJoin`. */
function ask<T>(q: string, question: Record<string, unknown>): T {
  return queryCard<T>(CoreCard.Account, { identityJoin: { q, ...question } });
}

const asText = (v: unknown): string => JSON.stringify(v) ?? 'null';

export function toOwnIdentityItem(record: IdentityRecord): OwnIdentityItem {
  return JSON.parse(ask<string>('item', { record: asText(record), bindings: asText(listBindings()) })) as OwnIdentityItem;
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
  const id = (item as { id?: unknown } | null)?.id;
  const before = typeof id === 'string' ? getIdentity(id) : null;
  const plan = ask<{ record: string } | null>('apply', { main: onMainIdentity(), item: asText(item), before: asText(before) });
  if (!plan) return false;
  const taken = item as OwnIdentityItem;
  applying = true;
  try {
    if (!putIdentity(JSON.parse(plan.record) as IdentityRecord, { keepStamp: true })) return false;
    replaceBindingsOf(taken.id, taken.bindings);
  } finally {
    applying = false;
  }
  for (const listener of takenOver) {
    try { listener(taken.id); } catch { /* a listener never stops the take-over */ }
  }
  return true;
}

/** What this device sends: every identity that is not hidden. */
export function readOwnIdentityItems(): OwnIdentityItem[] {
  const main = onMainIdentity();
  return JSON.parse(ask<string>('read', { main, records: main ? asText(listIdentities()) : '[]', bindings: main ? asText(listBindings()) : '[]' })) as OwnIdentityItem[];
}

/** Announce to the own devices that this identity ended (after the server purge). */
export function announceIdentityRemoved(id: string): void {
  if (id) syncRemove(POT_OWN_IDENTITIES as unknown as Parameters<typeof syncRemove>[0], id);
}

/** Another own device deleted the identity: drop it here too (never the active one). */
export function applyOwnIdentityRemoved(id: string): boolean {
  if (!ask<boolean>('removed', { main: onMainIdentity(), id, record: asText(id ? getIdentity(id) : null) })) return false;
  void import('@/app/lib/profiles').then((m) => m.forgetProfileHere(id)).catch(() => undefined);
  return true;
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
    applyRemove: (id) => applyOwnIdentityRemoved(id),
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
