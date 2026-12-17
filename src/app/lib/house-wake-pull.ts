/**
 * 5526c — THE WOKEN APP PULLS FROM THE HOUSE'S NODE (card 6.73, plan 4724p/x piece 4, part 3).
 *
 * When the house's node misses this device it wakes it (5526a: the native
 * wake through our server, keyless; 5526b/i: a browser straight from the node,
 * read as `space` by the house's push worker). The wake carries nothing; what
 * is new lies with the house. So the woken page:
 *
 *  1. wakes its house lines ({@link wakeHouseLines}): a line in its reconnect
 *     wait dials now, an open line is pinged and dialled again when the sleep
 *     left it dead;
 *  2. asks each house it holds with a line for its current state
 *     ({@link askHouseStateOnOpen} — the founder's lines answer, or the node
 *     itself when no founder line is open, 3510dn/5644a) as soon as that
 *     house's line is open; a line that does not come open within
 *     {@link WAKE_PULL_WINDOW_MS} is not waited for. The ask keeps its own
 *     five-minute gate, so a burst of wakes asks once.
 *
 * What arrives then takes the ordinary way in (the inbox listener, the house's
 * rooms), and the running page shows its notice as for anything that arrives
 * while it runs. Without a page (a closed browser) the house's push worker
 * shows the neutral „Neues aus dem Haus" (src/sw.ts); that wake carries no
 * room, so the worker keeps nothing for later, and the house asks for its
 * state when it is next opened (`askHouseStateOnOpen`, 3510gg).
 *
 * What it keeps: in memory, the houses whose line it still waits for, and
 * (5526f, read by the scenario `house.node-wake`) the last
 * {@link WAKE_RECORD_MAX} wakes and pulls with their times — no content.
 */

import { houseLineOpen, houseLineWanted, onHouseLineOpen, wakeHouseLines } from '@/app/lib/house-line';
import { askHouseStateOnOpen } from '@/app/lib/spaces-api';
import { loadSpaces } from '@/app/lib/spaces-domain';
import { logDiag } from '@/app/lib/diagnostics';

/** A house whose line comes open this long after the wake is still asked. */
export const WAKE_PULL_WINDOW_MS = 60_000;
/** Wakes closer together than this do the work once. */
export const WAKE_PULL_GAP_MS = 10_000;

/** 5526f: how many wakes and pulls are remembered. */
export const WAKE_RECORD_MAX = 20;

/** 5526f: a wake that reached this function — `source` as given (e.g. `sw-house space`, `native -`). */
export interface HouseWakeRecord { at: number; source: string }
/** 5526f: a house asked after a wake — `asked` false when its five-minute gate had asked already. */
export interface HousePullRecord { at: number; spaceId: string; asked: boolean; why: string }

const wakes: HouseWakeRecord[] = [];
const pulls: HousePullRecord[] = [];

function remember<T>(list: T[], item: T): void {
  list.push(item);
  if (list.length > WAKE_RECORD_MAX) list.splice(0, list.length - WAKE_RECORD_MAX);
}

/** 5526f: the wakes since `since` (also those inside the gap, which did no work). */
export function houseWakesSince(since: number): HouseWakeRecord[] {
  return wakes.filter((w) => w.at >= since);
}

/** 5526f: the pulls of `spaceId` since `since`. */
export function housePullsSince(spaceId: string, since: number): HousePullRecord[] {
  return pulls.filter((p) => p.spaceId === spaceId && p.at >= since);
}

/** house → until when its line's opening still asks */
const waiting = new Map<string, number>();
let lastWake = 0;
let listening = false;

function founderOf(spaceId: string): string | undefined {
  return loadSpaces().find((s) => s.id === spaceId)?.founderId;
}

function ask(spaceId: string, why: string): void {
  const asked = askHouseStateOnOpen(spaceId, founderOf(spaceId));
  remember(pulls, { at: Date.now(), spaceId, asked, why });
  logDiag('connection', 'house-wake:pull', `${spaceId.slice(0, 8)} ${asked ? 'gefragt' : 'schon gefragt'} (${why})`);
}

/** A wake that may come from a house's node: wake the lines, then pull. */
export function pullHousesOnWake(source: string, now = Date.now()): void {
  remember(wakes, { at: now, source });
  if (now - lastWake < WAKE_PULL_GAP_MS) return;
  lastWake = now;
  if (!listening) {
    listening = true;
    onHouseLineOpen((spaceId) => {
      const until = waiting.get(spaceId);
      if (until === undefined) return;
      waiting.delete(spaceId);
      if (Date.now() <= until) ask(spaceId, 'Leitung offen');
    });
  }
  wakeHouseLines(source);
  for (const space of loadSpaces()) {
    if (!houseLineWanted(space.id)) continue;
    if (houseLineOpen(space.id)) ask(space.id, source);
    else waiting.set(space.id, now + WAKE_PULL_WINDOW_MS);
  }
}
