/**
 * 5530w — THE LINE OF A HOUSE THIS DEVICE HAS CLEARED (card 6.73, plan 4724p/x piece 8).
 *
 * Two statements go on being sent after the house is gone from this device: a
 * member's leave (`space-leave-sync.ts`, repeated for seven days) and the death
 * of a house (`space-death-sync.ts`, repeated until every member acknowledged).
 * The app's line to a house's node follows the houses on the device
 * (`house-line.ts`), so with the house its line went, and those repeats had our
 * server alone.
 *
 * So the purge (`space-purge.ts`) notes, before it clears anything, where the
 * house's node stands and as whom this device spoke there ({@link keepLineOfLeftHouse}).
 * While something waits for that house, the line is dialled from this note
 * ({@link leftHouseLines}) — as the identity the house knew, also after its
 * Haus binding is gone: a separated profile must never turn up there as the
 * person's main identity.
 *
 * What it keeps: per cleared house the node's address and id, the own device
 * id and the day; at most {@link LEFT_LINE_DAYS} days, a day when nothing waits
 * (the parked leave may reach a sister device after its own purge). It never
 * leaves the device.
 */
import { houseRoles } from '@/app/lib/core/house-core';
import { hausIdentity } from '@/app/lib/identities/haus-identity';
import { dropLocal, localKey, readLocal, writeLocal } from '@/app/lib/local-store';
import { houseLinesOf, houseNodeReaders } from '@/app/lib/node-sender-keys';
import { getDeathPending } from '@/app/lib/space-death';
import { loadSpaces, type Space } from '@/app/lib/spaces-domain';

const LEFT_LINES_KEY = localKey('aregoland_left_house_lines', {
  stays: 'device',
  why: 'Wohin und als wer dieses Gerät einem Haus, das es schon geräumt hat, noch seinen Austritt oder dessen Schließung schickt. Jedes eigene Gerät merkt sich beim Räumen seine eigene Leitung; höchstens 30 Tage.',
});

const DAY_MS = 24 * 60 * 60 * 1000;
/** Longest a cleared house's line is kept, whatever still waits. */
export const LEFT_LINE_DAYS = 30;

export interface LeftHouseLine {
  nodeId: string;
  url: string;
  /** The own device id this house knew. */
  deviceId: string;
  at: number;
}

function readAll(): Record<string, LeftHouseLine> {
  try {
    const all = JSON.parse(readLocal(LEFT_LINES_KEY) ?? '{}') as Record<string, LeftHouseLine> | null;
    if (!all || typeof all !== 'object' || Array.isArray(all)) return {};
    return Object.fromEntries(Object.entries(all).filter(([, l]) => !!l && typeof l.url === 'string' && typeof l.nodeId === 'string' && typeof l.deviceId === 'string' && Number.isFinite(l.at)));
  } catch {
    return {};
  }
}

function writeAll(all: Record<string, LeftHouseLine>): void {
  if (Object.keys(all).length) writeLocal(LEFT_LINES_KEY, JSON.stringify(all));
  else dropLocal(LEFT_LINES_KEY);
}

/** Notes the line of a house about to be cleared — called while its state, addresses and binding still stand. */
export function keepLineOfLeftHouse(space: Space | null, now = Date.now()): void {
  if (!space?.id) return;
  const readers = houseNodeReaders(space);
  const line = houseLinesOf(space.id).find((l) => readers.includes(l.nodeId));
  const deviceId = hausIdentity(space.id)?.deviceId;
  if (!line || !deviceId) return;
  writeAll({ ...readAll(), [space.id]: { nodeId: line.nodeId, url: line.url, deviceId, at: now } });
}

/** Does this device still have something to tell a house it cleared? */
function waitsFor(spaceId: string): boolean {
  if (getDeathPending(spaceId).length > 0) return true;
  return houseRoles<{ spaceId: string }[]>('listPendingLeaves', {}).some((p) => p.spaceId === spaceId);
}

/** The lines still needed: cleared houses something waits for. Drops the notes that have run out. */
export function leftHouseLines(now = Date.now()): Map<string, LeftHouseLine> {
  const all = readAll();
  const ids = Object.keys(all);
  const out = new Map<string, LeftHouseLine>();
  if (!ids.length) return out;
  const here = new Set(loadSpaces().map((s) => s.id));
  let dropped = false;
  for (const id of ids) {
    const age = now - all[id].at;
    const waits = !here.has(id) && age < LEFT_LINE_DAYS * DAY_MS && waitsFor(id);
    if (waits) out.set(id, all[id]);
    // The house is here again, its time is over, or a day passed with nothing to send.
    else if (here.has(id) || age >= DAY_MS) { delete all[id]; dropped = true; }
  }
  if (dropped) writeAll(all);
  return out;
}

/** The own device id a cleared house knew, or null (the house is here, or no note is left). */
export function deviceOfLeftHouse(spaceId: string): string | null {
  const left = readAll()[spaceId];
  return left && !loadSpaces().some((s) => s.id === spaceId) ? left.deviceId : null;
}
