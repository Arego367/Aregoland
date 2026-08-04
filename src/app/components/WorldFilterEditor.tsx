import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Trash2, X } from "lucide-react";
import {
  CenteredDialog,
  DialogTitle,
  ConfirmDialog,
} from "./ui/AppDialog";
import Button from "./Button";
import SettingsCard from "./SettingsCard";
import Toggle from "./Toggle";
import TextField from "./TextField";
import ChoicePills from "./ChoicePills";
import SelectField from "./SelectField";
import MultiSelect from "./MultiSelect";
import ColorPicker from "./ColorPicker";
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
import { WORLD_ICON_OPTIONS } from "@/app/lib/world-ui";

interface WorldFilterEditorProps {
  filter: WorldFilter;
  onClose: () => void;
}

const FSK_LEVELS: FskLevel[] = [6, 12, 16, 18];
const SORT_MODES: WorldSortMode[] = ["newest", "oldest", "shortest", "longest"];
const CONTENT_TYPES: WorldContentType[] = ["video", "audio", "text", "mixed"];
const DISPLAY_MODES: WorldDisplayMode[] = ["cards", "rows", "grid", "list"];

// Die Sender zerfallen in zwei benannte Gruppen — je eine eigene
// Mehrfachauswahl (0.1.38), kein `group`-Prop am Baustein.
const BROADCASTER_GROUPS = [
  { group: "ard", titleKey: "world.fieldBroadcastersArd" },
  { group: "zdf", titleKey: "world.fieldBroadcastersZdf" },
] as const;

// Platzhalter-Werte für „nicht gesetzt" in den Pillen-Gruppen: der Wert einer
// Pille muss ein String sein, `undefined` gibt es dort nicht.
const FSK_FROM_ACCOUNT = "account";
const DISPLAY_FROM_GLOBAL = "global";

