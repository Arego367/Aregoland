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

function toB64Url(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromB64Url(s: string): string | null {
  try {
    const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/'));
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder().decode(bytes);
  } catch {
    return null;
  }
}

/** The name of the fragment that carries a copy into the test world in the browser. */
export const COPY_FRAGMENT = 'testkopie';

/** `#testkopie=<…>` — a fragment never goes to a server. */
export function copyToFragment(copy: OwnCopy): string {
  return `${COPY_FRAGMENT}=${toB64Url(JSON.stringify(copy))}`;
}

/** The copy in a location hash, or null. */
export function copyFromFragment(hash: string): OwnCopy | null {
  const m = new RegExp(`(?:^#?|&)${COPY_FRAGMENT}=([A-Za-z0-9_-]+)`).exec(hash);
  if (!m) return null;
  const text = fromB64Url(m[1]);
  if (!text) return null;
  try { return readOwnCopy(JSON.parse(text)); } catch { return null; }
}
