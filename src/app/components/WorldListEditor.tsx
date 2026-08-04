import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Trash2, X } from "lucide-react";
import { CenteredDialog, DialogTitle, ConfirmDialog } from "./ui/AppDialog";
import Button from "./Button";
import SettingsCard from "./SettingsCard";
import Toggle from "./Toggle";
import TextField from "./TextField";
import ChoicePills from "./ChoicePills";
import SelectField from "./SelectField";
import MultiSelect from "./MultiSelect";
import ColorPicker from "./ColorPicker";
import { saveList, removeList } from "@/app/lib/world-storage";
import {
  broadcastListUpsert,
  broadcastListRemove,
} from "@/app/lib/world-sync";
import type {
  WorldContentType,
  WorldDisplayMode,
  WorldList,
  WorldSortMode,
} from "@/app/lib/world-types";
import { WORLD_ICON_OPTIONS } from "@/app/lib/world-ui";

interface WorldListEditorProps {
  list: WorldList;
  onClose: () => void;
}

const SORT_MODES: WorldSortMode[] = ["newest", "oldest", "shortest", "longest"];
const CONTENT_TYPES: WorldContentType[] = ["video", "audio", "text", "mixed"];
const DISPLAY_MODES: WorldDisplayMode[] = ["cards", "rows", "grid", "list"];

// Platzhalter-Wert für „nicht gesetzt" in der Pillen-Gruppe: der Wert einer
// Pille muss ein String sein, `undefined` gibt es dort nicht.
const DISPLAY_FROM_GLOBAL = "global";

export default function WorldListEditor({
  list,
  onClose,
}: WorldListEditorProps) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState<WorldList>(list);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const isBuiltin = !!draft.builtin;
  const isNew = !list.name && draft.createdAt === draft.updatedAt && !isBuiltin;
  const builtinName =
    draft.builtin === "myHouses"
      ? t("world.myHouses.title")
      : t("world.forLater.title");

  const update = <K extends keyof WorldList>(key: K, value: WorldList[K]) => {
    setDraft((d) => ({ ...d, [key]: value }));
  };

  const handleSave = () => {
    const trimmed: WorldList = {
      ...draft,
      name: draft.name.trim() || t("world.listDefaultName"),
    };
    const saved = saveList(trimmed);
    broadcastListUpsert(saved, isNew ? "add" : "update");
    onClose();
  };

  const handleDelete = () => {
    if (isBuiltin) return;
    removeList(draft.id);
    broadcastListRemove(draft.id);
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
        ariaLabel={t("world.listEditorTitle")}
      >
        <div className="flex flex-col max-h-[90vh]">
          <header className="flex items-center justify-between p-4 border-b border-line shrink-0">
            <DialogTitle className="text-lg font-bold text-fg">
              {isBuiltin
                ? t("world.listEditorBuiltin")
                : isNew
                  ? t("world.listEditorNew")
                  : t("world.listEditorEdit")}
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
                value={isBuiltin ? builtinName : draft.name}
                onChange={(value) => update("name", value)}
                disabled={isBuiltin}
                placeholder={t("world.fieldListNamePlaceholder")}
                hint={isBuiltin ? t("world.fieldNameBuiltinHint") : undefined}
              />
            </Section>

            {/* Icon */}
            {!isBuiltin && (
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
            )}

            {/* Farbe der Kachel — Palette-Töne (0.1.42), kein Verlauf mehr */}
            {!isBuiltin && (
              <Section title={t("world.fieldColor")}>
                <ColorPicker
                  value={draft.tone}
                  onChange={(tone) => update("tone", tone)}
                  ariaLabel={t("world.fieldColor")}
                />
              </Section>
            )}

            {/* Sortierung */}
            <Section title={t("world.fieldSort")}>
              <ChoicePills<WorldSortMode>
                ariaLabel={t("world.fieldSort")}
                value={draft.sort}
                onChange={(next) => update("sort", next)}
                options={SORT_MODES.map((m) => ({ value: m, label: t(`world.sort_${m}`) }))}
              />
            </Section>

            {/* Inhalts-Typ-Filter */}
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
            {!isNew && !isBuiltin && (
              <Button
                variant="danger"
                size="icon"
                onClick={() => setConfirmDelete(true)}
                aria-label={t("world.listEditorDelete")}
              >
                <Trash2 size={18} aria-hidden="true" />
              </Button>
            )}
            <div className="ms-auto flex gap-2">
              <Button variant="secondary" onClick={onClose}>
                {t("common.cancel")}
              </Button>
              <Button onClick={handleSave}>{t("common.save")}</Button>
            </div>
          </footer>
        </div>
      </CenteredDialog>

      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={(o) => setConfirmDelete(o)}
        title={t("world.listEditorDeleteConfirmTitle")}
        description={t("world.listEditorDeleteConfirmBody", { name: draft.name })}
        confirmLabel={t("world.listEditorDelete")}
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
