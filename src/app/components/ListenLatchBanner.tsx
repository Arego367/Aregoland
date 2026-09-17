import { Component, Suspense, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { WifiOff } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import Button from "./Button";
import StatusCard from "./StatusCard";
import LiveRegion from "./LiveRegion";
import {
  listenLatchReasonKeys,
  reportListenSetupFailure,
  EARLY_EVENTS_OVERFLOW_EVENT,
} from "@/app/lib/listen-latch";
import { useListenLatchFailure } from "@/app/hooks/use-listen-latch-failure";
import { earlyEventsOverflowed } from "@/app/lib/early-events";
import { writeListenNoticeBottom } from "@/app/lib/listen-notice-inset";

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
 * below gets shorter instead of covered. Nothing can scroll it away (`#root`
 * clips instead of hiding, `app-lock.css`), and nothing fixed to the window lies
 * over it: its lower edge is the top of every overlay form
 * (`listen-notice-inset.ts`, 1966af).
 *
 * A messenger that quietly does not connect is the worst failure: the user
 * reads it as „nobody wrote". So this stands app-wide as soon as the setup
 * reported a failure, or when the latch is still shut after
 * `LISTEN_LATCH_WATCH_MS` (`listen-latch.ts`). It names what is going on and who resolves it —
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
  // Kam das Stück gar nicht, fehlen nicht nur Nachrichten und Anrufe, sondern
  // auch jede Fläche darin (Kontakt-Details, Anruf-Fenster, Dialoge) — ein Tipp
  // darauf tut dann nichts, und genau das muss hier stehen (P14). Welcher Text
  // gilt, sagt `listenLatchReasonKeys` — dieselbe Stelle, die ein Anruf fragt.
  const reason = listenLatchReasonKeys(useListenLatchFailure());
  const [overflow, setOverflow] = useState(() => earlyEventsOverflowed());

  useEffect(() => {
    const onOverflow = () => setOverflow(true);
    window.addEventListener(EARLY_EVENTS_OVERFLOW_EVENT, onOverflow);
    return () => window.removeEventListener(EARLY_EVENTS_OVERFLOW_EVENT, onOverflow);
  }, []);

  // 1966af: Die Unterkante des Hinweises an <html> schreiben — ab dort beginnt
  // jede Fläche, die über der App liegt. Ohne Hinweis ist die Zeile 0 hoch
  // (leerer Ansage-Bereich), dann gilt 0 und nichts verschiebt sich.
  const rowRef = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    const row = rowRef.current;
    if (!row) return;
    const write = () => {
      const r = row.getBoundingClientRect();
      writeListenNoticeBottom(r.height > 0 ? r.bottom : 0);
    };
    write();
    const observer = new ResizeObserver(write);
    observer.observe(row);
    window.addEventListener("resize", write);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", write);
      writeListenNoticeBottom(0);
    };
  }, []);

  return (
    <div ref={rowRef} className="shrink-0">
    <LiveRegion tone="polite" className="px-3 pt-3">
      {reason && (
        <div className="max-w-2xl mx-auto">
          <StatusCard
            tone="warning"
            icon={<WifiOff size={20} aria-hidden="true" />}
            title={t(reason.title)}
            description={t(reason.desc)}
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
    </div>
  );
}
