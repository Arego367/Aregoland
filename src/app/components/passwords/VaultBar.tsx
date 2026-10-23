import { useEffect, useRef } from "react";
import { ChevronDown, ListFilter, Plus, Search, Settings, X } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import AppMenu, { type AppMenuAction } from "../AppMenu";
import Button from "../Button";
import TextField from "../TextField";
import { SCREEN_EDGE } from "../AppHeader";
import { cn } from "../ui/utils";

/**
 * The vault's bar under the header (`0 App Module.md` 0.1.108,
 * `Tresor-Leiste-597.html`, Aras 597at/597cg/597ck): the filter as an icon-only
 * select button, „+ Neu", then magnifier and — right of it — the gear. The
 * header keeps only title and profile picture.
 *
 * An active filter shows on the button only (accent face + dot); there is no
 * line above the list (Aras Q219). The magnifier puts the search row in the
 * bar's place; ✕ clears and closes, as in Alltag.
 */

export interface VaultBarFilter {
  value: string;
  label: string;
}

export default function VaultBar({
  filters,
  current,
  onFilter,
  onEditFilters,
  onNew,
  onSettings,
  query,
  onQuery,
  searchOpen,
  onSearchOpen,
}: {
  /** Built-in filters shown in the menu, then the own ones. */
  filters: { builtin: VaultBarFilter[]; own: VaultBarFilter[] };
  current: string;
  onFilter: (value: string) => void;
  onEditFilters: () => void;
  onNew: () => void;
  onSettings: () => void;
  query: string;
  onQuery: (q: string) => void;
  searchOpen: boolean;
  onSearchOpen: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const all = [...filters.builtin, ...filters.own];
  const currentLabel = all.find((f) => f.value === current)?.label ?? filters.builtin[0]?.label ?? "";
  const active = current !== "all";
  const searchRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (searchOpen) searchRef.current?.querySelector("input")?.focus();
  }, [searchOpen]);

  if (searchOpen) {
    return (
      <div ref={searchRef} className={`${SCREEN_EDGE} pt-1 pb-1 flex items-center gap-1 bg-background border-b border-line`}>
        <TextField form="search" ariaLabel={t("passwords.search")} placeholder={t("passwords.search")} value={query} onChange={onQuery} className="flex-1 min-w-0" />
        <Button
          variant="ghost"
          size="icon"
          className="rounded-xl"
          aria-label={t("common.close")}
          onClick={() => {
            onQuery("");
            onSearchOpen(false);
          }}
        >
          <X size={19} aria-hidden="true" />
        </Button>
      </div>
    );
  }

  const actions: AppMenuAction[] = [
    ...filters.builtin.map((f) => ({ id: `f-${f.value}`, label: f.label, active: f.value === current, onClick: () => onFilter(f.value) })),
    ...filters.own.map((f, i) => ({
      id: `f-${f.value}`,
      label: f.label,
      active: f.value === current,
      separatorBefore: i === 0,
      onClick: () => onFilter(f.value),
    })),
    { id: "edit-filters", label: t("passwords.filterEdit"), separatorBefore: true, onClick: onEditFilters },
  ];

  return (
    <div className={`${SCREEN_EDGE} pt-1 pb-1 flex items-center gap-1 bg-background`}>
      <AppMenu
        align="start"
        actions={actions}
        trigger={
          <button
            type="button"
            className="shrink-0 inline-flex items-center min-h-[44px] focus-visible:outline-none group"
          >
            <span className="sr-only">{t("passwords.filterButton", { name: currentLabel })}</span>
            <span
              className={cn(
                "relative inline-flex items-center gap-1 min-h-[36px] ps-2 pe-1.5 rounded-lg border text-sm font-semibold whitespace-nowrap group-focus-visible:ring-2 group-focus-visible:ring-accent",
                active ? "border-accent bg-accent-soft text-accent" : "border-line-strong bg-surface-2 text-fg group-hover:border-fg-muted",
              )}
            >
              <ListFilter size={17} aria-hidden="true" />
              <ChevronDown size={15} aria-hidden="true" />
              {active && <span className="absolute -top-1 -end-1 w-2.5 h-2.5 rounded-full bg-accent border-2 border-background" aria-hidden="true" />}
            </span>
          </button>
        }
      />
      <button
        type="button"
        onClick={onNew}
        className="shrink-0 inline-flex items-center min-h-[44px] focus-visible:outline-none group"
      >
        <span className="inline-flex items-center gap-1 min-h-[36px] ps-2 pe-2.5 rounded-lg border border-line-strong bg-surface-2 text-sm font-semibold text-accent whitespace-nowrap group-hover:border-fg-muted group-focus-visible:ring-2 group-focus-visible:ring-accent">
          <Plus size={16} aria-hidden="true" />
          {t("passwords.barNew")}
        </span>
      </button>
      <span className="flex-1" />
      <Button variant="ghost" size="icon" className="rounded-xl" aria-label={t("common.search")} onClick={() => onSearchOpen(true)}>
        <Search size={19} aria-hidden="true" />
      </Button>
      <Button variant="ghost" size="icon" className="rounded-xl" aria-label={t("passwords.settingsTitle")} onClick={onSettings}>
        <Settings size={19} aria-hidden="true" />
      </Button>
    </div>
  );
}
