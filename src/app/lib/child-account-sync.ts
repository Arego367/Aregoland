/**
 * 2943 D8 — the account truth again, not only at boot.
 *
 * The client FSK / child-lock gates read localStorage, which the person on the
 * device can edit: a child that writes level 18 or `is_child:false` opens
 * world, likes, links, calls and silences the guardian reports. Until here only
 * the boot `/whoami` (App.tsx) took that back — an app that stays open for days
 * kept the edited state.
 *
 * Now the same owner-proven `/whoami` (account-truth.ts, TLS + signature) is
 * asked when the app returns to the foreground (throttled), after the boot
 * `/whoami` and whenever the local state turns LOOSER than the last answer
 * (see {@link initAccountTruthWatch}), and the answer is applied:
 *  - it is noted as the server-confirmed state (`noteServerAccountState`,
 *    child-lock.ts, in memory). Every child-lock gate and the guardian notify
 *    tier take the STRICTER of that and the stored state — editing the storage
 *    between two answers opens nothing;
 *  - the stored level follows the server both ways (`applyAccountFsk` with
 *    `askedAt`, so the 1079 race against a fresh raise stays covered);
 *  - the child state is asked EVERY time, not only when a guardian anchor lies
 *    here: anchors are local storage too, and a child that deleted them and set
 *    `is_child:false` escaped. The lock follows the server's `is_child` without
 *    any anchor. The stored identity gets `is_child` back as well; its guardian
 *    LIST still takes only anchored ids (834 — a server's word makes nobody a
 *    guardian). Losing the child state stays with the auth_ok / child_unlinked
 *    paths (relock, anchors), not with this one.
 *
 * Absence and doubt change nothing (S10): no network, no proof, odd answer →
 * the local state stays.
 *
 * Moving the gates and the notify tier to the server is Aras' decision (D8
 * rest) and not here.
 */

import { loadIdentity, restoreServerChildState, type UserIdentity } from "@/app/auth/identity";
import { applyAccountFsk } from "@/app/auth/fsk";
import { askAccountTruth, askOwnGuardianSlots } from "@/app/lib/account-truth";
import { localFskLevel, localIsChildAccount, noteServerAccountState, serverAccountState } from "@/app/lib/child-lock";
import { actCard, queryCard, CoreCard } from "@/app/lib/core/app-core";

/** Minimum gap between two foreground fetches. */
export const ACCOUNT_SYNC_MIN_GAP_MS = 60_000;
/** Minimum gap between two fetches forced by a looser local state. */
export const ACCOUNT_RECHECK_MIN_GAP_MS = 5_000;

// 3900af: the throttle (when the last check ran, both gaps) and whether the
// local state is looser than the server's are the core's (card 2, `childAccount`).
let inFlight: Promise<void> | null = null;

/**
 * Fetch `/whoami` with owner proof and apply level and child state.
 * `force` (auth_ok) skips the foreground throttle; two calls at once share one
 * request.
 */
export function syncAccountFromServer(identity: UserIdentity | null | undefined, opts?: { force?: boolean }): Promise<void> {
  if (!identity?.deviceId) return Promise.resolve();
  if (inFlight) return inFlight;
  if (!actCard<boolean>(CoreCard.Account, { childAccount: { op: "syncGate", force: opts?.force === true } })) return Promise.resolve();
  inFlight = (async () => {
    try {
      const askedAt = Date.now();
      const truth = await askAccountTruth(identity);
      if (truth.status === "ok") {
        noteServerAccountState({ level: truth.fsk });
        applyAccountFsk(truth.fsk, { askedAt });
      }
      // 2943 D8: asked every time — the answer must not hang on an anchor the
      // child can delete.
      const slots = await askOwnGuardianSlots(identity);
      if (slots) {
        noteServerAccountState({ isChild: slots.isChild });
        if (slots.isChild) restoreChildState(slots.guardians);
      }
    } catch {
      /* S10: nothing reliable learnt — everything stays */
    } finally {
      inFlight = null;
    }
  })();
  return inFlight;
}

/**
 * The stored child state again — the flag without any anchor, the guardian
 * list only with anchored ids (834). Writes nothing when nothing changes.
 */
export function restoreChildState(serverGuardians: unknown[]): void {
  // 3906a: the rule runs in the core's account card (part `identity`); an
  // unreadable identity is left as it is.
  if (restoreServerChildState(serverGuardians)) window.dispatchEvent(new CustomEvent("aregoland-family-refresh"));
}

/**
 * Is the stored state looser than the last server answer — or is there no
 * answer yet? Then the server is asked again (a legitimate raise clears it, an
 * edited storage is outvoted by the gates in the meantime anyway).
 */
export function localLooserThanServer(): boolean {
  const server = serverAccountState();
  const local = localFskLevel();
  return queryCard<boolean>(CoreCard.Account, { childAccount: {
    q: "looser",
    ...(server.level === null ? {} : { serverLevel: server.level }),
    ...(server.isChild === null ? {} : { serverIsChild: server.isChild }),
    ...(local === null || local === undefined ? {} : { localLevel: local }),
    localIsChild: localIsChildAccount() === true,
  } });
}

let watching = false;

/**
 * Ask again when the stored level or child state changes (boot `/whoami`,
 * auth_ok, guardian settings, unlink) and is looser than — or not yet checked
 * against — the server. Installed once on import in the browser.
 */
export function initAccountTruthWatch(): void {
  if (watching || typeof window === "undefined" || typeof window.addEventListener !== "function") return;
  watching = true;
  const recheck = () => {
    if (!localLooserThanServer()) return;
    void syncAccountFromServer(loadIdentity(), { force: true });
  };
  window.addEventListener("aregoland-fsk-updated", recheck);
  window.addEventListener("aregoland-family-refresh", recheck);
}

initAccountTruthWatch();

/** Test hook: forget the throttle. */
export function resetAccountSyncThrottle(): void {
  actCard(CoreCard.Account, { childAccount: { op: "syncReset" } });
  inFlight = null;
}
