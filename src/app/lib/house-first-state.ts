/**
 * 5530y — THE FIRST HOUSE STATE OVER THE HOUSE'S LINE (card 6.73, 6.7).
 *
 * A newcomer holds only the stump of the join answer until the first house
 * state comes. The founder sends it once, right at his yes — before the
 * newcomer's line to the node can stand (the node learns of them a moment
 * later and refuses until then, 5530p), so over the node that send always
 * misses. The ask four seconds after the answer may be too early as well, and
 * an open house asks every 20 s, but only while it is open.
 *
 * So: when the line of a house comes open and no house state ever came
 * (`houseStateMissing`), this asks for it, and again after
 * {@link FIRST_STATE_RETRY_MS} while none has come. The founder's lines
 * answer, or the node itself when none is open (5644a).
 */
import { houseLineOpen, onHouseLineOpen } from '@/app/lib/house-line';
import { hausIdentity } from '@/app/lib/identities/haus-identity';
import { houseStateMissing, requestSpaceSyncFromFounder } from '@/app/lib/spaces-api';
import { loadSpaces } from '@/app/lib/spaces-domain';

export const FIRST_STATE_RETRY_MS: readonly number[] = [0, 6_000, 20_000, 60_000];

const running = new Set<string>();
let started = false;

function askFor(spaceId: string, attempt: number): void {
  const space = loadSpaces().find((s) => s.id === spaceId);
  if (attempt >= FIRST_STATE_RETRY_MS.length || !houseLineOpen(spaceId)
    || !space?.founderId || !houseStateMissing(space, hausIdentity(spaceId)?.deviceId)) {
    running.delete(spaceId);
    return;
  }
  void requestSpaceSyncFromFounder(spaceId, space.founderId);
  setTimeout(() => askFor(spaceId, attempt + 1), FIRST_STATE_RETRY_MS[attempt + 1] ?? 60_000);
}

/** Starts it once, beside the house lines. */
export function startHouseFirstState(): void {
  if (started) return;
  started = true;
  onHouseLineOpen((spaceId) => {
    if (running.has(spaceId)) return;
    running.add(spaceId);
    askFor(spaceId, 0);
  });
}