export default function WorldFilterEditor({
  filter,
  onClose,
}: WorldFilterEditorProps) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState<WorldFilter>(filter);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [showQuery, setShowQuery] = useState("");
  // Roher Text des Schlüsselwort-Feldes, solange der Editor offen ist (`null` =
  // noch nichts getippt, dann zählt der gespeicherte Stand).
  const [keywordText, setKeywordText] = useState<string | null>(null);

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
          <header className="flex items-center justify-between p-4 border-b border-line shrink-0">
            <DialogTitle className="text-lg font-bold text-fg">
              {isNew ? t("world.filterEditorNew") : t("world.filterEditorEdit")}
            </DialogTitle>
            <button
              type="button"
              onClick={onClose}
              aria-label={t("common.close")}
              className="w-11 h-11 rounded-full flex items-center justify-center text-fg-muted hover:bg-surface hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              <X size={20} aria-hidden="true" />
            </button>
          </header>

          <div className="flex-1 overflow-y-auto p-4 space-y-5">
            {/* Name */}
            <Section title={t("world.fieldName")}>
              <TextField
                ariaLabel={t("world.fieldName")}
                value={draft.name}
                onChange={(value) => update("name", value)}
                placeholder={t("world.fieldNamePlaceholder")}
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
                      className={`w-11 h-11 rounded-xl flex items-center justify-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                        active
                          ? "bg-accent text-accent-fg"
                          : "bg-surface text-fg-muted hover:bg-surface-2"
                      }`}
                    >
                      <Icon size={20} aria-hidden="true" />
                    </button>
                  );
                })}
              </div>
            </Section>

            {/* Farbe der Kachel — Palette-Töne (0.1.42), kein Verlauf mehr */}
            <Section title={t("world.fieldColor")}>
              <ColorPicker
                value={draft.tone}
                onChange={(tone) => update("tone", tone)}
                ariaLabel={t("world.fieldColor")}
              />
            </Section>

            {/* Quelle */}
            <Section title={t("world.fieldSource")}>
              <SettingsCard padding="sm">
                <div className="px-2 py-1 text-sm text-fg">
                  {t("world.sourceArdZdf")}
                </div>
                <div className="px-2 pb-1 text-xs text-fg-muted">
                  {t("world.fieldSourceHint")}
                </div>
              </SettingsCard>
            </Section>

            {/* Sender — die Menge zerfällt in ARD und ZDF. Der Baustein kennt
                keine Gruppen und soll sie auch nicht kennen (0.1.38): darum
                stehen ZWEI Mehrfachauswahlen untereinander, jede mit eigener
                Beschriftung und eigenem Stand-Text; der Editor führt beide
                Teil-Listen zu EINEM Wert zusammen. */}
            {BROADCASTER_GROUPS.map(({ group, titleKey }, index) => {
              const groupBroadcasters = broadcasters.filter((b) => b.group === group);
              const groupIds = groupBroadcasters.map((b) => b.id);
              const chosen = draft.broadcasters.filter((id) => groupIds.includes(id));
              return (
                <Section key={group} title={t(titleKey)}>
                  <MultiSelect
                    form="list"
                    ariaLabel={t(titleKey)}
                    options={groupBroadcasters.map((b) => ({ value: b.id, label: b.name }))}
                    value={chosen}
                    onChange={(next) =>
                      // Die andere Gruppe bleibt unangetastet — sie steht in
                      // derselben Liste, kommt aber aus der anderen Auswahl.
                      update("broadcasters", [
                        ...draft.broadcasters.filter((id) => !groupIds.includes(id)),
                        ...next,
                      ])
                    }
                    summary={t("world.fieldBroadcastersSummary", {
                      count: chosen.length,
                      total: groupBroadcasters.length,
                    })}
                  />
                  {/* Der Hinweis gilt für beide Gruppen und steht darum einmal,
                      unter der letzten. */}
                  {index === BROADCASTER_GROUPS.length - 1 && (
                    <p className="text-xs text-fg-muted mt-2">{t("world.fieldBroadcastersHint")}</p>
                  )}
                </Section>
              );
            })}

            {/* Kategorien */}
            <Section title={t("world.fieldCategories")}>
              {/* 23 Stück — lange Menge, darum die Listen-Form (0.1.38). */}
              <MultiSelect
                form="list"
                ariaLabel={t("world.fieldCategories")}
                options={categories.map((c) => ({ value: c.id, label: t(c.labelKey) }))}
                value={draft.categories}
                onChange={(next) => update("categories", next)}
                summary={t("world.fieldCategoriesHint")}
              />
            </Section>

            {/* Sendungen / Personen */}
            <Section title={t("world.fieldShows")}>
              <TextField
                form="search"
                ariaLabel={t("world.fieldShowsSearch")}
                value={showQuery}
                onChange={setShowQuery}
                placeholder={t("world.fieldShowsSearch")}
              />
              {showQuery.length > 0 ? (
                <div className="mt-2 space-y-1">
                  {matchingShows.length === 0 ? (
                    <p className="text-xs text-fg-muted">{t("world.fieldShowsNoMatches")}</p>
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
                          className={`w-full text-start min-h-[44px] px-3 rounded-xl text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                            active
                              ? "bg-accent text-accent-fg"
                              : "bg-surface text-fg-muted hover:bg-surface-2"
                          }`}
                        >
                          {s.name}
                          <span className="ms-2 text-xs text-fg-muted">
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
                        className="min-h-[44px] px-3 rounded-xl bg-accent text-accent-fg text-sm font-medium flex items-center gap-1.5"
                      >
                        {show.name}
                        <X size={14} aria-hidden="true" />
                      </button>
                    );
                  })}
                </div>
              ) : (
                <p className="text-xs text-fg-muted mt-2">{t("world.fieldShowsHint")}</p>
              )}
            </Section>

            {/* FSK */}
            <Section title={t("world.fieldFsk")}>
              {/* Eine aus wenigen (0.1.15). `FSK_FROM_ACCOUNT` ist der Platzhalter
                  für „kein Override" — der Pillen-Wert muss ein String sein. */}
              <ChoicePills
                ariaLabel={t("world.fieldFsk")}
                value={draft.fskOverride === undefined ? FSK_FROM_ACCOUNT : String(draft.fskOverride)}
                onChange={(next) =>
                  update(
                    "fskOverride",
                    next === FSK_FROM_ACCOUNT ? undefined : (Number(next) as FskLevel),
                  )
                }
                options={[
                  {
                    value: FSK_FROM_ACCOUNT,
                    label: t("world.fskFromAccount", { fsk: accountFsk }),
                  },
                  ...FSK_LEVELS.filter((lvl) => lvl <= accountFsk).map((lvl) => ({
                    value: String(lvl),
                    label: String(lvl),
                  })),
                ]}
              />
              <p className="text-xs text-fg-muted mt-2">{t("world.fieldFskHint")}</p>
            </Section>

            {/* Schlüsselwörter */}
            <Section title={t("world.fieldHideKeywords")}>
              <TextField
                ariaLabel={t("world.fieldHideKeywords")}
                value={keywordText ?? draft.hideKeywords.join(", ")}
                onChange={(value) => {
                  // Der getippte Text bleibt stehen, solange das Feld offen ist:
                  // sonst fräse das Zerlegen nach Komma dem Tippenden das Komma
                  // und die Leerzeichen unter den Fingern weg. Getrimmt wird
                  // beim Speichern (handleSave).
                  setKeywordText(value);
                  update("hideKeywords", value.split(",").map((k) => k.trim()).filter(Boolean));
                }}
                placeholder={t("world.fieldHideKeywordsPlaceholder")}
                hint={t("world.fieldHideKeywordsHint")}
              />
            </Section>

            {/* Gesehene verstecken */}
            <Section title={t("world.fieldHideSeen")}>
              <SettingsCard padding="md">
                <label className="flex items-center justify-between gap-3">
                  <span className="text-sm text-fg">{t("world.fieldHideSeenLabel")}</span>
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
              <ChoicePills<WorldSortMode>
                ariaLabel={t("world.fieldSort")}
                value={draft.sort}
                onChange={(next) => update("sort", next)}
                options={SORT_MODES.map((m) => ({ value: m, label: t(`world.sort_${m}`) }))}
              />
            </Section>

            {/* Inhalts-Typen */}
            <Section title={t("world.fieldContentTypes")}>
              {/* Vier Stück — kurze Menge, darum die Pillen-Reihe (0.1.38). */}
              <MultiSelect<WorldContentType>
                ariaLabel={t("world.fieldContentTypes")}
                options={CONTENT_TYPES.map((c) => ({ value: c, label: t(`world.contentType_${c}`) }))}
                value={draft.contentTypes}
                onChange={(next) => update("contentTypes", next)}
                summary={t("world.fieldContentTypesHint")}
              />
            </Section>

            {/* Anzeige-Form */}
            <Section title={t("world.fieldDisplayMode")}>
              {/* Fünf Möglichkeiten mit langen Wörtern („Aus Einstellungen",
                  „Schmale Zeilen") — die Pillen-Reihe (0.1.15) ist einzeilig und
                  ohne Umbruch und lief auf Handy-Breite aus dem Fenster
                  (gemessen: 400 px Inhalt in 311 px Reihe). Darum das
                  Auswahl-Feld (0.1.32), der Baustein für „eine aus vielen". */}
              <SelectField<string>
                ariaLabel={t("world.fieldDisplayMode")}
                value={draft.displayMode ?? DISPLAY_FROM_GLOBAL}
                onChange={(next) =>
                  update(
                    "displayMode",
                    next === DISPLAY_FROM_GLOBAL ? undefined : (next as WorldDisplayMode),
                  )
                }
                options={[
                  { value: DISPLAY_FROM_GLOBAL, label: t("world.displayModeFromGlobal") },
                  ...DISPLAY_MODES.map((m) => ({
                    value: m as string,
                    label: t(`world.displayMode_${m}`),
                  })),
                ]}
              />
            </Section>
          </div>

          <footer className="flex items-center gap-2 p-4 border-t border-line shrink-0">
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
      <div className="text-sm font-semibold text-fg-muted mb-2">{title}</div>
      {children}
    </div>
  );
}

