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
 */

import { dropLocal, listLocalKeys, localKeyFamily, movedLocalKey, readLocal, writeLocal, type LocalKey } from '@/app/lib/local-store';
import { classifyStandKey, unionValues, type StandKeyClass } from './profile-merge-plan';
import { bindIdentity, getIdentity } from './registry';
import { readIdentityKeys } from './keys';
import { saveIdentityContact, type IdentityContact } from './identity-contacts';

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
  let kept: Record<string, string> = {};
  try { kept = JSON.parse(readLocal(KEPT_PREFIX + profileId) ?? '{}') as Record<string, string>; } catch { kept = {}; }
  kept[key] = raw;
  return writeLocal(keptKey(profileId), JSON.stringify(kept));
}

/** What a profile kept aside (its settings and values without a place). */
export function keptAsideOf(profileId: string): Record<string, string> {
  try { return JSON.parse(readLocal(KEPT_PREFIX + profileId) ?? '{}') as Record<string, string>; } catch { return {}; }
}

/** The page's key of the same name — written back where its own module keeps it. */
function pageKey(key: string): LocalKey {
  return movedLocalKey(key);
}

function parse<T>(raw: string | null, fallback: T): T {
  if (raw === null) return fallback;
  try { return JSON.parse(raw) as T; } catch { return fallback; }
}

/** Union a raw stand value into the page's key; a differing plain value is kept aside. */
function unionInto(profileId: string, key: string, raw: string): 'merged' | 'kept' | 'failed' {
  const { raw: next, conflict } = unionValues(readLocal(key), raw);
  if (!writeLocal(pageKey(key), next)) return 'failed';
  if (conflict && !keepAside(profileId, key, raw)) return 'failed';
  return conflict ? 'kept' : 'merged';
}

/** Re-key a map or list keyed by a peer to the identity's conversation id (`<peer>@<identity>`). */
function rekeyToIdentity(raw: string, identityId: string, field?: string): string | null {
  const value = parse<unknown>(raw, null);
  const id = (peer: string) => `${peer}@${identityId}`;
  if (Array.isArray(value)) {
    if (field) {
      return JSON.stringify(value.map((item) => (item && typeof item === 'object' && typeof (item as Record<string, unknown>)[field] === 'string'
        ? { ...(item as Record<string, unknown>), [field]: id((item as Record<string, string>)[field]) } : item)));
    }
    return JSON.stringify(value.map((v) => (typeof v === 'string' ? id(v) : v)));
  }
  if (value && typeof value === 'object') {
    return JSON.stringify(Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([k, v]) => [id(k), v])));
  }
  return null;
}

// ── Relations (H5a) ─────────────────────────────────────────────────────────

interface SeparatedStand {
  profileId: string;
  /** The profile's own device id (its pair rooms carry it). */
  deviceId: string;
}

function pair(a: string, b: string): string {
  return [a, b].sort().join(':');
}

