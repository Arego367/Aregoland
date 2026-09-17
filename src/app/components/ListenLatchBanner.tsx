import { Component, Suspense, useEffect, useState, type ReactNode } from "react";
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
  listenSetupFailureKind,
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

/** Marks an error as „the background piece could not be loaded" (see `App.tsx`). */
export const PIECE_LOAD_ERROR = Symbol("aregoland.backgroundPieceLoad");

/** Tag a failed import of the background piece, so a boundary can tell it apart. */
export function markPieceLoadError(err: unknown): never {
  if (err && typeof err === "object") (err as Record<symbol, unknown>)[PIECE_LOAD_ERROR] = true;
  throw err;
}

function isPieceLoadError(err: unknown): boolean {
  return !!err && typeof err === "object" && (err as Record<symbol, unknown>)[PIECE_LOAD_ERROR] === true;
}

/**
 * Catches a background piece — or one of its surfaces — that cannot be LOADED
 * (Deckblatt 1966). It renders nothing then and the app goes on, but it reports
 * the failure, so a shut latch is visible (P14). `withChunkRecovery` in
 * `App.tsx` has already tried the one reload by then.
 *
 * Any OTHER error is thrown on unchanged: a surface with a bug in its own render
 * reaches the app-wide error boundary, exactly as when it lived in `App.tsx`. A
 * boundary that swallowed every error would turn a crash into a silently
 * missing dialog.
 */
export class BackgroundBoundary extends Component<{ children: ReactNode }, { error: unknown }> {
  state: { error: unknown } = { error: null };

  static getDerivedStateFromError(error: unknown) {
    return { error };
  }

  componentDidCatch(err: unknown) {
    if (isPieceLoadError(err)) reportListenSetupFailure(err, "load");
  }

  render() {
    if (this.state.error) {
      if (!isPieceLoadError(this.state.error)) throw this.state.error;
      return null;
    }
    return this.props.children;
  }
}

/**
 * A surface from the background piece, rendered where `App.tsx` needs it: its
 * own Suspense (nothing else of the app waits for it) and its own boundary.
 * Until the piece has arrived — right after the first paint — it renders
 * nothing; it never shows a loading state.
 */
export function AfterPaint({ children }: { children: ReactNode }) {
  return (
    <BackgroundBoundary>
      <Suspense fallback={null}>{children}</Suspense>
    </BackgroundBoundary>
  );
}

/**
 * „Nachrichten kommen gerade nicht an" — the shared signaling line is shut
 * because the receive wiring did not come up (`listen-latch.ts`).
 *
 * WHERE IT STANDS. `App.tsx` renders it as the first row of the app shell, ABOVE
 * the screen area, not among the screens' banners: a chat fills its area and
 * scrolls to its newest message, and a notice inside that area ended up above
 * the visible part — hidden exactly where the user notices that nobody writes
 * (measured, 1966r). As its own row it stays on every screen and the screen
 * below gets shorter instead of covered.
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
  // Kam das Stück gar nicht, fehlen nicht nur Nachrichten und Anrufe, sondern
  // auch jede Fläche darin (Kontakt-Details, Anruf-Fenster, Dialoge) — ein Tipp
  // darauf tut dann nichts, und genau das muss hier stehen (P14).
  const loadFailed = show && listenSetupFailureKind() === "load";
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
    <LiveRegion tone="polite" className="px-3 pt-3 shrink-0">
      {show && (
        <div className="max-w-2xl mx-auto">
          <StatusCard
            tone="warning"
            icon={<WifiOff size={20} aria-hidden="true" />}
            title={t(loadFailed ? "listenLatch.loadTitle" : "listenLatch.title")}
            description={t(loadFailed ? "listenLatch.loadDesc" : "listenLatch.desc")}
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
