import { useEffect, useState } from "react";
import { HeartHandshake } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import AppHeader from "./AppHeader";
import { PALETTE_SOLID_CLASS } from "@/app/lib/palette-color";
import { useTileReachable } from "@/app/lib/tile-gate";
import {
  DISCOVER_CATEGORIES_EVENT,
  DISCOVER_CATEGORY_LOOK,
  loadDiscoverCategoryPrefs,
  shownDiscoverCategories,
} from "@/app/lib/discover-categories";

interface DiscoverScreenProps {
  onBack: () => void;
  onOpenProfile: () => void;
  onOpenQRCode: () => void;
  onOpenSettings: () => void;
  onOpenHelp?: () => void;
  /** 385j: the gear in the header — Einstellungen › Entdecken, „Kategorien" open. */
  onOpenDiscoverSettings: () => void;
}

export default function DiscoverScreen({ onBack, onOpenProfile, onOpenQRCode, onOpenSettings, onOpenHelp, onOpenDiscoverSettings }: DiscoverScreenProps) {
  const { t } = useTranslation();

  // 385j: shown categories and their order are this device's choice
  // (Einstellungen › Entdecken); a change there shows here at once.
  const [prefs, setPrefs] = useState(() => loadDiscoverCategoryPrefs());
  useEffect(() => {
    const refresh = () => setPrefs(loadDiscoverCategoryPrefs());
    window.addEventListener(DISCOVER_CATEGORIES_EVENT, refresh);
    window.addEventListener("storage", refresh);
    return () => {
      window.removeEventListener(DISCOVER_CATEGORIES_EVENT, refresh);
      window.removeEventListener("storage", refresh);
    };
  }, []);

  // 2942j: Discover guards itself, like WorldScreen does for the world lever.
  // Whatever way led here (remembered spot, start screen, a level drop while
  // open), below `tile:discover` the screen renders nothing and leaves at once
  // — catalogue rule 1: no lock, no "from 18", no trace.
  const reachable = useTileReachable("discover");
  useEffect(() => {
    if (!reachable) onBack();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reachable]);
  if (!reachable) return null;

  const renderHeader = (title: string, backAction: () => void) => (
    <AppHeader
      title={title}
      onBack={backAction}
      onOpenProfile={onOpenProfile}
      onOpenQRCode={onOpenQRCode}
      onOpenSettings={onOpenSettings}
      onOpenHelp={onOpenHelp}
      discoverTools={{ onSettings: onOpenDiscoverSettings }}
    />
  );

  // 2947d: the screen's own check, behind App's render gate — whoever mounts
  // it, an account below tile:discover sees nothing (`null`; the gate's answer
  // is card 0's). Else the visible rows in this device's order.
  const shown = shownDiscoverCategories(prefs);
  if (shown === null) return null;

  return (
    <div className="flex flex-col h-full w-full bg-background text-fg font-sans relative">
      {renderHeader(t('discover.title'), onBack)}

      <div className="flex-1 overflow-y-auto p-4 pb-24">
        <div className="max-w-lg mx-auto space-y-6">

          {/* Categories in the World row form (0.1.109, exception Discover) —
              display only, no row is tappable, the name only (385). */}
          {shown.length > 0 ? (
            <div className="space-y-2">
              {shown.map(({ id }) => {
                const look = DISCOVER_CATEGORY_LOOK[id];
                const Icon = look.icon;
                return (
                  <div
                    key={id}
                    className="flex items-center gap-3 p-3 min-h-[64px] rounded-2xl bg-surface border border-line"
                  >
                    {/* Voll-deckender Palette-Ton mit weißem Glyph — die
                        dokumentierte Paarung (0.1.2). */}
                    <div
                      className={`shrink-0 w-12 h-12 rounded-xl flex items-center justify-center shadow-md shadow-fg/20 text-white ${PALETTE_SOLID_CLASS[look.tone]}`}
                      aria-hidden="true"
                    >
                      <Icon size={22} />
                    </div>
                    <h3 className="min-w-0 font-semibold text-fg break-words hyphens-auto">{t(look.labelKey)}</h3>
                  </div>
                );
              })}
            </div>
          ) : (
            // All off is allowed — the empty form of ModulePlaceholderTab.
            <div className="flex flex-col items-center justify-center text-center py-16 px-6">
              <div className="bg-icon-indigo-soft text-icon-indigo p-5 rounded-2xl mb-5">
                <HeartHandshake size={32} aria-hidden="true" />
              </div>
              <p className="text-fg-muted text-sm leading-relaxed max-w-sm">{t("discover.allHidden")}</p>
            </div>
          )}

        </div>
      </div>

    </div>
  );
}
