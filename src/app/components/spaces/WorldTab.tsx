// 1383 Phase 3: World-Tab aus SpacesScreen.tsx extrahiert.
// Reine statische Platzhalter-Karte mit Übersetzungen — kein lokaler State.

import { Globe } from "lucide-react";
import { useTranslation } from "react-i18next";

export default function WorldTab() {
  const { t } = useTranslation();
  return (
    <div className="flex flex-col items-center text-center py-10 space-y-5">
      {/* Weiße Aufschrift auf voll-deckendem Palette-Ton (0.1.2) — der Glyph
          erbt sie, ein eigenes `text-fg` darauf wäre der falsche Kontrast. */}
      <div className="w-20 h-20 rounded-full bg-icon-green-solid text-white flex items-center justify-center text-3xl shadow-lg shadow-accent/30">
        <Globe size={36} aria-hidden="true" />
      </div>
      <div className="space-y-2">
        <h2 className="text-xl font-bold text-fg">{t('spaces.worldTitle')}</h2>
        <p className="text-sm text-fg-muted max-w-xs leading-relaxed">{t('spaces.worldDesc')}</p>
      </div>
      <div className="flex flex-wrap justify-center gap-2 max-w-xs">
        {["FSK 6", "FSK 12", "FSK 16", "FSK 18"].map(fsk => (
          <span key={fsk} className="px-2.5 py-1 rounded-lg text-[10px] font-bold bg-surface border border-line text-fg-muted">{fsk}</span>
        ))}
      </div>
      <div className="bg-accent-soft border border-accent/30 rounded-xl p-4 max-w-xs">
        <p className="text-xs text-accent leading-relaxed">{t('spaces.worldPrivacy')}</p>
      </div>
      <span className="px-4 py-2 rounded-full bg-surface border border-line text-xs font-medium text-fg-muted">{t('spaces.comingSoon')}</span>
    </div>
  );
}
