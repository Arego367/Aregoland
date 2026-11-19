/**
 * 3505s: a stale „Gehört auf dem Server jemand anderem" on the founder's
 * OTHER device.
 *
 * Aras (Windows PC): „‚Test' ist auf dem Handy da und ich bin Gründer, warum
 * steht da, dass es jemand anderem gehört?" The house tile shows an anchor
 * failure on every device of the founder (`isFounderDevice`), but only the
 * device ACTING for the founder right now anchors and retries
 * (`actsForFounder`, 3510ab — one at a time, the phone while it is there). A
 * failure the PC noted once — before 3278e taught the anchor that the server
 * may name the founder's other device — stayed on the PC for good: the PC
 * never anchored again while the phone acted, and nothing else clears the note.
 *
 * Here every founder device that is NOT acting asks the server again for each
 * house it holds a failure note for, as the founder's device (`founderOf`). A
 * good answer clears the note (`initSpaceSubscription` does that itself); a
 * true refusal stays. The acting device keeps doing the anchor itself — this
 * writes no house state, it only checks what the note claims.
 */

import { hausIdentity } from "@/app/lib/identities/haus-identity";
import { loadIdentity } from "@/app/auth/identity";
import { loadSpaces } from "@/app/lib/spaces-domain";
import { loadSpaceAnchorFailures } from "@/app/lib/space-anchor-failure";
import { actsForFounder, isFounderDevice } from "@/app/lib/founder-acting";
import { isSpaceDead } from "@/app/lib/space-death";
import { tryOwnerAuth } from "@/app/lib/house-actions";
import { initSpaceSubscription } from "@/app/lib/spaces-api";
import { houseSyncValue, houseText } from "@/app/lib/core/house-core";

// 4459d (N2): which house a failure note names and what the recheck hands the
// anchor are the core's (`anchorRecheckPlan`/`anchorRecheckArgs` in
// `core/src/cards/house/sync/small.rs`); the founder-device and acting
// checks, the death book, the signing key and the anchor call stay here.

/** The two steps that need the network and the device roles. Tests replace them. */
export const anchorRecheckHooks = {
  anchor: initSpaceSubscription,
  isFounderDevice,
  actsForFounder,
};

let running: Promise<number> | null = null;

/**
 * Asks the server again for every house with an anchor failure note on which
 * this device is a founder device but not the acting one. Returns how many
 * were asked.
 */
export function recheckSiblingAnchorFailures(): Promise<number> {
  if (running) return running;
  running = (async () => {
    let asked = 0;
    const spaces = loadSpaces();
    const notes = loadSpaceAnchorFailures();
    const places = houseSyncValue<number[]>("anchorRecheckPlan", { notes: houseText(notes), spaces: houseText(spaces) });
    for (const at of places) {
      const space = at >= 0 ? spaces[at] : undefined;
      if (!space || isSpaceDead(space.id)) continue;
      const me = hausIdentity(space.id) ?? loadIdentity();
      if (!me || !anchorRecheckHooks.isFounderDevice(space, me)) continue;
      if (anchorRecheckHooks.actsForFounder(space, me)) continue; // that device anchors itself
      const auth = tryOwnerAuth(me);
      if (!auth) continue;
      asked++;
      const opts = houseSyncValue<{ anchoredBefore: boolean; founderOf?: string }>("anchorRecheckArgs", { space: houseText(space), me: houseText({ deviceId: me.deviceId }) });
      await anchorRecheckHooks.anchor(space.id, me.deviceId, auth, space.name, opts).catch(() => null);
    }
    return asked;
  })().finally(() => { running = null; });
  return running;
}

const RECHECK_MS = 30 * 60_000;
let wired = false;

/** App start: once now, then every half hour and whenever the network comes back. */
export function initSiblingAnchorRecheck(): void {
  if (wired) return;
  wired = true;
  const run = () => { void recheckSiblingAnchorFailures().catch(() => 0); };
  setTimeout(run, 20_000);
  setInterval(run, RECHECK_MS);
  try { window.addEventListener("online", run); } catch { /* no window */ }
}
