import { useState, useSyncExternalStore } from "react";
import { RefreshCw, X } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import Button from "./Button";
import LiveRegion from "./LiveRegion";
import { BannerEntry } from "./BannerRow";
import { applyVersionUpdate, isUpdateReady, subscribeUpdateReady } from "@/app/lib/version-sync";
import { isEmbeddedShell } from "@/app/lib/server-base";
import { isNativeShell } from "@/app/lib/native/bridge";

/**
 * „Neue Version bereit" — state `update-ready` of the banner row (card 0.1.79,
 * Aras 4193o, sheet `Neustart-Hinweis-4193.html`).
 *
 * The new content has been fetched in the background and lies ready, but this
 * session still shows the old one ({@link isUpdateReady}). Without the row a
 * finished change stayed invisible until a second real start, and on Windows
 * the X only hides the app (4193k).
 *
 * The button is the existing restart path ({@link applyVersionUpdate}): the
 * PC app restarts its shell onto the staged version, the web reloads onto the
 * warmed service worker. It never restarts by itself — only on the tap
 * (Support #91: a restart throws away half-written text). The cross holds in
 * memory only; the next start shows the new version anyway.
 *
 * Not on the phone app (4193q): it has no self-restart, and a reload keeps
 * serving the version the process started with — the button would land in the
 * same old version and the row would come straight back.
 */
export function updateReadyRestartable(): boolean {
  return !(isEmbeddedShell() && isNativeShell());
}

/**
 * The entry itself, with its two states of its own (dismissed, restarting).
 * `onRestart` is the restart path; the test app's scenario hands a stand-in so
 * it can tap without restarting the device (`connection.update-ready`).
 */
export function UpdateReadyEntry({ onRestart }: { onRestart: () => Promise<void> }) {
  const { t } = useTranslation();
  const [dismissed, setDismissed] = useState(false);
  const [restarting, setRestarting] = useState(false);

  const handleRestart = () => {
    if (restarting) return;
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
      description={t("version.updateReadyDesc")}
      actions={
        <Button variant="secondary" size="sm" onClick={handleRestart} disabled={restarting}>
          {restarting ? t("version.updateReadyRestarting") : t("version.updateReadyRestart")}
        </Button>
      }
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

export default function UpdateReadyBanner() {
  const ready = useSyncExternalStore(subscribeUpdateReady, isUpdateReady, () => false);
  // The announcement area stands always (0.1.64) — empty instead of gone, or
  // the row would arrive silent mid-session (same build as its neighbours).
  return (
    <LiveRegion tone="polite">
      {ready && updateReadyRestartable() && <UpdateReadyEntry onRestart={applyVersionUpdate} />}
    </LiveRegion>
  );
}
