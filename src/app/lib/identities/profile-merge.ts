/**
 * 3301 (H5): a profile's put-away stand goes into the ONE view.
 *
 * Aras (3217co): one app, one inbox, no switching. Until H5 a separated profile
 * lived in a namespace of its own: switching put the active namespace away under
 * `__p_<id>__` and brought the other one back (`profiles.ts`). Since H1–H4 the
 * page runs every identity at once — Haus, 1:1, calls — so each stand's data
 * move into the main stores, by what they are (`profile-merge-plan.ts`):
 *
 *  - relations become the identity-tagged stores of H4 (contacts, chat rows,
 *    requests, waiting jobs, orders, ledger, asked-notes, mutes, call log);
 *  - data keyed by ids unique to the profile's world (its Häuser, its pair
 *    rooms, its waiting sends) merge structurally; each Haus it is in gets a
 *    Haus binding to the identity;
 *  - the profile's own state (identity, keys, account, card) is already the
 *    identity's record and key store (`syncIdentityRegistry`); what has no
 *    place there, and every setting, is KEPT ASIDE (`aregoland_profile_kept_<id>`)
 *    — nothing is lost, nothing overwrites the page;
 *  - the person's own, unshared data (calendar, diary, recipes, world, weather,
 *    passwords, cloud index, …) merge plainly into the main stores (H5d);
 *  - shared items (H5c, rule A) stay the profile's and keep working as it:
 *    groups, their content, tasks and lists merge beside the page's (their
 *    data name the profile), received invitations learn the identity they
 *    came to, its shopping list becomes its own list (`convertShared`).
 *
 * WHAT IS MERGED TRAVELS: the write goes past the pots, so the pots are read
 * before and after, and every new or changed item is announced through the
 * sync engine like a change made by hand (`announcePotChanges`) — the
 * person's other devices get it in the delta and live, not only at the next
 * full exchange. An item the person deleted here after the stand was put away
 * stays deleted.
 *
 * MOVE, NOT COPY: a key leaves the stand once it is merged or kept aside — the
 * stand shrinks to what is not merged yet, so a run never doubles anything and
 * can run again after a stop. The active namespace is never merged (its data
 * are live); the one view runs on the main identity's namespace (3301 H5 final).
 *
 * Since 5459 (cover 4455) the plan of a stand (its device, whether it waits,
 * its Häuser, the order and the way of every key), the kept map, the union,
 * and what a relation or a shared item becomes are card 2's part
 * `profileMerge` (`core/src/cards/account/profile_merge.rs`); this file keeps
 * the stores, the registry's bindings, the other modules the conversions land
 * in and the sync engine's announcement.
 */

import { dropLocal, listLocalKeys, localKeyFamily, movedLocalKey, readLocal, writeLocal, type LocalKey } from '@/app/lib/local-store';
import { CoreCard, queryCard } from '@/app/lib/core/app-core';
import { asTypeError, unionValues, type StandKeyClass } from './profile-merge-plan';
import { bindIdentity, getIdentity } from './registry';
import { readIdentityKeys } from './keys';
import { saveIdentityContact, type IdentityContact } from './identity-contacts';

/** One question of card 2's part `profileMerge`. */
function ask<T>(q: string, question: Record<string, unknown>): T {
  try {
    return queryCard<T>(CoreCard.Account, { profileMerge: { q, ...question } });
  } catch (err) {
    throw asTypeError(err);
  }
}

const STAND_PREFIX = '__p_';
const KEPT_PREFIX = 'aregoland_profile_kept_';
const keptKey = localKeyFamily(KEPT_PREFIX, {
  stays: 'device',
  why: 'Werte aus dem weggelegten Stand eines Profils, die in der einen Ansicht keinen Platz haben (eigene Einstellungen, abweichende Werte) — aufgehoben statt verloren (3301 H5).',
});

/** What a merge did with a stand (for the run and the diagnosis — no content). */
export interface StandMergeReport {
  profileId: string;
  merged: string[];
  converted: string[];
  keptAside: string[];
  left: string[];
  /** Items announced to the person's other devices (H5d), and merged items that stay deleted. */
  announced: number;
  keptDeleted: number;
}

function standPrefix(profileId: string): string {
  return `${STAND_PREFIX}${profileId}__`;
}

/** The original key names lying in a profile's stand. */
export function standKeyNames(profileId: string): string[] {
  const prefix = standPrefix(profileId);
  // Through the store's door: a value on the catch-up shelf counts too.
  return listLocalKeys(prefix).map((k) => k.slice(prefix.length)).sort();
}

