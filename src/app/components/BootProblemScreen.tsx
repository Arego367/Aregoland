/**
 * 2942 — WHAT THE PERSON SEES WHEN THE START CANNOT GIVE THEM AN ACCOUNT.
 *
 * Until 2942 the boot answered two different situations the same silent way:
 * an identity blob that would not parse counted as "no identity", and a new one
 * was created OVER it; a creation that threw (full store, no secure context,
 * keystore error) only went to the console, and the dashboard stood there with
 * no identity behind it. Both are now this one screen, which says why and what
 * can be done (**P14**), and creates nothing in the meantime (**P16**).
 *
 * THE SHAPE IS NOT NEW. It is the account-ended notice (`AccountEndedScreen`):
 * same layer, same card, same emergency help (0.27 — it covers the whole app
 * and cannot be tapped away), same rescue in front of the one destructive
 * press. The reasoning for `z-[55]` and the `stacked` dialogs stands there.
 *
 * The failed native restore is NOT here: it stops before the app loads at all
 * (`main.tsx`, the start screen's own reason), because the vault must not open
 * a fresh header over the mirror.
 */
import { useRef, useState } from "react";
import { useTranslation } from "@/i18n/react";
import InlineError from "@/app/components/InlineError";
import { AlertTriangle, RefreshCw } from "lucide-react";
import { useFocusTrap } from "@/app/hooks/use-focus-trap";
import Button from "./Button";
import LockEmergencyPanel, {
  LockEmergencyButton,
  LOCK_EMERGENCY_TITLE_ID,
} from "./LockEmergencyPanel";
import RescueBeforeWipeDialog from "./settings/RescueBeforeWipeDialog";
import { wipeLocalAccount } from "@/app/auth/account-deletion";
import { IDENTITY_STORAGE_KEY, discardStagedLink } from "@/app/auth/identity";
import { localWriteFailure } from "@/app/lib/local-store";
import { queryCard, CoreCard } from "@/app/lib/core/app-core";
import { isPlaygroundHost } from "@/app/lib/playground-host";

/** 3461eq: what the creation threw — shown on dev only, so a tester can read it on a device without devtools. */
let lastCreateError = "";

/**
 * Why the start stopped.
 *
 * * `corrupt` — an identity blob lies there but cannot be read (it is kept in
 *   quarantine, see `quarantineUnreadableIdentity`).
 * * `storage_full` / `storage_blocked` — creating the identity failed because
 *   the store would not take it; the two differ in who can resolve it.
 * * `no_secure_context` — no WebCrypto (plain-http host): no retry, the same
 *   page fails the same way again.
 * * `other` — anything else that made the creation throw.
 * * `link_pending` — an account switch staged this device's new identity and
 *   the start could not learn whether the server took it (no answer). Nothing
 *   is created; retry asks again (2942aj, `resumeStagedLink`).
 * * `link_refused` — the server answered and does not hold the staged device.
 *   Only the person's press discards the staged copy and starts fresh.
 */
export type BootProblem =
  | "corrupt" | "storage_full" | "storage_blocked" | "no_secure_context" | "other"
  | "link_pending" | "link_refused";

/**
 * Map what `createIdentity` threw onto the reason the screen gives. The rule
 * is the core's (3642q, `core/src/cards/dashboard/boot.rs`); the store door's
 * failure state and `crypto.subtle` are the browser's and go in with it.
 */
export function classifyIdentityCreateError(err: unknown): BootProblem {
  const message = err instanceof Error ? err.message : String(err ?? "");
  lastCreateError = message;
  const failure = localWriteFailure(IDENTITY_STORAGE_KEY);
  const subtle = typeof crypto !== "undefined" && !!crypto.subtle;
  return queryCard<BootProblem>(CoreCard.Dashboard, { boot: { q: "problem", message, failure, subtle } });
}

