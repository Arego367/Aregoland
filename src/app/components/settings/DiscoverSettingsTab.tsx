import { useEffect, useState } from "react";
import { useTranslation } from "@/i18n/react";
import { GripVertical } from "lucide-react";
import AppHeader, { SCREEN_BODY_TOP, SCREEN_EDGE } from "../AppHeader";
import Toggle from "../Toggle";
import { Group } from "./SettingsGroup";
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

interface DiscoverSettingsTabProps {
  onBack: () => void;
  onOpenProfile: () => void;
  onOpenQRCode: () => void;
  onOpenSettings: () => void;
  onOpenHelp?: () => void;
  onOpenSearch: () => void;
}

// Same drag feel as the start screen lists: pointer after 6 px, finger after a
// 200 ms long press; the keyboard way lives in `SortableList` (0.1.44).
const dragActivation = { distance: 6 };
const dragTouchActivation = { delay: 200, tolerance: 5 };

/** 385j: Einstellungen › Entdecken — which categories show, in which order. All may be off. */
export default function DiscoverSettingsTab({ onBack, onOpenProfile, onOpenQRCode, onOpenSettings, onOpenHelp }: DiscoverSettingsTabProps) {
  const { t } = useTranslation();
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
          {/* 4951f: like the Kacheln group of App Einstellungen — the rows stand
              straight in the card, „Auf Standard zurücksetzen" in the head. */}
          <Group
            title={t("discover.categories")}
            aside={!isDefaultDiscoverCategoryPrefs(prefs) ? (
              <button
                type="button"
                onClick={reset}
                className="text-end text-xs text-fg-muted hover:text-fg px-2 rounded-lg hover:bg-surface-2 transition-colors focus-visible:ring-2 focus-visible:ring-accent min-h-[44px] -my-3"
              >
                {t("discover.categoriesReset")}
              </button>
            ) : undefined}
          >
            <SortableList
              items={prefs.map((p) => p.id)}
              onReorder={(from, to) => update(moveItem(prefs, from, to))}
              activation={dragActivation}
              touchActivation={dragTouchActivation}
            >
              <ul aria-label={t("discover.categories")} className="divide-y divide-line">
                {prefs.map((pref) => (
                  <CategoryRow key={pref.id} pref={pref} onToggle={() => toggle(pref.id)} />
                ))}
              </ul>
            </SortableList>
          </Group>
        </div>
      </div>
    </div>
  );
}

/** A row of the KATEGORIEN card (4951f): grip, soft tile in the category's tone, name, switch — no border of its own, the card's divider splits. */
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
      className={`flex items-center gap-2 px-3 py-1 min-h-[56px] ${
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
      <span className="flex-1 min-w-0 text-sm font-medium text-fg break-words hyphens-auto">{name}</span>
      <Toggle
        checked={pref.visible}
        onChange={onToggle}
        aria-label={t(pref.visible ? "discover.categoryHide" : "discover.categoryShow", { name })}
      />
    </li>
  );
}
