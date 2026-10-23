import { useEffect, useState } from "react";
import { useTranslation } from "@/i18n/react";
import { GripVertical, HeartHandshake } from "lucide-react";
import AppHeader, { SCREEN_BODY_TOP, SCREEN_EDGE } from "../AppHeader";
import CollapsibleSection from "../CollapsibleSection";
import SectionTile from "../SectionTile";
import Toggle from "../Toggle";
import { SortableList, useSortableItem, moveItem } from "@/app/components/ui/DragDrop";
import { PALETTE_SOFT_CLASS, PALETTE_TEXT_CLASS } from "@/app/lib/palette-color";
import {
  DISCOVER_CATEGORIES_EVENT,
  DISCOVER_CATEGORY_LOOK,
  isDefaultDiscoverCategoryPrefs,
  loadDiscoverCategoryPrefs,
  resetDiscoverCategoryPrefs,
  saveDiscoverCategoryPrefs,
  type DiscoverCategoryId,
  type DiscoverCategoryPref,
} from "@/app/lib/discover-categories";

export type DiscoverSettingsSection = "categories";

interface DiscoverSettingsTabProps {
  onBack: () => void;
  onOpenProfile: () => void;
  onOpenQRCode: () => void;
  onOpenSettings: () => void;
  onOpenHelp?: () => void;
  onOpenSearch: () => void;
  /** 385j: the gear on Entdecken opens the page with „Kategorien" open. */
  initialSection?: DiscoverSettingsSection;
}

// Same drag feel as the start screen lists: pointer after 6 px, finger after a
// 200 ms long press; the keyboard way lives in `SortableList` (0.1.44).
const dragActivation = { distance: 6 };
const dragTouchActivation = { delay: 200, tolerance: 5 };

/** 385j: Einstellungen › Entdecken — which categories show, in which order. All may be off. */
export default function DiscoverSettingsTab({ onBack, onOpenProfile, onOpenQRCode, onOpenSettings, onOpenHelp, initialSection }: DiscoverSettingsTabProps) {
  const { t } = useTranslation();
  const [openSection, setOpenSection] = useState<DiscoverSettingsSection | null>(initialSection ?? null);
  const [prefs, setPrefs] = useState<DiscoverCategoryPref[]>(() => loadDiscoverCategoryPrefs());
  useEffect(() => {
    const refresh = () => setPrefs(loadDiscoverCategoryPrefs());
    window.addEventListener(DISCOVER_CATEGORIES_EVENT, refresh);
    window.addEventListener("storage", refresh);
    return () => {
      window.removeEventListener(DISCOVER_CATEGORIES_EVENT, refresh);
      window.removeEventListener("storage", refresh);
    };
  }, []);

  const update = (next: DiscoverCategoryPref[]) => {
    setPrefs(next);
    saveDiscoverCategoryPrefs(next);
  };
  const toggle = (id: DiscoverCategoryId) =>
    update(prefs.map((p) => (p.id === id ? { ...p, visible: !p.visible } : p)));
  const reset = () => {
    resetDiscoverCategoryPrefs();
    setPrefs(loadDiscoverCategoryPrefs());
  };

  return (
    <div className="flex flex-col h-full w-full bg-background text-fg font-sans">
      <AppHeader
        title={t("dashboard.discover")}
        onBack={onBack}
        onOpenProfile={onOpenProfile}
        onOpenQRCode={onOpenQRCode}
        onOpenSettings={onOpenSettings}
        onOpenHelp={onOpenHelp}
      />

      <div className={`flex-1 overflow-y-auto ${SCREEN_EDGE} pb-4 ${SCREEN_BODY_TOP}`}>
        <div className="max-w-lg mx-auto space-y-4">
          <CollapsibleSection
            variant="card"
            title={t("discover.categories")}
            leading={<SectionTile icon={HeartHandshake} tone="indigo" />}
            isOpen={openSection === "categories"}
            onToggle={() => setOpenSection((cur) => (cur === "categories" ? null : "categories"))}
          >
            <div className="p-4 space-y-3">
              <div className="flex items-start justify-between gap-3">
                <p className="text-xs text-fg-muted leading-relaxed flex-1">{t("discover.categoriesDesc")}</p>
                {!isDefaultDiscoverCategoryPrefs(prefs) && (
                  <button
                    type="button"
                    onClick={reset}
                    className="shrink-0 text-xs text-fg-muted hover:text-fg px-2 py-1 rounded-lg hover:bg-surface-2 transition-colors focus-visible:ring-2 focus-visible:ring-accent min-h-[44px]"
                  >
                    {t("discover.categoriesReset")}
                  </button>
                )}
              </div>
              <SortableList
                items={prefs.map((p) => p.id)}
                onReorder={(from, to) => update(moveItem(prefs, from, to))}
                activation={dragActivation}
                touchActivation={dragTouchActivation}
              >
                <ul className="space-y-2">
                  {prefs.map((pref) => (
                    <CategoryRow key={pref.id} pref={pref} onToggle={() => toggle(pref.id)} />
                  ))}
                </ul>
              </SortableList>
            </div>
          </CollapsibleSection>
        </div>
      </div>
    </div>
  );
}

/** A row in the WeatherValueRow form: grip, soft tile in the category's tone, name, switch. */
function CategoryRow({ pref, onToggle }: { pref: DiscoverCategoryPref; onToggle: () => void }) {
  const { t } = useTranslation();
  const { setNodeRef, handleProps, transform, transition, isDragging } = useSortableItem(pref.id);
  const style = {
    transform,
    transition,
    zIndex: isDragging ? 50 : undefined,
    opacity: isDragging ? 0.95 : 1,
  };
  const look = DISCOVER_CATEGORY_LOOK[pref.id];
  const Icon = look.icon;
  const name = t(look.labelKey);
  return (
    <li
      ref={setNodeRef}
      style={style}
      className={`flex items-center gap-2 px-2 py-2 rounded-xl border border-line min-h-[56px] ${
        isDragging ? "bg-surface-2" : "bg-surface"
      }`}
    >
      <button
        type="button"
        {...handleProps}
        aria-label={t("discover.categoryMove", { name })}
        className="p-2 -ms-2 text-fg-muted hover:text-fg cursor-grab active:cursor-grabbing touch-none focus-visible:ring-2 focus-visible:ring-accent rounded min-h-[44px] min-w-[44px] flex items-center justify-center"
      >
        <GripVertical size={18} aria-hidden="true" />
      </button>
      <div className={`${PALETTE_SOFT_CLASS[look.tone]} p-2 rounded-lg ${PALETTE_TEXT_CLASS[look.tone]} shrink-0`}>
        <Icon size={18} aria-hidden="true" />
      </div>
      <span className="flex-1 text-sm font-medium text-fg truncate">{name}</span>
      <Toggle
        checked={pref.visible}
        onChange={onToggle}
        aria-label={t(pref.visible ? "discover.categoryHide" : "discover.categoryShow", { name })}
      />
    </li>
  );
}