const TEXT_KEYS: Record<BootProblem, { title: string; body: string }> = {
  corrupt: { title: "bootProblem.corruptTitle", body: "bootProblem.corruptBody" },
  storage_full: { title: "bootProblem.storageFullTitle", body: "bootProblem.storageFullBody" },
  storage_blocked: { title: "bootProblem.storageBlockedTitle", body: "bootProblem.storageBlockedBody" },
  no_secure_context: { title: "bootProblem.noSecureContextTitle", body: "bootProblem.noSecureContextBody" },
  other: { title: "bootProblem.otherTitle", body: "bootProblem.otherBody" },
  link_pending: { title: "bootProblem.linkPendingTitle", body: "bootProblem.linkPendingBody" },
  link_refused: { title: "bootProblem.linkRefusedTitle", body: "bootProblem.linkRefusedBody" },
};

export default function BootProblemScreen({ problem }: { problem: BootProblem }) {
  const { t } = useTranslation();
  const dialogRef = useRef<HTMLDivElement>(null);
  const [emergency, setEmergency] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [wipeLeft, setWipeLeft] = useState(false);

  // Off while the rescue dialog stands — it portals outside this surface and
  // brings its own trap (same reason as in `AccountEndedScreen`).
  useFocusTrap(dialogRef, !deleteOpen);

  const retry = () => {
    setBusy(true);
    window.location.reload();
  };

  /** 2942aj: the person gives up the link the server never took; the reload starts a fresh account. */
  const startFresh = () => {
    setBusy(true);
    discardStagedLink();
    window.location.reload();
  };

  /** The person's own press, twice (here and in the rescue step). */
  const deleteLocally = async () => {
    setBusy(true);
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
    if (!wiped) { setBusy(false); setWipeLeft(true); return; }
    window.location.reload();
  };

  const keys = TEXT_KEYS[problem];
  return (
    <div
      ref={dialogRef}
      tabIndex={-1}
      className="inset-visible z-[55] bg-background overflow-y-auto focus:outline-none"
      role="alertdialog"
      aria-modal="true"
      aria-labelledby={emergency ? LOCK_EMERGENCY_TITLE_ID : "boot-problem-title"}
      aria-describedby={emergency ? undefined : "boot-problem-body"}
    >
      <div className="min-h-full flex items-center justify-center safe-area">
        {emergency ? (
          <LockEmergencyPanel onBack={() => setEmergency(false)} />
        ) : (
          <div className="bg-surface border border-line rounded-2xl p-6 w-full max-w-sm shadow-2xl">
            <div className="flex flex-col items-center text-center">
              <div className="bg-warning-soft p-3 rounded-2xl text-warning mb-3" aria-hidden="true">
                <AlertTriangle size={28} />
              </div>
              <h2 id="boot-problem-title" className="text-lg font-bold text-fg">
                {t(keys.title)}
              </h2>
              <p id="boot-problem-body" className="text-sm text-fg-muted mt-2 leading-relaxed">
                {t(keys.body)}
              </p>
              {isPlaygroundHost() && lastCreateError && (
                <p className="text-xs font-mono text-fg-muted mt-2 break-all">{lastCreateError}</p>
              )}
            </div>

            <div className="mt-5 flex flex-col gap-2">
              {problem !== "no_secure_context" && (
                <Button variant="primary" block disabled={busy} onClick={retry}>
                  <RefreshCw size={16} className={busy ? "animate-spin" : ""} aria-hidden="true" />
                  {t("common.retry")}
                </Button>
              )}
              {problem === "link_refused" && (
                <Button variant="secondary" block disabled={busy} onClick={startFresh}>
                  {t("bootProblem.startFreshAction")}
                </Button>
              )}
              {problem === "corrupt" && (
                <Button variant="danger" block disabled={busy} onClick={() => setDeleteOpen(true)}>
                  {t("settings.accountEndedDelete")}
                </Button>
              )}
              <InlineError>{problem === "corrupt" && wipeLeft ? t("settings.localWipeIncomplete") : null}</InlineError>
            </div>

            <LockEmergencyButton onClick={() => setEmergency(true)} block className="mt-5" />
          </div>
        )}
      </div>

      {problem === "corrupt" && (
        <RescueBeforeWipeDialog
          open={deleteOpen}
          layer="stacked"
          onProceed={() => { void deleteLocally(); }}
          onCancel={() => setDeleteOpen(false)}
        />
      )}
    </div>
  );
}
