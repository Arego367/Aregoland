/**
 * 2099d — WHAT THE PERSON SEES WHEN THE SERVER NO LONGER CARRIES THEIR ACCOUNT.
 *
 * This surface replaces a wipe. Until now a proven `410` ran
 * `wipeLocalAccount()` and reloaded into a silently created fresh identity: the
 * person was not asked and was not told, and on the inactivity path nobody had
 * pressed anything at all. The reasoning for taking that out stands in one place
 * (`auth/account-ended.ts`) and is not repeated here (**A22**).
 *
 * WHAT IT DOES INSTEAD — three things, and (2941f) a way to ask again: the
 * marker rests on one 410, and a wrong one must not stand for good.
 *
 * 1. **It says what happened** (**P14**), and it says who can resolve it. The
 *    honest answer is nobody: we cannot bring the account back, not for anyone
 *    and not for ourselves (**S11**). What CAN be done is start a new one, and
 *    the screen names the door by the label the app really carries.
 * 2. **It offers the rescue** — the same archive every other wipe path offers
 *    (`RescueBeforeWipeDialog`, 2099b). Nothing new was built for it.
 * 3. **It offers the local deletion as THEIR press.** The data goes when they
 *    say so, and not before.
 *
 * WHY IT BLOCKS THE APP, AND WHY THAT IS NOT A LOCK. Everything networked is
 * dead behind it: the identity is one the server refuses. Letting the person
 * roam would be a run of silent failures, and a failure without a reason is no
 * answer (**P14**) — one screen that says the one true thing beats fifty places
 * that each say nothing. It protects nothing and holds nothing shut; it is a
 * statement with two ways on.
 *
 * WHY IT SITS AT `z-[55]` AND NOT ABOVE THE LOCKS. It has to cover the app
 * shell and the welcome path (`z-[60]`, which is why that one steps aside for it
 * in `App.tsx`), and it has to stay UNDER the two surfaces that exist for
 * **S16** — the device lock (`z-[90]`) and the PIN lock (`z-[80]`): whoever holds
 * the device still has to get past those first, because that this account ended
 * is none of their business otherwise. The same holds for the security gate
 * (`z-[75]`) and the account self-lock (`z-[70]`) — 2941f: `App.tsx` does not
 * render this screen while either stands. Both open with the unlock secret on
 * the device alone, and this screen hands out the whole archive; before 2941f
 * they stepped aside for it, and a lost self-locked device showed its finder
 * everything.
 *
 * The number itself is forced, not chosen. This screen opens two DIALOGS, and a
 * dialog goes through a portal into the root stacking context: `base` puts its
 * content at `z-50`, `stacked` at `z-[70]` with its dim at `z-[60]`. Anything
 * above `70` would therefore render its own dialogs INVISIBLY behind itself.
 * `z-[55]` is the one band where the dim still covers this screen and the
 * content still lands above it — so both dialogs are opened `stacked`.
 *
 * IT CARRIES THE EMERGENCY HELP (**0.27**). The convention binds EVERY surface
 * that covers the whole app and cannot be tapped away, and this is one. All five
 * of its conditions hold here unchanged: the list is local and in the main
 * bundle, it comes from `getEmergencyCategories()` through the one shared
 * building block, nothing filters it, and the button swaps the content of THIS
 * overlay instead of leading anywhere. The delimitation that card draws for the
 * boot screen does not apply — there is a running app underneath, it is only the
 * account that is gone.
 */
import { useMemo, useRef, useState } from "react";
import { useTranslation } from "@/i18n/react";
import InlineError from "@/app/components/InlineError";
import { UserX } from "lucide-react";
import { useFocusTrap } from "@/app/hooks/use-focus-trap";
import Button from "./Button";
import NoticeBox from "./NoticeBox";
import LockEmergencyPanel, {
  LockEmergencyButton,
  LOCK_EMERGENCY_TITLE_ID,
} from "./LockEmergencyPanel";
import GdprExportDialog from "./settings/GdprExportDialog";
import RescueBeforeWipeDialog from "./settings/RescueBeforeWipeDialog";
import LiveRegion from "./LiveRegion";
import { loadIdentity } from "@/app/auth/identity";
import { wipeLocalAccount } from "@/app/auth/account-deletion";
import { clearAccountEnded } from "@/app/auth/account-ended";
import { askAccountTruth } from "@/app/lib/account-truth";