/** Convert one relation key of a separated profile. `true` = it is handled (the stand key may go). */
async function convertRelation(stand: SeparatedStand, key: string, raw: string, classes: ReadonlySet<StandKeyClass>): Promise<boolean> {
  const { profileId: id, deviceId: dev } = stand;
  switch (key) {
    case 'aregoland_contacts': {
      const categories = parse<Record<string, unknown>>(readStand(id, 'aregoland_contact_categories'), {});
      const list = parse<Array<Partial<IdentityContact> & { deviceId?: string }>>(raw, []);
      let ok = true;
      for (const c of list) {
        if (!c || typeof c.deviceId !== 'string' || !c.publicKeyJwk) continue;
        const cats = categories[c.deviceId];
        ok = saveIdentityContact({
          identityId: id, deviceId: c.deviceId, displayName: String(c.displayName ?? ''), publicKeyJwk: c.publicKeyJwk,
          addedAt: String(c.addedAt ?? new Date().toISOString()),
          ...(c.alId ? { alId: c.alId } : {}),
          ...(c.accountKeyJwk ? { accountKeyJwk: c.accountKeyJwk } : {}),
          ...(c.accountKeyCert ? { accountKeyCert: c.accountKeyCert } : {}),
          ...(Array.isArray(cats) ? { categories: cats.filter((x): x is string => typeof x === 'string') } : {}),
        }, [dev]) && ok;
      }
      return ok;
    }
    case 'aregoland_contact_categories':
    case 'aregoland_contact_categories_at':
      // Carried by the contacts above; the raw map is kept aside as well.
      return keepAside(id, key, raw);
    case 'aregoland_blocked':
    case 'aregoland_blocked_labels':
      // A block is about the person, whichever identity met them.
      return unionInto(id, key, raw) !== 'failed';
    case 'aregoland_chats': {
      const rows = parse<Array<Record<string, unknown>>>(raw, []);
      const { loadPersistedChats, identityChatId, savePersistedChat } = await import('@/app/lib/chats');
      const groups: Array<Record<string, unknown>> = [];
      const have = new Set(loadPersistedChats().map((c) => c.id));
      for (const row of rows) {
        if (!row || typeof row.id !== 'string') continue;
        if (row.isGroup) { groups.push(row); continue; } // the Kreis: with the shared part (H5c)
        const peer = row.id;
        const chatId = identityChatId(id, peer);
        if (have.has(chatId)) continue;
        savePersistedChat({
          id: chatId, peerId: peer, identityId: id,
          name: String(row.name ?? ''), avatarUrl: String(row.avatarUrl ?? ''), isGroup: false,
          lastMessage: String(row.lastMessage ?? ''), time: String(row.time ?? ''),
          sortKey: typeof row.sortKey === 'number' ? row.sortKey : 0,
          unreadCount: typeof row.unreadCount === 'number' ? row.unreadCount : 0,
          roomId: typeof row.roomId === 'string' && row.roomId.includes(dev) ? row.roomId : pair(dev, peer),
        });
      }
      // The Kreis rows: with the shared part they become the profile's groups
      // (tagged — the group then speaks as the profile, `kreisIdentity`);
      // without it they wait in the stand.
      if (groups.length && classes.has('shared')) {
        for (const row of groups) {
          if (have.has(String(row.id))) continue;
          savePersistedChat({
            id: String(row.id), identityId: id,
            name: String(row.name ?? ''), avatarUrl: String(row.avatarUrl ?? ''), isGroup: true,
            lastMessage: String(row.lastMessage ?? ''), time: String(row.time ?? ''),
            sortKey: typeof row.sortKey === 'number' ? row.sortKey : 0,
            unreadCount: typeof row.unreadCount === 'number' ? row.unreadCount : 0,
            roomId: typeof row.roomId === 'string' ? row.roomId : String(row.id),
          });
        }
        return true;
      }
      if (groups.length) {
        writeLocal(movedLocalKey(standPrefix(id) + key), JSON.stringify(groups));
        return false;
      }
      return true;
    }
    case 'aregoland_contact_requests': {
      const { addContactRequest } = await import('@/app/lib/contact-requests');
      for (const r of parse<Array<Record<string, unknown>>>(raw, [])) {
        if (r && typeof r.deviceId === 'string') addContactRequest({ ...(r as unknown as import("@/app/lib/contact-requests").IncomingContactRequest), identityId: id });
      }
      return true;
    }
    case 'aregoland_contact_requests_declined': {
      const { markContactRequestDeclined } = await import('@/app/lib/contact-requests');
      for (const [peer, at] of Object.entries(parse<Record<string, number>>(raw, {}))) {
        if (typeof at === 'number') markContactRequestDeclined(`${peer}@${id}`, at);
      }
      return true;
    }
    case 'aregoland_contact_outbox': {
      const { addContactOutbox } = await import('@/app/lib/contact-outbox');
      for (const item of parse<Array<Record<string, unknown>>>(raw, [])) {
        if (item && typeof item.targetDeviceId === 'string') addContactOutbox({ ...(item as unknown as import("@/app/lib/contact-outbox").ContactOutboxItem), fromIdentityId: id });
      }
      return true;
    }
    case 'aregoland_delivery_queue': {
      const { adoptIdentityOrders } = await import('@/app/lib/delivery-queue');
      return adoptIdentityOrders(parse<Array<Record<string, unknown>>>(raw, []), dev);
    }
    case 'aregoland_sending_ledger': {
      const { adoptIdentityLedger } = await import('@/app/lib/sending-ledger');
      return adoptIdentityLedger(parse<unknown>(raw, null), dev);
    }
    case 'aregoland_pairing_offers': {
      const { adoptAskedNotes } = await import('@/app/lib/pairing-offers');
      return adoptAskedNotes(parse<unknown>(raw, null), dev);
    }
    case 'aregoland_muted_chats':
    case 'aregoland_calls_seen':
    case 'aregoland_contact_notes': {
      const rekeyed = rekeyToIdentity(raw, id);
      return rekeyed !== null ? unionInto(id, key, rekeyed) !== 'failed' : keepAside(id, key, raw);
    }
    case 'aregoland_call_log': {
      const rekeyed = rekeyToIdentity(raw, id, 'contactId');
      return rekeyed !== null ? unionInto(id, key, rekeyed) !== 'failed' : keepAside(id, key, raw);
    }
    case 'aregoland_contact_status':
    case 'aregoland_call_grants':
      // A profile's contact is mutual by being its contact; grants are kept aside.
      return keepAside(id, key, raw);
    default:
      return keepAside(id, key, raw);
  }
}

