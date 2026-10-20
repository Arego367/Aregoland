/**
 * The copy of the person's OWN data that goes into the test world (3461z;
 * Aras 3461l/3461t: „eine Kopie von seinen Daten … AL-ID neu generieren").
 *
 * What goes (the designer's dialog says it, 3461ac): the own profile, the
 * settings, the own appointments, the own notes. What never goes: other
 * people's data — contacts, chats, pictures of others, houses, the family —
 * they do not exist on dev, and their data must not lie unasked in a world
 * that runs untested code.
 *
 * The copy is built from the device-sync pots (`buildFullState`, the same
 * snapshot an own new device gets) restricted to OWN_COPY_POTS, and an
 * appointment only when this person organised it — with its invitees and
 * shield recipients taken out. The test world feeds it once into the same
 * merge path (`applySyncState`), on a NEW account with its own test ID; the
 * original stays untouched.
 */

import type { SyncStateEvent } from '@/app/lib/device-sync';

/** The pots of a copy — profile, settings, own appointments and labels, the diary. */
export const OWN_COPY_POTS: ReadonlySet<string> = new Set([
  'own_profile',
  'setting_weather_locations',
  'setting_contact_request_policy',
  'setting_unknown_policy',
  'setting_privacy_visibility',
  'setting_join_always_main',
  'setting_day_layout',
  'setting_cooking',
  'world_settings',
  'diary_settings',
  'cal_event',
  'cal_label',
  'cal_block',
  'cal_block_type',
  'diary_entry',
]);

export const COPY_KIND = 'aregoland-testkopie';
export const COPY_VERSION = 1;

export interface OwnCopy {
  kind: typeof COPY_KIND;
  v: typeof COPY_VERSION;
  /** ISO time it was made (in the real world). */
  made: string;
  /** The app language of the real world, so the test world opens in it (no language picker). */
  lang?: string;
  pots: Record<string, unknown[]>;
}

interface EventLike {
  organizerDeviceId?: unknown;
  invitees?: unknown;
  shieldedRecipients?: unknown;
  revoked?: unknown;
}

/** An appointment of mine: no organizer (made here) or one of my own devices — and not an invitation. */
function ownEvent(e: EventLike, ownIds: ReadonlySet<string>): boolean {
  if (e.revoked) return false;
  const org = typeof e.organizerDeviceId === 'string' ? e.organizerDeviceId : '';
  return !org || ownIds.has(org);
}

/**
 * The copy from a full state: only OWN_COPY_POTS, only own appointments, and
 * of those nothing that names another person.
 */
export function ownCopyFromState(state: Pick<SyncStateEvent, 'pots'>, ownIds: ReadonlySet<string>, now = new Date(), lang?: string): OwnCopy {
  const pots: Record<string, unknown[]> = {};
  for (const [pot, items] of Object.entries(state.pots ?? {})) {
    if (!OWN_COPY_POTS.has(pot) || !Array.isArray(items)) continue;
    let kept = items;
    if (pot === 'cal_event') {
      kept = items
        .filter((e) => !!e && typeof e === 'object' && ownEvent(e as EventLike, ownIds))
        .map((e) => {
          const { invitees: _i, shieldedRecipients: _s, ...rest } = e as EventLike & Record<string, unknown>;
          return rest;
        });
    }
    if (kept.length) pots[pot] = kept;
  }
  return { kind: COPY_KIND, v: COPY_VERSION, made: now.toISOString(), ...(lang ? { lang } : {}), pots };
}

/** Reads a copy back; null for anything that is not one (or carries a pot outside the list). */
export function readOwnCopy(raw: unknown): OwnCopy | null {
  if (!raw || typeof raw !== 'object') return null;
  const c = raw as Partial<OwnCopy>;
  if (c.kind !== COPY_KIND || c.v !== COPY_VERSION || typeof c.made !== 'string' || !c.pots || typeof c.pots !== 'object') return null;
  const pots: Record<string, unknown[]> = {};
  for (const [pot, items] of Object.entries(c.pots)) {
    if (!OWN_COPY_POTS.has(pot) || !Array.isArray(items)) return null;
    pots[pot] = items;
  }
  const lang = typeof c.lang === 'string' && /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})?$/.test(c.lang) ? c.lang : undefined;
  return { kind: COPY_KIND, v: COPY_VERSION, made: c.made, ...(lang ? { lang } : {}), pots };
}