export default function AccountEndedScreen() {
  const { t } = useTranslation();
  const dialogRef = useRef<HTMLDivElement>(null);
  const [emergency, setEmergency] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [wipeLeft, setWipeLeft] = useState(false);
  // 2941f: the re-check. `null` = not asked yet (or asking right now).
  const [checking, setChecking] = useState(false);
  const [checkResult, setCheckResult] = useState<"deleted" | "unknown" | null>(null);

  // Read once per opening, not per render — the same reason as in the rescue
  // step: it goes to the storage door, and it cannot change while this stands.
  const identity = useMemo(() => (exportOpen ? loadIdentity() : null), [exportOpen]);

  // The trap is TURNED OFF while a dialog stands, and that is not a nicety. It
  // hangs on `document` in the capture phase and pulls the focus back into THIS
  // surface on every Tab — but a dialog portals OUTSIDE it. Left active it would
  // tear the keyboard focus out of the open dialog. The three other full-screen
  // surfaces need no such argument: none of them opens a dialog. The dialog
  // brings a trap of its own.
  useFocusTrap(dialogRef, !exportOpen && !deleteOpen);

  /**
   * The only wipe on this screen, and it happens because the person pressed it
   * twice — here and in the rescue step. Afterwards the app starts empty: the
   * wipe takes `aregoland_account_ended` with it (`localStorage.clear`), so the
   * fresh start is a fresh start and not this screen again.
   */
  const deleteLocally = async () => {
    setDeleting(true);
    setDeleteOpen(false);
    let wiped = false;
    try {
      wiped = await wipeLocalAccount();
    } catch {
      /* the reload starts clean anyway */
      wiped = true;
    }
    // 2949s: a file of the native mirror stayed — after the reload the shell
    // would bring this account back, and the press would look like nothing
    // happened. Say it under the button instead; pressing again wipes again.
    if (!wiped) { setDeleting(false); setWipeLeft(true); return; }
    window.location.reload();
  };

  /**
   * 2941f: ask the server again. The marker was written once, on one 410, and
   * nothing ever looked again — a wrong answer stayed for good. The same proof
   * chain as everywhere (`askAccountTruth`): only `ok`, which needs the owner
   * proof, takes the marker away; `deleted` and `unknown` leave everything as it
   * is and say which of the two it was (**P14**).
   */
  const recheck = async () => {
    const me = loadIdentity();
    if (!me) { setCheckResult("unknown"); return; }
    setChecking(true);
    setCheckResult(null);
    const truth = await askAccountTruth(me);
    if (truth.status === "ok") {
      clearAccountEnded();
      window.location.reload();
      return;
    }
    setChecking(false);
    setCheckResult(truth.status);
  };

  // `inset-visible`, not `inset-gate`: covering the banner row is for the S16
  // locks alone, and this screen is not one — a listening notice stays seen.
  return (
    <div
      ref={dialogRef}
      tabIndex={-1}
      className="inset-visible z-[55] bg-background overflow-y-auto focus:outline-none"
      role="dialog"
      aria-modal="true"
      aria-labelledby={emergency ? LOCK_EMERGENCY_TITLE_ID : "account-ended-title"}
      aria-describedby={emergency ? undefined : "account-ended-body"}
    >
      <div className="min-h-full flex items-center justify-center safe-area">
        {emergency ? (
          <LockEmergencyPanel onBack={() => setEmergency(false)} />
        ) : (
          <div className="bg-surface border border-line rounded-2xl p-6 w-full max-w-sm shadow-2xl">
            <div className="flex flex-col items-center text-center">
              <div className="bg-warning-soft p-3 rounded-2xl text-warning mb-3" aria-hidden="true">
                <UserX size={28} />
              </div>
              <h2 id="account-ended-title" className="text-lg font-bold text-fg">
                {t("settings.accountEndedTitle")}
              </h2>
              <p id="account-ended-body" className="text-sm text-fg-muted mt-2 leading-relaxed">
                {t("settings.accountEndedBody")}
              </p>
            </div>

            {/* The one sentence this screen exists for: nothing of yours is
                gone, and nothing goes without you (S15). */}
            <NoticeBox tone="info" className="mt-4 text-left">
              {t("settings.accountEndedDataKept")}
            </NoticeBox>

            <div className="mt-5 flex flex-col gap-2">
              <Button variant="primary" block disabled={deleting} onClick={() => setExportOpen(true)}>
                {t("settings.accountEndedSecure")}
              </Button>
              <Button variant="danger" block disabled={deleting} onClick={() => setDeleteOpen(true)}>
                {t("settings.accountEndedDelete")}
              </Button>
              <InlineError>{wipeLeft ? t("settings.localWipeIncomplete") : null}</InlineError>
            </div>

            <p className="mt-4 text-xs text-fg-muted text-center leading-relaxed">
              {t("settings.accountEndedNewAccount")}
            </p>

            <Button variant="secondary" block className="mt-4" disabled={deleting || checking} onClick={() => { void recheck(); }}>
              {t("settings.accountEndedRecheck")}
            </Button>
            <LiveRegion tone="polite">
              {checkResult && (
                <NoticeBox tone={checkResult === "deleted" ? "warning" : "info"} className="mt-2 text-left">
                  {checkResult === "deleted" ? t("settings.accountEndedRecheckDeleted") : t("settings.accountEndedRecheckUnknown")}
                </NoticeBox>
              )}
            </LiveRegion>

            <LockEmergencyButton onClick={() => setEmergency(true)} block className="mt-5" />
          </div>
        )}
      </div>

      <GdprExportDialog
        open={exportOpen}
        identity={identity}
        layer="stacked"
        onClose={() => setExportOpen(false)}
      />
      {/* The same rescue every other wipe path offers (A22). Its "go on" is the
          second press; cancelling leaves everything standing. */}
      <RescueBeforeWipeDialog
        open={deleteOpen}
        layer="stacked"
        onProceed={() => { void deleteLocally(); }}
        onCancel={() => setDeleteOpen(false)}
      />
    </div>
  );
}
