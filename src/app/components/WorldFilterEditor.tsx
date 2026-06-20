import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Search, Trash2, X } from "lucide-react";
import {
  CenteredDialog,
  DialogTitle,
  ConfirmDialog,
} from "./ui/AppDialog";
import Button from "./Button";
import SettingsCard from "./SettingsCard";
import Toggle from "./Toggle";
import { saveFilter, removeFilter } from "@/app/lib/world-storage";
import {
  broadcastFilterUpsert,
  broadcastFilterRemove,
} from "@/app/lib/world-sync";
import { createContentSource } from "@/app/lib/world-content-source";
import { loadFsk, type FskLevel } from "@/app/auth/fsk";
import type {
  WorldContentType,
  WorldDisplayMode,
  WorldFilter,
  WorldSortMode,
} from "@/app/lib/world-types";
import { WORLD_GRADIENTS, WORLD_ICON_OPTIONS } from "@/app/lib/world-ui";

interface WorldFilterEditorProps {
  filter: WorldFilter;
  onClose: () => void;
}

const FSK_LEVELS: FskLevel[] = [6, 12, 16, 18];
const SORT_MODES: WorldSortMode[] = ["newest", "oldest", "shortest", "longest"];
const CONTENT_TYPES: WorldContentType[] = ["video", "audio", "text", "mixed"];
const DISPLAY_MODES: WorldDisplayMode[] = ["cards", "rows", "grid", "list"];

