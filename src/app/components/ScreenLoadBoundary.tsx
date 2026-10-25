import { Component, type ErrorInfo, type ReactNode } from "react";
import { WifiOff, RefreshCw, TriangleAlert } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import Button from "@/app/components/Button";
import NoticeBox from "@/app/components/NoticeBox";
import { isScreenLoadError } from "@/app/screen-chunks";

/**
 * Fängt einen Bildschirm ab, der sich nicht nachladen lässt.
 *
 * Seit die Bildschirme einzeln nachgeladen werden, kann genau eine neue Sache
 * schiefgehen: das Stück kommt nicht. Die Selbstheilung in `screen-chunks.ts`
 * deckt den Regelfall ab (nach einem Update sind die alten Dateinamen weg — ein
 * frischer Start holt die neuen). Bleibt es trotzdem dabei — kein Netz, oder
 * der eine erlaubte Neustart ist schon verbraucht —, landet der Fehler hier.
 *
 * Ohne diese Grenze fiele er an die App-weite Fehler-Grenze durch, und der
 * Nutzer sähe statt eines Bildschirms eine rote Entwickler-Seite mit
 * Aufruf-Spur. Hier bekommt er einen Satz und einen Knopf.
 *
 * 3200 (audit P3-2): the boundary sits around the whole screen area, so it
 * also catches a screen that crashes in its own render (a corrupt stored
 * record, a bug). That one is not a load failure: a reload or the network does
 * not help, the crash comes back every time. Only an error `withChunkRecovery`
 * marked gets the load texts; any other gets its own sentence and a way out to
 * the start page, and every caught error is written to the console like
 * `AppErrorBoundary` does — a swallowed crash leaves nothing to diagnose.
 */
/** 3836: the last error this boundary caught — an accepted call that finds no chat asks it. */
let lastCaught: { at: number; screen: string; load: boolean; message: string } | null = null;
export function lastScreenError(): typeof lastCaught { return lastCaught; }

export class ScreenLoadBoundary extends Component<
  { children: ReactNode; resetKey?: string; onHome?: () => void },
  { error: unknown }
> {
  state: { error: unknown } = { error: null };

  static getDerivedStateFromError(error: unknown) {
    // `null`/`undefined` thrown would read as „no error" — keep a stand-in.
    return { error: error ?? new Error(String(error)) };
  }

  componentDidCatch(error: unknown, info: ErrorInfo) {
    lastCaught = {
      at: Date.now(),
      screen: this.props.resetKey ?? "?",
      load: isScreenLoadError(error),
      message: error instanceof Error ? error.message : String(error),
    };
    console.error(
      isScreenLoadError(error) ? "[ScreenLoadBoundary] load" : "[ScreenLoadBoundary] crash",
      error,
      info.componentStack,
    );
  }

  componentDidUpdate(prev: { resetKey?: string }) {
    // Wechselt der Bildschirm, ist der alte Fehler nicht mehr die Wahrheit.
    if (this.state.error && prev.resetKey !== this.props.resetKey) {
      this.setState({ error: null });
    }
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    return isScreenLoadError(error)
      ? <ScreenLoadFailed />
      : <ScreenCrashed onHome={this.props.onHome} />;
  }
}

/**
 * A screen that crashed in its own render. No offline hint and no „a restart
 * usually helps": neither is true here. The way on is another screen — the
 * start page; on the start page itself only a reload is left.
 */
function ScreenCrashed({ onHome }: { onHome?: () => void }) {
  const { t } = useTranslation();
  return (
    <div className="min-h-dvh flex items-center justify-center p-6">
      <div className="w-full max-w-sm flex flex-col gap-4">
        <NoticeBox tone="warning" icon={<TriangleAlert size={18} />}>
          <div className="flex flex-col gap-1">
            <span className="font-semibold">{t("screenLoad.crashTitle")}</span>
            <span>{t(onHome ? "screenLoad.crashHint" : "screenLoad.crashHintHome")}</span>
          </div>
        </NoticeBox>
        {onHome ? (
          <Button variant="primary" block onClick={onHome}>
            {t("screenLoad.home")}
          </Button>
        ) : (
          <Button variant="primary" block onClick={() => location.reload()}>
            {t("screenLoad.reload")}
          </Button>
        )}
      </div>
    </div>
  );
}

/**
 * Eigene Komponente, weil eine Fehler-Grenze eine Klasse sein muss und darum
 * keine Haken benutzen kann — die Texte kommen aber aus dem Wortschatz.
 */
function ScreenLoadFailed() {
  const { t } = useTranslation();
  // `navigator.onLine === false` heisst zuverlaessig „kein Netz"; `true` heisst
  // nur „eine Netzwerkkarte ist da". Darum nur der harte Fall wird als offline
  // behandelt (app-weite Konvention).
  const offline = typeof navigator !== "undefined" && navigator.onLine === false;

  // Kein Ansage-Bereich nötig (1745): ersetzt den ganzen Bildschirm — ein Seitenwechsel, die Sprachausgabe liest ohnehin neu.
  return (
    <div className="min-h-dvh flex items-center justify-center p-6">
      <div className="w-full max-w-sm flex flex-col gap-4">
        <NoticeBox tone="warning" icon={offline ? <WifiOff size={18} /> : <RefreshCw size={18} />}>
          <div className="flex flex-col gap-1">
            <span className="font-semibold">{t("screenLoad.title")}</span>
            <span>{offline ? t("screenLoad.offline") : t("screenLoad.retryHint")}</span>
          </div>
        </NoticeBox>
        {/* Ein Neustart und nicht „nochmal versuchen": React merkt sich einen
            fehlgeschlagenen Nachlade-Versuch, ein zweiter Anlauf an derselben
            Stelle scheitert sofort wieder. Der frische Start holt ausserdem die
            aktuellen Dateinamen — und genau daran lag es meistens. */}
        <Button variant="primary" block onClick={() => location.reload()}>
          {t("screenLoad.reload")}
        </Button>
      </div>
    </div>
  );
}
