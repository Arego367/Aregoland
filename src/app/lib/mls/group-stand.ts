/**
 * 6832 — does this device stand where the house's MLS group stands?
 *
 * A commit goes out live only; nobody keeps it for a device that is away. So
 * the first thing a returning device does is find out whether it missed one
 * (`use-mls-commit-receiver.ts`). Until then the device acting for the founder
 * must not commit: on a group one epoch back its commit has the number of the
 * one it missed, every member drops it as already seen, and the group splits.
 *
 * The receiver holds the line and knows the stand; it leaves a probe here per
 * house, and the reconcile (`auto-switch.ts`) waits on it.
 */

/** `line`: the room has not taken us yet · `asking`: an answer is being worked in · `behind`: a commit is missing. */
export type MlsGroupStand = { at: 'level' | 'line' | 'asking' } | { at: 'behind'; since: number };

/** How long one reconcile waits for the stand. */
const STAND_WAIT_MS = 30_000;
/**
 * A device that is behind and gets no answer commits after this all the same.
 * The epoch the server names stands in the clear in every commit frame: a
 * member could raise it, and must not hold off its own removal with that.
 */
const BEHIND_HOLD_MS = 10 * 60_000;
const LOOK_EVERY_MS = 250;

const probes = new Map<string, () => MlsGroupStand>();

/** Leaves the probe of a house; the answer takes it away again. */
export function setMlsStandProbe(spaceId: string, probe: () => MlsGroupStand): () => void {
  probes.set(spaceId, probe);
  return () => { if (probes.get(spaceId) === probe) probes.delete(spaceId); };
}

/**
 * Waits until this device is level with the group. `go`: commit. `line`: no
 * line into the room, the commit would reach nobody. `behind`: a commit is
 * missing and nobody has answered yet. A house nobody holds a probe for goes.
 */
export async function waitForMlsStand(spaceId: string): Promise<'go' | 'line' | 'behind'> {
  const until = Date.now() + STAND_WAIT_MS;
  for (;;) {
    const stand = probes.get(spaceId)?.();
    if (stand?.at === 'level') return 'go';
    if (stand?.at === 'behind' && Date.now() - stand.since >= BEHIND_HOLD_MS) return 'go';
    if (Date.now() >= until) {
      if (stand?.at === 'line' || stand?.at === 'behind') return stand.at;
      return 'go';
    }
    await new Promise((r) => setTimeout(r, LOOK_EVERY_MS));
  }
}
