import { useTranslation } from "react-i18next";
import { themeShareSummary, type ThemeConfig } from "@/app/lib/theme";

/**
 * Klartext-Vorschau eines geteilten Themes (405f): listet jede Stil-Einstellung
 * mit ihrem Wert, damit der Empfänger genau sieht, was er übernimmt, bevor er
 * tippt. Reine Anzeige — übersetzt die Schlüssel aus `themeShareSummary`.
 */
export default function ThemeSharePreview({ config }: { config: ThemeConfig }) {
  const { t } = useTranslation();
  return (
    <dl className="rounded-xl border border-line bg-surface-2 divide-y divide-line">
      {themeShareSummary(config).map(({ labelKey, valueKey }) => (
        <div key={labelKey} className="flex items-center justify-between gap-3 px-3 py-2">
          <dt className="text-xs text-fg-muted">{t(labelKey)}</dt>
          <dd className="text-xs font-medium text-fg text-end">{t(valueKey)}</dd>
        </div>
      ))}
    </dl>
  );
}