function readStand(profileId: string, key: string): string | null {
  return readLocal(standPrefix(profileId) + key);
}

function dropStand(profileId: string, key: string): void {
  dropLocal(standPrefix(profileId) + key);
}

/** Keep a value aside under the profile (merged into the kept map). */
function keepAside(profileId: string, key: string, raw: string): boolean {
  const kept = ask<string>('keep', { kept: readLocal(KEPT_PREFIX + profileId), key, raw });
  return writeLocal(keptKey(profileId), kept);
}

/** What a profile kept aside (its settings and values without a place). */
export function keptAsideOf(profileId: string): Record<string, string> {
  try { return JSON.parse(readLocal(KEPT_PREFIX + profileId) ?? '{}') as Record<string, string>; } catch { return {}; }
}

/** The page's key of the same name — written back where its own module keeps it. */
function pageKey(key: string): LocalKey {
  return movedLocalKey(key);
}

/** Union a raw stand value into the page's key; a differing plain value is kept aside. */
function unionInto(profileId: string, key: string, raw: string): 'merged' | 'kept' | 'failed' {
  const { raw: next, conflict } = unionValues(readLocal(key), raw);
  if (!writeLocal(pageKey(key), next)) return 'failed';
  if (conflict && !keepAside(profileId, key, raw)) return 'failed';
  return conflict ? 'kept' : 'merged';
}

// ── Relations (H5a) ─────────────────────────────────────────────────────────

interface SeparatedStand {
  profileId: string;
  /** The profile's own device id (its pair rooms carry it), as the stand names it. */
  deviceId: string;
  /** The same as JSON text, for the core. */
  device: string;
}

/** What card 2 says one relation key becomes. */
type RelationWay =
  | { do: 'keep' }
  | { do: 'union'; raw: string }
  | { do: 'contacts'; contacts: string }
  | { do: 'chats'; saves: string; wait: string | null; done: boolean }
  | { do: 'requests' | 'outbox'; items: string }
  | { do: 'declined'; marks: string }
  | { do: 'orders' | 'ledger' | 'asked'; value: string };

/** Convert one relation key of a separated profile. `true` = it is handled (the stand key may go). */
async function convertRelation(stand: SeparatedStand, key: string, raw: string, classes: ReadonlySet<StandKeyClass>): Promise<boolean> {
  const { profileId: id, deviceId: dev } = stand;
  let have: string[] | undefined;
  if (key === 'aregoland_chats') {
    const { loadPersistedChats } = await import('@/app/lib/chats');
    have = loadPersistedChats().map((c) => c.id);
  }
  const way = ask<RelationWay>('relation', {
    key, raw, identity: id, device: stand.device, shared: classes.has('shared'), now: new Date().toISOString(),
    ...(key === 'aregoland_contacts' ? { categories: readStand(id, 'aregoland_contact_categories') } : {}),
    ...(have ? { have } : {}),
  });
  switch (way.do) {
    case 'keep': return keepAside(id, key, raw);
    case 'union': return unionInto(id, key, way.raw) !== 'failed';
    case 'contacts': {
      let ok = true;
      for (const c of JSON.parse(way.contacts) as IdentityContact[]) ok = saveIdentityContact(c, [dev]) && ok;
      return ok;
    }
    case 'chats': {
      const { savePersistedChat } = await import('@/app/lib/chats');
      for (const row of JSON.parse(way.saves) as Parameters<typeof savePersistedChat>[0][]) savePersistedChat(row);
      // The Kreis rows wait in the stand until the shared part merges (H5c).
      if (way.wait !== null) writeLocal(movedLocalKey(standPrefix(id) + key), way.wait);
      return way.done;
    }
    case 'requests': {
      const { addContactRequest } = await import('@/app/lib/contact-requests');
      for (const r of JSON.parse(way.items) as import('@/app/lib/contact-requests').IncomingContactRequest[]) addContactRequest(r);
      return true;
    }
    case 'declined': {
      const { markContactRequestDeclined } = await import('@/app/lib/contact-requests');
      for (const [peer, at] of JSON.parse(way.marks) as Array<[string, number]>) markContactRequestDeclined(peer, at);
      return true;
    }
    case 'outbox': {
      const { addContactOutbox } = await import('@/app/lib/contact-outbox');
      for (const item of JSON.parse(way.items) as import('@/app/lib/contact-outbox').ContactOutboxItem[]) addContactOutbox(item);
      return true;
    }
    case 'orders': {
      const { adoptIdentityOrders } = await import('@/app/lib/delivery-queue');
      return adoptIdentityOrders(JSON.parse(way.value) as Array<Record<string, unknown>>, dev);
    }
    case 'ledger': {
      const { adoptIdentityLedger } = await import('@/app/lib/sending-ledger');
      return adoptIdentityLedger(JSON.parse(way.value) as unknown, dev);
    }
    case 'asked': {
      const { adoptAskedNotes } = await import('@/app/lib/pairing-offers');
      return adoptAskedNotes(JSON.parse(way.value) as unknown, dev);
    }
  }
}