/** The state the merge path takes: additive (`full: false`), nothing removed. */
export function copyAsState(copy: OwnCopy): SyncStateEvent {
  return { type: 'sync_state', full: false, maxSeq: 0, pots: copy.pots, origin: 'testkopie', ts: new Date().toISOString() };
}

/**
 * 3461bv (privacy round 3470) — the copy never stands in an address. In the
 * browser the real world opens the test world in a NEW window and hands the
 * copy over by `postMessage`, only after the test world's page said it is
 * ready, and only to exactly the dev origin; the test world takes it only
 * from its opener and only from a live app origin. Nothing of it reaches the
 * address bar, the browser history or its sync.
 */
export const HANDOVER_READY = 'aregoland-testwelt-bereit';
export const HANDOVER_COPY = 'aregoland-testkopie';

const LIVE_APP_ORIGINS = new Set(['https://app.aregoland.eu', 'https://app.aregoland.de', 'https://app.aregoland.com']);

export function isLiveAppOrigin(origin: string): boolean {
  return LIVE_APP_ORIGINS.has(origin);
}

/** The copy in a handover message — or null for anything else. */
export function readHandover(m: { origin: string; fromOpener: boolean; data: unknown }): OwnCopy | null {
  if (!m.fromOpener || !isLiveAppOrigin(m.origin)) return null;
  const d = m.data as { kind?: unknown; copy?: unknown } | null;
  if (!d || d.kind !== HANDOVER_COPY) return null;
  return readOwnCopy(d.copy);
}

/** Is this the test world's „ready" from the window we opened at `origin`? */
export function isHandoverReady(m: { origin: string; fromOpened: boolean; data: unknown }, origin: string): boolean {
  return m.fromOpened && m.origin === origin && (m.data as { kind?: unknown } | null)?.kind === HANDOVER_READY;
}

/** The pots of a copy that are lists (the rest are single values: profile, settings). */
export const LIST_POTS: ReadonlySet<string> = new Set(['cal_event', 'cal_label', 'cal_block', 'cal_block_type', 'diary_entry']);

/**
 * 3461ck — loading a saved test profile REPLACES what a profile holds on this
 * device: every entry of the profile is stamped `now` (so it wins over the
 * newer local one), and every own list entry the profile does not have is
 * removed. Nothing outside the copy's pots is touched — contacts and the
 * links between the test devices stay.
 */
export function profileLoadState(current: Record<string, unknown[]>, profile: OwnCopy, nowIso: string): SyncStateEvent {
  const pots: Record<string, unknown[]> = {};
  for (const [pot, items] of Object.entries(profile.pots)) {
    if (!OWN_COPY_POTS.has(pot)) continue;
    pots[pot] = items.map((i) => (i && typeof i === 'object' ? { ...(i as object), updatedAt: nowIso } : i));
  }
  const at = Date.parse(nowIso);
  const removes: Record<string, { id: string; at: number }[]> = {};
  for (const pot of LIST_POTS) {
    const keep = new Set((profile.pots[pot] ?? []).map((i) => (i as { id?: unknown })?.id).filter((x): x is string => typeof x === 'string'));
    const gone = (current[pot] ?? [])
      .map((i) => (i as { id?: unknown })?.id)
      .filter((id): id is string => typeof id === 'string' && !keep.has(id))
      .map((id) => ({ id, at }));
    if (gone.length) removes[pot] = gone;
  }
  return { type: 'sync_state', full: false, maxSeq: 0, pots, removes, origin: 'testprofil', ts: nowIso };
}