export default function WorldFilterEditor({
  filter,
  onClose,
}: WorldFilterEditorProps) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState<WorldFilter>(filter);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [showQuery, setShowQuery] = useState("");

  // Konto-FSK ist die Obergrenze: ein Override darf nur strenger (≤ Konto) sein.
  const accountFsk = loadFsk()?.level ?? 0;

  const source = createContentSource(draft.source);
  const broadcasters = source.listBroadcasters();
  const categories = source.listCategories();
  const allShows = source.listShows();
  const matchingShows = source.listShows(showQuery);
  const isNew = !filter.name && draft.createdAt === draft.updatedAt;

  const update = <K extends keyof WorldFilter>(key: K, value: WorldFilter[K]) => {
    setDraft((d) => ({ ...d, [key]: value }));
  };

  const toggleInList = <T,>(list: T[], item: T): T[] =>
    list.includes(item) ? list.filter((x) => x !== item) : [...list, item];

  const handleSave = () => {
    const trimmed: WorldFilter = {
      ...draft,
      name: draft.name.trim() || t("world.filterDefaultName"),
      // Override darf nie über dem Konto-FSK liegen — sonst lockern statt verschärfen.
      fskOverride:
        draft.fskOverride !== undefined && draft.fskOverride > accountFsk
          ? undefined
          : draft.fskOverride,
      hideKeywords: draft.hideKeywords
        .map((k) => k.trim())
        .filter((k) => k.length > 0),
    };
    const saved = saveFilter(trimmed);
    broadcastFilterUpsert(saved, isNew ? "add" : "update");
    onClose();
  };

  const handleDelete = () => {
    removeFilter(draft.id);
    broadcastFilterRemove(draft.id);
    setConfirmDelete(false);
    onClose();
  };

  return (
    <>
      <CenteredDialog
        open
        onClose={onClose}
        size="lg"
        padding="none"
        ariaLabel={t("world.filterEditorTitle")}
      >
        <div className="flex flex-col max-h-[90vh]">
          <header className="flex items-center justify-between p-4 border-b border-gray-700 shrink-0">
            <DialogTitle className="text-lg font-bold text-white">
              {isNew ? t("world.filterEditorNew") : t("world.filterEditorEdit")}
            </DialogTitle>
            <button
              type="button"
              onClick={onClose}
              aria-label={t("common.close")}
              className="w-11 h-11 rounded-full flex items-center justify-center text-gray-400 hover:bg-gray-800 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
            >
              <X size={20} aria-hidden="true" />
            </button>
          </header>

          <div className="flex-1 overflow-y-auto p-4 space-y-5">
            {/* Name */}
            <Section title={t("world.fieldName")}>
              <input aria-label={t("world.fieldNamePlaceholder")}
                type="text"
                value={draft.name}
                onChange={(e) => update("name", e.target.value)}
                placeholder={t("world.fieldNamePlaceholder")}
                className="w-full bg-gray-800 border border-gray-700 rounded-xl p-3 text-white placeholder-gray-500 focus:outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500"
              />
            </Section>

            {/* Icon */}
            <Section title={t("world.fieldIcon")}>
              <div className="grid grid-cols-5 gap-2">
                {WORLD_ICON_OPTIONS.map(({ key, icon: Icon }) => {
                  const active = draft.icon === key;
                  return (
                    <button
                      key={key}
                      type="button"
                      onClick={() => update("icon", key)}
                      aria-label={t("world.fieldIconChoose", { name: key })}
                      aria-pressed={active}
                      className={`w-11 h-11 rounded-xl flex items-center justify-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
                        active
                          ? "bg-blue-600 text-white"
                          : "bg-gray-800 text-gray-300 hover:bg-gray-700"
                      }`}
                    >
                      <Icon size={20} aria-hidden="true" />
                    </button>
                  );
                })}
              </div>
            </Section>

            {/* Gradient / Farbe */}
            <Section title={t("world.fieldGradient")}>
              <div className="grid grid-cols-4 gap-2">
                {WORLD_GRADIENTS.map((g) => {
                  const active = draft.gradient === g;
                  return (
                    <button
                      key={g}
                      type="button"
                      onClick={() => update("gradient", g)}
                      aria-label={t("world.fieldGradientChoose")}
                      aria-pressed={active}
                      className={`h-11 rounded-xl bg-gradient-to-br ${g} relative focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
                        active ? "ring-2 ring-white" : ""
                      }`}
                    />
                  );
                })}
              </div>
            </Section>

            {/* Quelle */}
            <Section title={t("world.fieldSource")}>
              <SettingsCard padding="sm">
                <div className="px-2 py-1 text-sm text-white">
                  {t("world.sourceArdZdf")}
                </div>
                <div className="px-2 pb-1 text-xs text-gray-400">
                  {t("world.fieldSourceHint")}
                </div>
              </SettingsCard>
            </Section>

            {/* Sender */}
            <Section title={t("world.fieldBroadcasters")}>
              <div className="space-y-3">
                {(["ard", "zdf"] as const).map((group) => {
                  const groupBroadcasters = broadcasters.filter((b) => b.group === group);
                  return (
                    <div key={group}>
                      <div className="text-xs font-semibold uppercase tracking-wider text-gray-500 mb-2">
                        {group === "ard" ? "ARD" : "ZDF"}
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {groupBroadcasters.map((b) => {
                          const active = draft.broadcasters.includes(b.id);
                          return (
                            <button
                              key={b.id}
                              type="button"
                              onClick={() =>
                                update("broadcasters", toggleInList(draft.broadcasters, b.id))
                              }
                              aria-pressed={active}
                              className={`min-h-[44px] px-3 rounded-xl text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
                                active
                                  ? "bg-blue-600 text-white"
                                  : "bg-gray-800 text-gray-300 hover:bg-gray-700"
                              }`}
                            >
                              {b.name}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
                <p className="text-xs text-gray-500">{t("world.fieldBroadcastersHint")}</p>
              </div>
            </Section>

            {/* Kategorien */}
            <Section title={t("world.fieldCategories")}>
              <div className="flex flex-wrap gap-2">
                {categories.map((c) => {
                  const active = draft.categories.includes(c.id);
                  return (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() =>
                        update("categories", toggleInList(draft.categories, c.id))
                      }
                      aria-pressed={active}
                      className={`min-h-[44px] px-3 rounded-xl text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
                        active
                          ? "bg-blue-600 text-white"
                          : "bg-gray-800 text-gray-300 hover:bg-gray-700"
                      }`}
                    >
                      {t(c.labelKey)}
                    </button>
                  );
                })}
              </div>
              <p className="text-xs text-gray-500 mt-2">{t("world.fieldCategoriesHint")}</p>
            </Section>

            {/* Sendungen / Personen */}
            <Section title={t("world.fieldShows")}>
              <div className="relative">
                <Search
                  size={16}
                  className="absolute start-3 top-1/2 -translate-y-1/2 text-gray-500 pointer-events-none"
                  aria-hidden="true"
                />
                <input aria-label={t("world.fieldShowsSearch")}
                  type="search"
                  value={showQuery}
                  onChange={(e) => setShowQuery(e.target.value)}
                  placeholder={t("world.fieldShowsSearch")}
                  className="w-full bg-gray-800 border border-gray-700 rounded-xl ps-9 pe-3 py-3 text-white placeholder-gray-500 focus:outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500"
                />
              </div>
              {showQuery.length > 0 ? (
                <div className="mt-2 space-y-1">
                  {matchingShows.length === 0 ? (
                    <p className="text-xs text-gray-500">{t("world.fieldShowsNoMatches")}</p>
                  ) : (
                    matchingShows.map((s) => {
                      const active = draft.shows.includes(s.id);
                      return (
                        <button
                          key={s.id}
                          type="button"
                          onClick={() =>
                            update("shows", toggleInList(draft.shows, s.id))
                          }
                          aria-pressed={active}
                          className={`w-full text-start min-h-[44px] px-3 rounded-xl text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
                            active
                              ? "bg-blue-600 text-white"
                              : "bg-gray-800 text-gray-300 hover:bg-gray-700"
                          }`}
                        >
                          {s.name}
                          <span className="ms-2 text-xs text-gray-400">
                            {broadcasters.find((b) => b.id === s.broadcaster)?.name}
                          </span>
                        </button>
                      );
                    })
                  )}
                </div>
              ) : draft.shows.length > 0 ? (
                <div className="mt-2 flex flex-wrap gap-2">
                  {draft.shows.map((id) => {
                    const show = allShows.find((s) => s.id === id);
                    if (!show) return null;
                    return (
                      <button
                        key={id}
                        type="button"
                        onClick={() =>
                          update("shows", toggleInList(draft.shows, id))
                        }
                        aria-label={t("world.fieldShowsRemove", { name: show.name })}
                        className="min-h-[44px] px-3 rounded-xl bg-blue-600 text-white text-sm font-medium flex items-center gap-1.5"
                      >
                        {show.name}
                        <X size={14} aria-hidden="true" />
                      </button>
                    );
                  })}
                </div>
              ) : (
                <p className="text-xs text-gray-500 mt-2">{t("world.fieldShowsHint")}</p>
              )}
            </Section>

            {/* FSK */}
            <Section title={t("world.fieldFsk")}>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => update("fskOverride", undefined)}
                  aria-pressed={draft.fskOverride === undefined}
                  className={`min-h-[44px] px-3 rounded-xl text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
                    draft.fskOverride === undefined
                      ? "bg-blue-600 text-white"
                      : "bg-gray-800 text-gray-300 hover:bg-gray-700"
                  }`}
                >
                  {t("world.fskFromAccount", {
                    fsk: loadFsk()?.level ?? 0,
                  })}
                </button>
                {FSK_LEVELS.filter((lvl) => lvl <= accountFsk).map((lvl) => {
                  const active = draft.fskOverride === lvl;
                  return (
                    <button
                      key={lvl}
                      type="button"
                      onClick={() => update("fskOverride", lvl)}
                      aria-pressed={active}
                      className={`min-h-[44px] w-11 rounded-xl text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
                        active
                          ? "bg-blue-600 text-white"
                          : "bg-gray-800 text-gray-300 hover:bg-gray-700"
                      }`}
                    >
                      {lvl}
                    </button>
                  );
                })}
              </div>
              <p className="text-xs text-gray-500 mt-2">{t("world.fieldFskHint")}</p>
            </Section>

            {/* Schlüsselwörter */}
            <Section title={t("world.fieldHideKeywords")}>
              <input aria-label={t("world.fieldHideKeywordsPlaceholder")}
                type="text"
                value={draft.hideKeywords.join(", ")}
                onChange={(e) =>
                  update(
                    "hideKeywords",
                    e.target.value.split(",").map((k) => k.trim()).filter(Boolean),
                  )
                }
                placeholder={t("world.fieldHideKeywordsPlaceholder")}
                className="w-full bg-gray-800 border border-gray-700 rounded-xl p-3 text-white placeholder-gray-500 focus:outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500"
              />
              <p className="text-xs text-gray-500 mt-2">{t("world.fieldHideKeywordsHint")}</p>
            </Section>

            {/* Gesehene verstecken */}
            <Section title={t("world.fieldHideSeen")}>
              <SettingsCard padding="md">
                <label className="flex items-center justify-between gap-3">
                  <span className="text-sm text-white">{t("world.fieldHideSeenLabel")}</span>
                  <Toggle
                    checked={draft.hideSeen}
                    onChange={(v) => update("hideSeen", v)}
                    aria-label={t("world.fieldHideSeenLabel")}
                  />
                </label>
              </SettingsCard>
            </Section>

            {/* Sortierung */}
            <Section title={t("world.fieldSort")}>
              <div className="flex flex-wrap gap-2">
                {SORT_MODES.map((m) => {
                  const active = draft.sort === m;
                  return (
                    <button
                      key={m}
                      type="button"
                      onClick={() => update("sort", m)}
                      aria-pressed={active}
                      className={`min-h-[44px] px-3 rounded-xl text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
                        active
                          ? "bg-blue-600 text-white"
                          : "bg-gray-800 text-gray-300 hover:bg-gray-700"
                      }`}
                    >
                      {t(`world.sort_${m}`)}
                    </button>
                  );
                })}
              </div>
            </Section>

            {/* Inhalts-Typen */}
            <Section title={t("world.fieldContentTypes")}>
              <div className="flex flex-wrap gap-2">
                {CONTENT_TYPES.map((c) => {
                  const active = draft.contentTypes.includes(c);
                  return (
                    <button
                      key={c}
                      type="button"
                      onClick={() =>
                        update("contentTypes", toggleInList(draft.contentTypes, c))
                      }
                      aria-pressed={active}
                      className={`min-h-[44px] px-3 rounded-xl text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
                        active
                          ? "bg-blue-600 text-white"
                          : "bg-gray-800 text-gray-300 hover:bg-gray-700"
                      }`}
                    >
                      {t(`world.contentType_${c}`)}
                    </button>
                  );
                })}
              </div>
              <p className="text-xs text-gray-500 mt-2">{t("world.fieldContentTypesHint")}</p>
            </Section>

            {/* Anzeige-Form */}
            <Section title={t("world.fieldDisplayMode")}>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => update("displayMode", undefined)}
                  aria-pressed={draft.displayMode === undefined}
                  className={`min-h-[44px] px-3 rounded-xl text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
                    draft.displayMode === undefined
                      ? "bg-blue-600 text-white"
                      : "bg-gray-800 text-gray-300 hover:bg-gray-700"
                  }`}
                >
                  {t("world.displayModeFromGlobal")}
                </button>
                {DISPLAY_MODES.map((m) => {
                  const active = draft.displayMode === m;
                  return (
                    <button
                      key={m}
                      type="button"
                      onClick={() => update("displayMode", m)}
                      aria-pressed={active}
                      className={`min-h-[44px] px-3 rounded-xl text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
                        active
                          ? "bg-blue-600 text-white"
                          : "bg-gray-800 text-gray-300 hover:bg-gray-700"
                      }`}
                    >
                      {t(`world.displayMode_${m}`)}
                    </button>
                  );
                })}
              </div>
            </Section>
          </div>

          <footer className="flex items-center gap-2 p-4 border-t border-gray-700 shrink-0">
            {!isNew && (
              <Button
                variant="danger"
                size="icon"
                onClick={() => setConfirmDelete(true)}
                aria-label={t("world.filterEditorDelete")}
              >
                <Trash2 size={18} aria-hidden="true" />
              </Button>
            )}
            <div className="ms-auto flex gap-2">
              <Button variant="secondary" onClick={onClose}>
                {t("common.cancel")}
              </Button>
              <Button onClick={handleSave}>
                {t("common.save")}
              </Button>
            </div>
          </footer>
        </div>
      </CenteredDialog>

      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={(o) => setConfirmDelete(o)}
        title={t("world.filterEditorDeleteConfirmTitle")}
        description={t("world.filterEditorDeleteConfirmBody", { name: draft.name })}
        confirmLabel={t("world.filterEditorDelete")}
        cancelLabel={t("common.cancel")}
        variant="destructive"
        onConfirm={handleDelete}
        layer="stacked"
      />
    </>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div>
      <div className="text-sm font-semibold text-gray-300 mb-2">{title}</div>
      {children}
    </div>
  );
}