// ── Shared items (H5c, rule A) ──────────────────────────────────────────────

/**
 * One shared key of a separated profile. Rule A: what the profile shared stays
 * the profile's and keeps working AS the profile — and it does by its data
 * alone: group lists name the profile's device (`kreisIdentity`), tasks and
 * lists name it as organizer or member (`itemSpeaker`), so they merge
 * structurally beside the page's. Two need more (card 2 says which):
 *  - invitations it RECEIVED learn the identity they came to (`toDeviceId`),
 *    so the answer goes back as the profile;
 *  - its household shopping list becomes ITS list (`scope`), never part of
 *    the page's — one roster would link the two.
 */
async function convertShared(stand: SeparatedStand, key: string, raw: string): Promise<boolean> {
  const { profileId: id } = stand;
  const way = ask<{ target: string | null; raw: string }>('shared', { key, raw, identity: id, device: stand.device });
  if (way.target !== null) {
    const { raw: next, conflict } = unionValues(readLocal(way.target), way.raw);
    if (!writeLocal(movedLocalKey(way.target), next)) return false;
    return !conflict || keepAside(id, key, raw);
  }
  return unionInto(id, key, way.raw) !== 'failed';
}

/** The plan card 2 makes of a stand. */
interface StandPlan {
  device: string;
  bind: string;
  steps: Array<{ key: string; way: 'left' | 'keep' | 'relation' | 'shared' | 'union' }>;
}

/**
 * Merge the parts `classes` of one stand. A separated profile's relations are
 * converted to its identity; an orphan stand of the main identity (not
 * separated) merges plainly. Keys of other classes stay in the stand.
 */
export async function mergeStand(
  profileId: string,
  { separated, classes }: { separated: boolean; classes: ReadonlySet<StandKeyClass> },
): Promise<StandMergeReport> {
  const report: StandMergeReport = { profileId, merged: [], converted: [], keptAside: [], left: [], announced: 0, keptDeleted: 0 };
  const keys = standKeyNames(profileId);
  const plan = ask<StandPlan | null>('plan', {
    keys, separated, classes: [...classes], identity: readStand(profileId, 'aregoland_identity'),
    keysDevice: readIdentityKeys(profileId)?.deviceId ?? null, known: !!getIdentity(profileId),
    spaces: readStand(profileId, 'aregoland_spaces'),
  });
  if (!plan) {
    // Without its identity in the registry nothing can be tagged — the stand waits.
    report.left = keys;
    return report;
  }
  const stand: SeparatedStand = { profileId, deviceId: JSON.parse(plan.device) as string, device: plan.device };
  // The Häuser first: their data below land with the binding already there.
  for (const space of JSON.parse(plan.bind) as string[]) bindIdentity(profileId, 'haus', space);

  // What the pots hold before: whatever the merge adds travels afterwards.
  const { snapshotPots, announcePotChanges } = await import('@/app/lib/sync-engine');
  const before = snapshotPots();

  // Contacts before the keys they carry (their categories ride along); the
  // shared part before the chat rows (a Kreis row finds its members there).
  for (const { key, way } of plan.steps) {
    const raw = readStand(profileId, key);
    if (raw === null) continue;
    if (way === 'left') { report.left.push(key); continue; }
    let done = false;
    if (way === 'keep') {
      done = keepAside(profileId, key, raw);
      if (done) report.keptAside.push(key);
    } else if (way === 'relation') {
      done = await convertRelation(stand, key, raw, classes);
      if (done) report.converted.push(key);
    } else if (way === 'shared') {
      done = await convertShared(stand, key, raw);
      if (done) report.converted.push(key);
    } else {
      const out = unionInto(profileId, key, raw);
      done = out !== 'failed';
      if (out === 'merged') report.merged.push(key);
      if (out === 'kept') report.keptAside.push(key);
    }
    if (done) dropStand(profileId, key);
    else report.left.push(key);
  }
  // Merged plainly into the main stores, so they travel on the main channel
  // like any change made here (H5d) — a deleted item stays deleted.
  Object.assign(report, announcePotChanges(before));
  return report;
}
