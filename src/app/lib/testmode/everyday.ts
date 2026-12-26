/**
 * 6816c (Aras, Q1913): what a standing test device does while no change waits
 * to be checked. It no longer turns the whole list without end; it uses the
 * app as people do: calls, messages, pictures, appointments and tasks, in
 * random order, with a changing partner and a pause of changing length.
 *
 * The acts are scenarios of the catalog, so each one checks what it did,
 * cleans up after itself and is stored like any result; a red starts no agent
 * (6816d). What goes before an act, in this order:
 *  1. a change lifted it (`orderRound`, 3550) — as before;
 *  2. it is owed: never run on this device, red here for a while (so a red
 *     that is over closes by itself), or upkeep the acts live on.
 *
 * Only for {@link STANDING_ROLES}: a role that is woken for a check, and a
 * script role, keep the whole list.
 *
 * The trail: the last things this device did stand in the store
 * ({@link TRAIL_KEEP}), and a red names the newest of them („davor: …"), so it
 * can be followed what happened before it. No role is named there: the KZ
 * reads the roles in a red's text as the partners it waited on.
 */

import { localKey, readLocal, writeLocal } from '@/app/lib/local-store';
import type { TestRoleName } from '@/app/lib/testmode/roles-api';
import type { LastRun, Scenario } from '@/app/lib/testmode/scenarios';
import { ERROR_MAX, type ScenarioResult } from '@/app/lib/testmode/runner';

/** The six roles that run all the time (6816a); the rest sleep until a check wakes them. */
export const STANDING_ROLES: readonly TestRoleName[] = [
  'elternteil', 'android-erwachsen', 'grosseltern', 'freund', 'kind', 'edge-laptop',
];

const HOUR = 60 * 60_000;

/** What people do. An id twice is done twice as often. */
export const EVERYDAY_ACTS: readonly string[] = [
  'chat.text', 'chat.text', 'chat.text', 'chat.read-mark', 'chat.receipt-queue',
  'media.picture', 'media.pictures', 'media.chat-camera',
  'calendar.invite', 'calendar.invite', 'calendar.task-acts', 'calendar.task-page', 'calendar.list-page',
  'calls.accept', 'calls.accept', 'calls.video-accept', 'calls.reject', 'calls.group-accept',
  'house.call', 'house.family',
];

/** What the acts live on, and how old its last run may get. `house.testhaus` keeps its own daily pause. */
export const UPKEEP: Readonly<Record<string, number>> = {
  'connection.contacts': 6 * HOUR,
  'connection.wake-self': 6 * HOUR,
  'connection.store-room': 24 * HOUR,
  'house.testhaus': 24 * HOUR,
  // elternteil links a `kind` set up anew here (standing-child.ts, 6779).
  'house.child-care-times': 24 * HOUR,
};

/** A red runs again after this long, also without a change to it. */
export const RED_AGAIN_MS = 6 * HOUR;

/** Is `s` owed now, though no change lifted it? */
export function owed(id: string, last: LastRun | undefined, now: number): boolean {
  if (!last) return true;
  const age = now - last.at;
  if (last.red && age >= RED_AGAIN_MS) return true;
  const every = UPKEEP[id];
  return every !== undefined && age >= every;
}

/**
 * The acts that may run now, in random order; the one just done stands last.
 * `runnable` is what the device can and may run (pauses and capabilities).
 */
export function shuffledActs(runnable: readonly Scenario[], justDone: string | null, random: () => number = Math.random): Scenario[] {
  const byId = new Map(runnable.map((s) => [s.id, s]));
  const pool = EVERYDAY_ACTS.filter((id) => byId.has(id));
  const out: string[] = [];
  while (pool.length) {
    const [id] = pool.splice(Math.floor(random() * pool.length), 1);
    if (!out.includes(id)) out.push(id);
  }
  const again = justDone === null ? -1 : out.indexOf(justDone);
  if (again >= 0) out.push(...out.splice(again, 1));
  return out.map((id) => byId.get(id)!);
}

/** The pause after an act: nobody uses an app at a fixed beat. */
export function actPauseMs(random: () => number = Math.random): number {
  return 30_000 + Math.floor(random() * 120_000);
}

const trailKey = localKey('aregoland_testlauf_spur', {
  stays: 'marker',
  why: 'Was der Testlauf auf diesem Gerät zuletzt getan hat (6816c) — Szenario, Zeit und ob es ging, nichts von einem Menschen.',
});

export const TRAIL_KEEP = 20;
const TRAIL_NAMED = 5;

interface TrailEntry { id: string; at: number; ok: boolean }

export function readTrail(): TrailEntry[] {
  try {
    const list = JSON.parse(readLocal(trailKey) ?? '[]') as TrailEntry[];
    return Array.isArray(list) ? list.filter((e) => typeof e?.id === 'string' && Number.isFinite(e.at)) : [];
  } catch {
    return [];
  }
}

const clock = (at: number) => new Date(at).toISOString().slice(11, 16);

/** A red with what this device did before it; a green stays as it is. Notes the run in the trail. */
export function withTrail(r: ScenarioResult): ScenarioResult {
  const before = readTrail();
  writeLocal(trailKey, JSON.stringify([...before, { id: r.scenario, at: r.at, ok: r.ok }].slice(-TRAIL_KEEP)));
  if (r.ok || !before.length) return r;
  const tail = ` · davor (UTC): ${before.slice(-TRAIL_NAMED).map((e) => `${clock(e.at)} ${e.id}${e.ok ? '' : ' rot'}`).join(', ')}`;
  const text = r.error ?? '';
  const room = ERROR_MAX - tail.length;
  return { ...r, error: `${text.length > room ? `${text.slice(0, room - 1)}…` : text}${tail}` };
}