// ── Shared items (H5c, rule A) ──────────────────────────────────────────────

const SHOPPING_KEYS: Record<string, 'items' | 'members' | 'pantry'> = {
  aregoland_shopping_items: 'items', aregoland_shopping_members: 'members', aregoland_shopping_pantry: 'pantry',
};

/**
 * One shared key of a separated profile. Rule A: what the profile shared stays
 * the profile's and keeps working AS the profile — and it does by its data
 * alone: group lists name the profile's device (`kreisIdentity`), tasks and
 * lists name it as organizer or member (`itemSpeaker`), so they merge
 * structurally beside the page's. Two need more:
 *  - invitations it RECEIVED learn the identity they came to (`toDeviceId`),
 *    so the answer goes back as the profile;
 *  - its household shopping list becomes ITS list (`scope`), never part of
 *    the page's — one roster would link the two.
 */
async function convertShared(stand: SeparatedStand, key: string, raw: string): Promise<boolean> {
  const { profileId: id, deviceId: dev } = stand;
  const part = SHOPPING_KEYS[key];
  if (part) {
    const target = `${SHOPPING_ID_PREFIX[part]}${id}`;
    const { raw: next, conflict } = unionValues(readLocal(target), raw);
    if (!writeLocal(movedLocalKey(target), next)) return false;
    return !conflict || keepAside(id, key, raw);
  }
  if (key === 'aregoland_calendar_invitations') {
    const list = parse<Array<Record<string, unknown>>>(raw, []);
    const tagged = list.map((inv) => (inv && typeof inv === 'object' && !inv.toDeviceId ? { ...inv, toDeviceId: dev } : inv));
    return unionInto(id, key, JSON.stringify(tagged)) !== 'failed';
  }
  return unionInto(id, key, raw) !== 'failed';
}

/** Where a profile's own household list lies (`shopping-list.ts`, scope = identity). */
const SHOPPING_ID_PREFIX = {
  items: 'aregoland_shopping_items_id_', members: 'aregoland_shopping_members_id_', pantry: 'aregoland_shopping_pantry_id_',
} as const;

/** The Häuser of a stand: bound to the identity before their data merge. */
function bindStandHaeuser(stand: SeparatedStand, raw: string): void {
  for (const space of parse<Array<{ id?: unknown }>>(raw, [])) {
    if (space && typeof space.id === 'string') bindIdentity(stand.profileId, 'haus', space.id);
  }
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
  const deviceId = parse<{ deviceId?: string }>(readStand(profileId, 'aregoland_identity'), {}).deviceId
    ?? readIdentityKeys(profileId)?.deviceId ?? '';
  const stand: SeparatedStand = { profileId, deviceId };
  if (separated && (!deviceId || !getIdentity(profileId))) {
    // Without its identity in the registry nothing can be tagged — the stand waits.
    report.left = standKeyNames(profileId);
    return report;
  }
  // The Häuser first: their data below land with the binding already there.
  const spacesRaw = readStand(profileId, 'aregoland_spaces');
  if (separated && spacesRaw && classes.has('union')) bindStandHaeuser(stand, spacesRaw);

  // What the pots hold before: whatever the merge adds travels afterwards.
  const { snapshotPots, announcePotChanges } = await import('@/app/lib/sync-engine');
  const before = snapshotPots();

  // Contacts before the keys they carry (their categories ride along); the
  // shared part before the chat rows (a Kreis row finds its members there).
  const rank = (k: string) => (k === 'aregoland_contacts' ? 0 : classifyStandKey(k) === 'shared' ? 1 : 2);
  const order = standKeyNames(profileId).sort((a, b) => rank(a) - rank(b));
  for (const key of order) {
    const raw = readStand(profileId, key);
    if (raw === null) continue;
    const cls = classifyStandKey(key);
    if (!classes.has(cls)) { report.left.push(key); continue; }
    let done = false;
    if (cls === 'identity' || cls === 'setting') {
      done = keepAside(profileId, key, raw);
      if (done) report.keptAside.push(key);
    } else if (cls === 'relation' && separated) {
      done = await convertRelation(stand, key, raw, classes);
      if (done) report.converted.push(key);
    } else if (cls === 'shared' && separated) {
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
