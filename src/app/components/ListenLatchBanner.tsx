import { Component, useEffect, useState, type ReactNode } from "react";
import { WifiOff } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import Button from "./Button";
import StatusCard from "./StatusCard";
import LiveRegion from "./LiveRegion";
import {
  isListening,
  isListenLatchArmed,
  listenLatchArmedAt,
  listenSetupFailed,
  reportListenSetupFailure,
  LISTEN_LATCH_OPEN_EVENT,
  LISTEN_SETUP_FAILED_EVENT,
  EARLY_EVENTS_OVERFLOW_EVENT,
} from "@/app/lib/listen-latch";
import { earlyEventsOverflowed } from "@/app/lib/early-events";

/**
 * How long the latch may stay shut before the banner says so, without a
 * reported failure. The piece is precached, so it normally arrives within the
 * first second; this bound only catches a setup that hangs without throwing.
 */
export const LISTEN_LATCH_WATCH_MS = 30_000;

/**
 * Catches a background piece that cannot be loaded or that throws while
 * rendering (Deckblatt 1966). It renders nothing either way — the app goes on —
 * but it reports the failure, so the latch stays shut VISIBLY (P14).
 * `withChunkRecovery` in `App.tsx` has already tried the one reload by then.
 */
export class BackgroundBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(err: unknown) {
    reportListenSetupFailure(err);
  }

  render() {
    return this.state.failed ? null : this.props.children;
  }
}

/**
 * „Nachrichten kommen gerade nicht an" — the shared signaling line is shut
 * because the receive wiring did not come up (`listen-latch.ts`).
 *
 * A messenger that quietly does not connect is the worst failure: the user
 * reads it as „nobody wrote". So this stands app-wide as soon as the setup
 * reported a failure, or when the latch is still shut after
 * `LISTEN_LATCH_WATCH_MS`. It names what is going on and who resolves it —
 * reloading, and if that does not help, us (P14). Calm (P13): no blinking, no
 * close button; it ends by itself when the latch opens. The live region stands
 * always, empty while there is nothing to say (0.1.64).
 *
 * The second notice is the bound of `early-events.ts`: more happened before the
 * piece listened than can be kept, so some of it was not carried out. Rare by
 * construction, but never silent (P16) — it stays for the session.
 */
export default function ListenLatchBanner() {
  const { t } = useTranslation();
  const [show, setShow] = useState(() => shouldShow());
  const [overflow, setOverflow] = useState(() => earlyEventsOverflowed());

  useEffect(() => {
    const onOverflow = () => setOverflow(true);
    window.addEventListener(EARLY_EVENTS_OVERFLOW_EVENT, onOverflow);
    return () => window.removeEventListener(EARLY_EVENTS_OVERFLOW_EVENT, onOverflow);
  }, []);

  useEffect(() => {
    if (!isListenLatchArmed() || isListening()) return;
    const update = () => setShow(shouldShow());
    window.addEventListener(LISTEN_LATCH_OPEN_EVENT, update);
    window.addEventListener(LISTEN_SETUP_FAILED_EVENT, update);
    const since = listenLatchArmedAt();
    const rest = since === null ? LISTEN_LATCH_WATCH_MS : Math.max(0, LISTEN_LATCH_WATCH_MS - (performance.now() - since));
    const timer = window.setTimeout(update, rest + 50);
    return () => {
      window.removeEventListener(LISTEN_LATCH_OPEN_EVENT, update);
      window.removeEventListener(LISTEN_SETUP_FAILED_EVENT, update);
      window.clearTimeout(timer);
    };
  }, []);

  return (
    <LiveRegion tone="polite" className="px-3 pt-3">
      {show && (
        <div className="max-w-2xl mx-auto">
          <StatusCard
            tone="warning"
            icon={<WifiOff size={20} aria-hidden="true" />}
            title={t("listenLatch.title")}
            description={t("listenLatch.desc")}
            action={
              <Button size="sm" variant="secondary" onClick={() => location.reload()}>
                {t("listenLatch.reload")}
              </Button>
            }
          />
        </div>
      )}
      {overflow && (
        <div className="max-w-2xl mx-auto mt-2">
          <StatusCard
            tone="warning"
            icon={<WifiOff size={20} aria-hidden="true" />}
            title={t("listenLatch.overflowTitle")}
            description={t("listenLatch.overflowDesc")}
          />
        </div>
      )}
    </LiveRegion>
  );
}

function shouldShow(): boolean {
  if (!isListenLatchArmed() || isListening()) return false;
  if (listenSetupFailed()) return true;
  const since = listenLatchArmedAt();
  return since !== null && performance.now() - since >= LISTEN_LATCH_WATCH_MS;
}
