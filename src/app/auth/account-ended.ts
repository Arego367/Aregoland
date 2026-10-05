/**
 * 2099d — THE SERVER'S ANSWER ENDS THE SESSION, NEVER THE DATA.
 *
 * THE FINDING (measured at 2099c). A `410` on `/whoami` ran
 * `wipeLocalAccount()`: localStorage, sessionStorage, every IndexedDB database,
 * every cache and the native mirrors, followed by a reload into a silently
 * created fresh identity. Nobody had pressed anything and nobody was told
 * anything. Three triggers led there, and one of them — the server's own
 * inactivity cleanup — needs no person at all and takes every device of the
 * account in the same pass.
 *
 * WHY THAT IS GONE (the CEO's decision at 2099d, written out because it decides
 * the next case of this shape too).
 *
 * * **R6 is satisfied by deleting OUR row.** The inactivity cleanup removes what
 *   we hold, and that duty stands untouched. What lies on the device is not
 *   ours, and no retention period of ours reaches it. Enforcing our own deadline
 *   by destroying somebody else's property was the whole finding.
 * * **S15 forbids exactly this.** "What once lies on a device stays readable."
 *   Its G4 loosening covers a rebuild that cannot carry the old data along — not
 *   a wipe we trigger on purpose, and all three of its conditions were broken at
 *   once: deliberate, silent, and no way to back up beforehand.
 * * **The one argument for a wipe nobody pressed does not hold here.** Such a
 *   wipe is worth having only against a device in the wrong hands, and **S16**
 *   already covers that: without unlocking nobody sees anything, not even
 *   whoever holds the device. So it bought nothing S16 does not give and cost
 *   everything S15 promises. In doubt the safe state stands (**P16**), and here
 *   the safe state is that the data stays.
 *
 * WHAT THIS FILE IS. The one fact — "the server no longer carries this account"
 * — and nothing else. It is written ONLY where it was proven: a `410`, which the
 * device establishes itself over HTTPS with its owner proof (`askAccountTruth`,
 * 1301b). Absence and uncertainty write nothing (**S10**).
 *
 * IT CARRIES NO REASON, AND THAT IS DELIBERATE (**S13**, **S17**). The server
 * says THAT the account is gone; it never says what should happen to the data.
 * A reason field would put that decision back on the wire, and a taken-over
 * server would then wipe everyone by saying the right word. The device decides
 * what happens to its data — here, by asking the person.
 *
 * WHY IT IS REMEMBERED AT ALL. Without it the notice would depend on being
 * online: a start without network learns nothing (`unknown`), and the person
 * would meet a working app whose every networked function fails silently
 * (**P14**). The fact does not un-happen, so it is kept, and it is cleared in
 * exactly two places — the local deletion the person presses, which takes
 * `localStorage` with it anyway, and (2942) the boot `/whoami` when the server
 * answers 200 after all ({@link clearAccountEnded}).
 *
 * 2942 — THE STATUS CODE ALONE PROVES NOTHING. A proxy or CDN in front of the
 * server can answer 410 for its own reasons, and that blocked the app for good:
 * a modal whose only exits are export and delete, never asked again. So a 410
 * counts only with the server's own body `{ error: "account_deleted" }`
 * ({@link isAccountDeletedAnswer}), and every start asks again.
 */

import { dropLocal, localKey, readLocal, writeLocal } from "@/app/lib/local-store";

/**
 * Set once the server has been PROVEN to no longer carry this account.
 *
 * `stays: "device"` — it describes the standing of THIS device against the
 * server. It is not a secret and not content, and it has nowhere to travel to:
 * the account it would travel through is the one that is gone.
 */
export const ACCOUNT_ENDED_KEY = localKey("aregoland_account_ended", {
  stays: "device",
  why: "Der Server führt dieses Konto nicht mehr (410, nachgewiesen). Hält den Hinweis über einen Start hinweg, auch ohne Netz.",
});

/** Does this device know its account to be gone? */
export function isAccountEnded(): boolean {
  try {
    return readLocal(ACCOUNT_ENDED_KEY) === "true";
  } catch {
    return false;
  }
}

/**
 * Remember it.
 *
 * Idempotent on purpose: all three triggers (boot `/whoami`, and both inbox
 * wake-ups through `askAccountTruth`) may arrive in any order and more than
 * once, and the second one must not look different from the first.
 *
 * No event goes with it, and that is not an omission: the one caller sets its
 * own state in the same breath, so a listener would have nobody to tell. What
 * this write is for is the NEXT start — the notice has to stand again even
 * without network, where nothing can be asked.
 */
export function markAccountEnded(): void {
  try {
    if (readLocal(ACCOUNT_ENDED_KEY) === "true") return;
    writeLocal(ACCOUNT_ENDED_KEY, "true");
  } catch {
    // A rejected write is reported by the storage door itself (0.48). The notice
    // still stands for this session — the caller renders it from its own state.
  }
}

/**
 * 2942: The server asked again and still carries this account (200) — the
 * marker was wrong. Not on 404: once the tombstone has run out, a really
 * deleted ID answers 404 too. Takes it away so the
 * next start does not show the notice from it.
 */
export function clearAccountEnded(): void {
  try {
    dropLocal(ACCOUNT_ENDED_KEY);
  } catch {
    /* nothing stored, nothing to take away */
  }
}

/**
 * 2942: Is this `/whoami` answer the server's proof that the account is gone?
 * Only a 410 WITH the server's own body `{ error: "account_deleted" }`
 * (server.js, `/whoami`, tombstoned ID). A bare 410 from anything in between
 * is `false`. Reads a clone, so the caller can still read the body itself.
 */
export async function isAccountDeletedAnswer(r: Response): Promise<boolean> {
  if (r.status !== 410) return false;
  try {
    const body = (await r.clone().json()) as { error?: unknown } | null;
    return body?.error === "account_deleted";
  } catch {
    return false;
  }
}
