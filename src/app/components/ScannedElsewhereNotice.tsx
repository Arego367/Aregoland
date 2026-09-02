/**
 * „Das ist etwas anderes" (1349g) — die eine Antwort auf einen erkannten Code,
 * der nicht zu dieser Stelle gehört.
 *
 * Vorher war das an zwei von vier Stellen gar keine Antwort: ein fremder Code
 * wurde stumm verworfen und die Kamera lief weiter. Wer den richtigen Code vor
 * den falschen Scanner hielt, bekam nichts und erfuhr nicht warum — **P14** in
 * seiner schärfsten Form. An den anderen zwei Stellen stand „ungültig", was
 * ebenfalls nicht stimmte: der Code war gültig, nur eben ein anderer.
 *
 * Darum benennt diese Karte, was da war (`scan.kind…`), statt zu urteilen. Wo
 * die Stelle den Weg dorthin kennt, bietet sie ihn an; wo nicht, sagt sie
 * wenigstens, dass es ihn gibt.
 */

import { QrCode } from "lucide-react";
import Button from "./Button";
import SettingsCard from "./SettingsCard";
import { useTranslation } from "@/i18n/react";
import { scanKindLabelKey, type ScanResult } from "@/app/lib/scan-classify";

interface ScannedElsewhereNoticeProps {
  /** Der erkannte, hier nicht passende Code. */
  result: ScanResult;
  /** Weiter scannen (Kamera neu starten). */
  onRetry: () => void;
  /**
   * Der Weg dorthin, wo dieser Code hingehört — wenn diese Stelle ihn kennt.
   * Fehlt er, bleibt es bei der Benennung: ein Knopf, der nirgendwohin führt,
   * wäre schlechter als keiner.
   */
  onOpen?: () => void;
  /** Beschriftung des Weg-Knopfes, wenn er von der Vorgabe abweicht. */
  openLabel?: string;
}

export default function ScannedElsewhereNotice({ result, onRetry, onOpen, openLabel }: ScannedElsewhereNoticeProps) {
  const { t } = useTranslation();
  const kind = t(scanKindLabelKey(result.type));
  // Ein Code, den auch der zentrale Scanner nicht deuten kann, bekommt den
  // ehrlicheren Satz: hier gibt es keinen Weg, den wir anbieten könnten.
  const unbekannt = result.type === "unknown" || result.type === "contact-failed";

  return (
    <SettingsCard padding="lg" className="space-y-4">
      <div className="flex items-start gap-3">
        <div className="w-12 h-12 rounded-xl bg-surface-2 flex items-center justify-center shrink-0">
          <QrCode size={22} className="text-fg-muted" aria-hidden="true" />
        </div>
        <div className="min-w-0">
          <p className="font-medium text-fg" role="status">
            {unbekannt ? t('scan.unknownHere') : t('scan.otherTitle', { kind })}
          </p>
          {!unbekannt && (
            <p className="text-sm text-fg-muted leading-relaxed mt-1">{t('scan.otherHere')}</p>
          )}
        </div>
      </div>
      <div className="flex gap-3">
        <Button variant="secondary" onClick={onRetry} className="flex-1 border border-line">
          {t('scan.again')}
        </Button>
        {onOpen && !unbekannt && (
          <Button onClick={onOpen} className="flex-1">
            {openLabel ?? t('scan.otherOpen')}
          </Button>
        )}
      </div>
    </SettingsCard>
  );
}
