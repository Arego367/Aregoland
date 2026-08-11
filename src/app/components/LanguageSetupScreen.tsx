import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Globe, WifiOff } from "lucide-react";

import { LANGUAGES } from "@/app/lib/languages";
import { formatBytes } from "@/app/lib/storage-limit";
import { localeSize, preferredLanguage, rememberPendingLanguage, setLanguage } from "@/i18n/i18n";
import { reloadWithTransition } from "@/app/lib/boot-splash";
import Button from "./Button";
import NoticeBox from "./NoticeBox";
import ProgressBar from "./ProgressBar";
import RadioCardGroup from "./RadioCardGroup";

/**
 * Sprachwahl beim allerersten Start (Card 0.31).
 *
 * Aras' Vorgabe im Wortlaut: „bei Erstellung ein Nutzer wählt seine Sprache und
 * er sollte informiert werden, dass dies heruntergeladen wird und wie viel Platz
 * es benötigt. Das wars dann mit den Sprachen herunterladen."
 *
 * Darum steht dieser Bildschirm VOR der App und vor jedem Download: die App
 * bündelt keine Sprache mehr vorab (Card 0.30), es ist also noch keine da.
 * Beschriftet ist er aus dem Erst-Start-Wortschatz (boot-strings.ts, englisch) —
 * die einzige Stelle der App mit fest eingebautem Text.
 *
 * Vorausgewählt ist die Sprache des GERÄTS. Die kommt aus dem Browser bzw. der
 * Hülle selbst: kein Server, keine Ortung, nichts über die Leitung. Ist sie
 * keine unserer 27, steht Englisch vorne.
 *
 * Die Größe je Eintrag ist die ECHTE (beim Bauen gemessen, `locales.generated.ts`)
 * — keine eingetippte Zahl, die beim nächsten Übersetzungs-Nachschub falsch ist.
 */
interface Props {
  /** Läuft, sobald die Sprache geladen und gemerkt ist. */
  onDone: () => void;
}

export default function LanguageSetupScreen({ onDone }: Props) {
  const { t } = useTranslation();
  const [selected, setSelected] = useState<string>(() => preferredLanguage());
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  const options = useMemo(
    () =>
      LANGUAGES.map((lang) => {
        const size = localeSize(lang.code);
        return {
          value: lang.code,
          label: lang.name,
          // Der Download ist das, was der Nutzer wirklich zahlt (übertragene
          // Größe, nicht die entpackte) — und die Zahl steht an JEDEM Eintrag,
          // nicht nur am gewählten: sonst müsste man durchklicken, um zu
          // vergleichen.
          description: size ? t("boot.size", { size: formatBytes(size.gzipBytes) }) : undefined,
          icon: <span className="text-xl" aria-hidden="true">{lang.flag}</span>,
        };
      }),
    [t],
  );

  const confirm = async () => {
    // Nach einem Fehlversuch geht derselbe Weg in dieser Sitzung nicht mehr
    // (der Browser hält den gescheiterten Ladeversuch fest) — dann ist der
    // Knopf ein frischer Start, der die Wahl mitnimmt.
    if (failed) {
      rememberPendingLanguage(selected);
      reloadWithTransition();
      return;
    }
    setBusy(true);
    try {
      await setLanguage(selected);
      onDone();
    } catch {
      // Der bewusst in Kauf genommene Fall (Aras' Entscheidung): ohne Netz gibt
      // es diese Sprache nicht. Sichtbar sagen — nicht still scheitern und
      // schon gar nicht heimlich auf eine andere Sprache springen.
      setFailed(true);
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-background text-fg font-sans overflow-y-auto">
      <div className="min-h-full flex flex-col items-center justify-center p-4">
        <div className="w-full max-w-lg space-y-4">
          <div className="flex items-center gap-3">
            <span className="flex size-11 items-center justify-center rounded-2xl bg-accent-soft text-accent" aria-hidden="true">
              <Globe size={22} />
            </span>
            <h1 className="text-xl font-semibold">{t("boot.chooseLanguage")}</h1>
          </div>

          <p className="text-sm text-fg-muted">{t("boot.hint")}</p>

          <div className="max-h-[50vh] overflow-y-auto">
            <RadioCardGroup
              ariaLabel={t("boot.chooseLanguage")}
              value={selected}
              onChange={setSelected}
              options={options}
              disabled={busy}
            />
          </div>

          {failed && (
            <NoticeBox tone="warning" icon={<WifiOff size={14} aria-hidden="true" />}>
              {t("boot.needsInternet")}
            </NoticeBox>
          )}

          {busy ? (
            <ProgressBar form="indeterminate" label={t("boot.loading")} />
          ) : (
            <Button variant="primary" block onClick={confirm}>
              {failed ? t("boot.retry") : t("boot.continue")}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
