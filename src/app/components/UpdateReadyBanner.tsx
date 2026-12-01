import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { RefreshCw, X } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import Button from "./Button";
import LiveRegion from "./LiveRegion";
import { BannerEntry } from "./BannerRow";
import { applyVersionUpdate, isUpdateNoticeDue, subscribeUpdateNotice } from "@/app/lib/version-sync";
import { isEmbeddedShell } from "@/app/lib/server-base";
import { getShellInfo } from "@/app/lib/native/bridge";

/**
 * „Neue Version bereit" — state `update-ready` of the banner row (card 0.1.79,
 * Aras 4193o, sheet `Neustart-Hinweis-4193.html`).
 *
 * The new content has been fetched in the background and lies ready, but this
 * session still shows the old one. Since 5548 (Aras 5548p) the row waits until
 * that has lasted 24 h ({@link isUpdateNoticeDue}); before, the silent restart
 * after 10 minutes in the background takes the new version unseen. Without the row a
 * finished change stayed invisible until a second real start, and on Windows
 * the X only hides the app (4193k).
 *
 * The button is the existing restart path ({@link applyVersionUpdate}): the
 * PC app restarts its shell onto the staged version, the web reloads onto the
 * warmed service worker. It never restarts by itself — only on the tap
 * (Support #91: a restart throws away half-written text). The cross holds in
 * memory only; the next start shows the new version anyway.
 *
 * The phone app (4193u, Aras 4193t): a reload keeps serving the version the
 * process started with, so the button needs the app's own restart. A phone app
 * that reports it (`selfRestart`) gets the same row as the PC; an older one —
 * until it is updated — gets the row without a button, asking to close the app
 * and open it again, with only the cross.
 */
export function updateReadyRestartable(): boolean {
  const phone = isEmbeddedShell() ? getShellInfo() : null;
  return !phone || phone.selfRestart === true;
}

/**
 * The entry itself, with its two states of its own (dismissed, restarting).
 * `onRestart` is the restart path, `null` where there is none (an older phone
 * app): then the row asks to close and reopen the app and carries no button.
 * The test app's scenario hands a stand-in so it can tap without restarting the
 * device (`connection.update-ready`).
 */
export function UpdateReadyEntry({ onRestart }: { onRestart: (() => Promise<void>) | null }) {
  const { t } = useTranslation();
  const [dismissed, setDismissed] = useState(false);
  const [restarting, setRestarting] = useState(false);

  const handleRestart = () => {
    if (restarting || !onRestart) return;
    setRestarting(true);
    // A restart that did not happen (no staged version after all, a refused
    // relaunch) gives the button back instead of leaving it grey.
    void onRestart().catch(() => setRestarting(false));
  };

  if (dismissed) return null;
  return (
    <BannerEntry
      id="update-ready"
      tone="accent"
      icon={<RefreshCw size={20} aria-hidden="true" />}
      title={t("version.updateReadyTitle")}
      description={onRestart ? t("version.updateReadyDesc") : t("version.updateReadyDescReopen")}
      actions={onRestart && (
        <Button variant="secondary" size="sm" onClick={handleRestart} disabled={restarting}>
          {restarting ? t("version.updateReadyRestarting") : t("version.updateReadyRestart")}
        </Button>
      )}
      dismiss={
        <Button
          variant="ghost"
          size="icon"
          onClick={() => setDismissed(true)}
          aria-label={t("version.updateReadyDismissAria")}
        >
          <X size={18} aria-hidden="true" />
        </Button>
      }
    />
  );
}

/**
 * When the ready state may enter the row (5408, Aras, sheet
 * `Neustart-Zeile-Fehltipp-Fassung2-5408.html`): a version that turns ready
 * mid-screen waits until the next change of screen (`screen` changes) or the
 * app's return to the foreground (`visibilitychange` → visible), whichever
 * comes first. Until then nothing in the row moves — a row arriving at once
 * pushed the content down and the full-width button landed under a finger
 * that was about to tap something else (P13, the fixed order of the row).
 * Ready already at mount (the first render after a start) shows at once.
 * The gate holds both forms (with button, and the reopen form without).
 */
export function useUpdateReadyShown(ready: boolean, screen: string): boolean {
  const [shown, setShown] = useState(ready);
  const readyRef = useRef(ready);
  readyRef.current = ready;
  // The change of screen is read during render, not in an effect (5568): a
  // state set from a passive effect renders a tick later, so the row came one
  // frame after the new screen and the scenario's synchronous read found none.
  const [seenScreen, setSeenScreen] = useState(screen);
  if (screen !== seenScreen) {
    setSeenScreen(screen);
    if (ready && !shown) setShown(true);
  }
  useEffect(() => {
    if (shown) return;
    const onVisible = () => {
      if (document.visibilityState === "visible" && readyRef.current) setShown(true);
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [shown]);
  return shown && ready;
}

/**
 * The gated row: `ready` as reported, `screen` the screen now open. The test
 * app's scenario renders it with its own `ready` (`connection.update-ready`).
 */
export function UpdateReadyGate({ ready, screen, children }: { ready: boolean; screen: string; children: ReactNode }) {
  return <>{useUpdateReadyShown(ready, screen) && children}</>;
}

export default function UpdateReadyBanner({ screen }: { screen: string }) {
  const ready = useSyncExternalStore(subscribeUpdateNotice, isUpdateNoticeDue, () => false);
  // The announcement area stands always (0.1.64) — empty instead of gone, or
  // the row would arrive silent mid-session (same build as its neighbours).
  return (
    <LiveRegion tone="polite">
      <UpdateReadyGate ready={ready} screen={screen}>
        <UpdateReadyEntry onRestart={updateReadyRestartable() ? applyVersionUpdate : null} />
      </UpdateReadyGate>
    </LiveRegion>
  );
}
