import { Component, type ReactNode } from "react";
import { WifiOff, RefreshCw } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import Button from "@/app/components/Button";
import NoticeBox from "@/app/components/NoticeBox";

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
 */
export class ScreenLoadBoundary extends Component<
  { children: ReactNode; resetKey?: string },
  { failed: boolean }
> {
  state = { failed: false };

  static getDerivedStateFromError() { return { failed: true }; }

  componentDidUpdate(prev: { resetKey?: string }) {
    // Wechselt der Bildschirm, ist der alte Fehler nicht mehr die Wahrheit.
    if (this.state.failed && prev.resetKey !== this.props.resetKey) {
      this.setState({ failed: false });
    }
  }

  render() {
    return this.state.failed ? <ScreenLoadFailed /> : this.props.children;
  }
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
