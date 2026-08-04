import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { CenteredDialog, DialogTitle } from "@/app/components/ui/AppDialog";
import { X, Trash2, Save } from "lucide-react";
import Button from "./Button";
import MultiSelect from "./MultiSelect";
import TextField from "./TextField";
import {
  type MenschenTab,
  type MenschenTabFilter,
  type MenschenSortMode,
  emptyFilter,
  newUserTab,
  DEFAULT_TAB_ID,
} from "@/app/lib/menschen-tabs";
import { loadPersistedChats } from "@/app/lib/chats";

interface MenschenTabEditorProps {
  open: boolean;
  /** Existierender Reiter zum Bearbeiten oder null für „neu". */
  editing: MenschenTab | null;
  onClose: () => void;
  onSave: (tab: MenschenTab) => void;
  onDelete?: (tabId: string) => void;
}

const SORT_MODES: { id: MenschenSortMode; key: string }[] = [
  { id: "activity", key: "menschen.sort.activity" },
  { id: "calls", key: "menschen.sort.calls" },
  { id: "az", key: "menschen.sort.az" },
  { id: "za", key: "menschen.sort.za" },
];

const KIND_OPTIONS = [
  { value: "person" as const, label: "menschen.kinds.person" },
  { value: "group" as const, label: "menschen.kinds.group" },
  { value: "room" as const, label: "menschen.kinds.room" },
];

const STANDARD_CATEGORIES = ["friends", "family", "work", "child"];

function loadKnownCategories(): string[] {
  try {
    const map: Record<string, string[]> = JSON.parse(
      localStorage.getItem("aregoland_contact_categories") ?? "{}",
    );
    const set = new Set<string>(STANDARD_CATEGORIES);
    Object.values(map).forEach((arr) => arr.forEach((c) => set.add(c)));
    return Array.from(set);
  } catch {
    return [...STANDARD_CATEGORIES];
  }
}

function loadGroupOptions(): { id: string; name: string }[] {
  return loadPersistedChats()
    .filter((c) => c.isGroup)
    .map((c) => ({ id: c.id, name: c.name }));
}

function loadRoomOptions(): { id: string; name: string }[] {
  try {
    const raw: { id: string; name: string }[] = JSON.parse(localStorage.getItem("aregoland_spaces") ?? "[]");
    return raw.map((s) => ({ id: s.id, name: s.name }));
  } catch { return []; }
}

export function MenschenTabEditor({ open, editing, onClose, onSave, onDelete }: MenschenTabEditorProps) {
  const { t } = useTranslation();
  const [label, setLabel] = useState("");
  const [filter, setFilter] = useState<MenschenTabFilter>(emptyFilter());
  const [sortMode, setSortMode] = useState<MenschenSortMode>("activity");

  const isNew = editing === null;
  const isDefault = editing?.id === DEFAULT_TAB_ID;

  const categoryOptions = useMemo(loadKnownCategories, [open]);
  const groupOptions = useMemo(loadGroupOptions, [open]);
  const roomOptions = useMemo(loadRoomOptions, [open]);

  // Die Wahl-Möglichkeiten einmal bauen: Reihe und Stand-Text lesen dieselbe
  // Liste, sonst laufen Anzeige und Zählung auseinander.
  const kindOptions = KIND_OPTIONS.map((o) => ({ ...o, label: t(o.label) }));
  const categoryChoices = categoryOptions.map((c) => ({
    value: c,
    label: t(`menschen.categories.${c}`, { defaultValue: c }),
  }));
  const groupChoices = groupOptions.map((g) => ({ value: g.id, label: g.name }));
  const roomChoices = roomOptions.map((r) => ({ value: r.id, label: r.name }));

  useEffect(() => {
    if (!open) return;
    if (editing) {
      setLabel(editing.label);
      setFilter({
        kinds: [...editing.filter.kinds],
        categories: [...editing.filter.categories],
        groupIds: [...editing.filter.groupIds],
        roomIds: [...editing.filter.roomIds],
      });
      setSortMode(editing.sortMode);
    } else {
      setLabel("");
      setFilter(emptyFilter());
      setSortMode("activity");
    }
  }, [open, editing]);

  /**
   * Stand der Gruppe als TEXT (0.1.38) — Farbe allein trägt nie die Bedeutung.
   * Bei leerer Wahl steht dort der Erklärsatz „leer = keine Einschränkung",
   * denn genau das ist hier die Aussage; er ersetzt die früheren eigenen
   * Hinweis-Absätze unter den Reihen.
   *
   * Gezählt wird nur, was es auch als Pille GIBT: ein Reiter behält die ID
   * einer gelöschten Gruppe oder eines verlassenen Hauses, und die stünde sonst
   * im Stand („2 von 3 gewählt"), ohne dass eine zweite Pille leuchtet.
   */
  const filterSummary = (chosen: string[], options: { value: string }[], leerHinweis: string) => {
    const sichtbar = chosen.filter((v) => options.some((o) => o.value === v)).length;
    return sichtbar === 0
      ? leerHinweis
      : t("menschen.tabEditor.filterChosen", { count: sichtbar, total: options.length });
  };

  function handleSave() {
    const trimmed = label.trim();
    if (!trimmed && !isDefault) return;
    if (isNew) {
      const tab = newUserTab(trimmed);
      onSave({ ...tab, filter, sortMode });
    } else if (editing) {
      onSave({ ...editing, label: isDefault ? "" : trimmed, filter, sortMode });
    }
    onClose();
  }

  return (
    <CenteredDialog open={open} onClose={onClose} radius="3xl">
      <div className="flex justify-between items-center mb-5">
        <DialogTitle className="text-xl font-bold text-fg">
          {isNew ? t("menschen.tabEditor.titleNew") : t("menschen.tabEditor.titleEdit")}
        </DialogTitle>
            <button
              type="button"
              onClick={onClose}
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-fg-muted hover:bg-fg/10 hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              aria-label={t("common.close")}
            >
              <X size={22} aria-hidden="true" />
            </button>
          </div>

          <div className="space-y-5">
              {/* Name */}
              <TextField
                value={isDefault ? t("menschen.tabs.activity") : label}
                onChange={setLabel}
                label={t("menschen.tabEditor.name")}
                disabled={isDefault}
                placeholder={t("menschen.tabEditor.namePlaceholder")}
                size="sm"
              />

              {/* Sort mode */}
              <div>
                <label className="text-xs uppercase tracking-wide text-fg-muted mb-1.5 block">
                  {t("menschen.tabEditor.sortMode")}
                </label>
                <div className="grid grid-cols-2 gap-2">
                  {SORT_MODES.map((m) => (
                    <button
                      key={m.id}
                      onClick={() => setSortMode(m.id)}
                      type="button"
                      className={`px-3 py-2 rounded-lg text-sm font-medium border transition-colors ${
                        sortMode === m.id
                          ? "bg-accent border-accent text-accent-fg"
                          : "bg-surface border-line text-fg-muted hover:bg-surface-2"
                      }`}
                    >
                      {t(m.key)}
                    </button>
                  ))}
                </div>
              </div>

              {/* Filter — only for non-default tabs */}
              {!isDefault && (
                <>
                  <div>
                    <label className="text-xs uppercase tracking-wide text-fg-muted mb-1.5 block">
                      {t("menschen.tabEditor.kinds")}
                    </label>
                    <MultiSelect<MenschenTabFilter["kinds"][number]>
                      options={kindOptions}
                      value={filter.kinds}
                      onChange={(kinds) => setFilter((f) => ({ ...f, kinds }))}
                      ariaLabel={t("menschen.tabEditor.kinds")}
                      summary={filterSummary(filter.kinds, kindOptions, t("menschen.tabEditor.kindsHint"))}
                    />
                  </div>

                  {categoryOptions.length > 0 && (
                    <div>
                      <label className="text-xs uppercase tracking-wide text-fg-muted mb-1.5 block">
                        {t("menschen.tabEditor.categories")}
                      </label>
                      <MultiSelect
                        options={categoryChoices}
                        value={filter.categories}
                        onChange={(categories) => setFilter((f) => ({ ...f, categories }))}
                        ariaLabel={t("menschen.tabEditor.categories")}
                        summary={filterSummary(filter.categories, categoryChoices, t("menschen.tabEditor.categoriesHint"))}
                      />
                    </div>
                  )}

                  {groupOptions.length > 0 && (
                    <div>
                      <label className="text-xs uppercase tracking-wide text-fg-muted mb-1.5 block">
                        {t("menschen.tabEditor.groups")}
                      </label>
                      <MultiSelect
                        options={groupChoices}
                        value={filter.groupIds}
                        onChange={(groupIds) => setFilter((f) => ({ ...f, groupIds }))}
                        ariaLabel={t("menschen.tabEditor.groups")}
                        summary={filterSummary(filter.groupIds, groupChoices, t("menschen.tabEditor.filterAllHint"))}
                      />
                    </div>
                  )}

                  {roomOptions.length > 0 && (
                    <div>
                      <label className="text-xs uppercase tracking-wide text-fg-muted mb-1.5 block">
                        {t("menschen.tabEditor.rooms")}
                      </label>
                      <MultiSelect
                        options={roomChoices}
                        value={filter.roomIds}
                        onChange={(roomIds) => setFilter((f) => ({ ...f, roomIds }))}
                        ariaLabel={t("menschen.tabEditor.rooms")}
                        summary={filterSummary(filter.roomIds, roomChoices, t("menschen.tabEditor.filterAllHint"))}
                      />
                    </div>
                  )}
                </>
              )}

              {/* Actions */}
              <div className="flex items-center justify-between pt-2">
                {!isNew && !isDefault && onDelete ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => { if (editing) onDelete(editing.id); onClose(); }}
                    className="text-danger hover:text-danger hover:bg-danger-soft focus-visible:ring-danger"
                  >
                    <Trash2 size={16} aria-hidden="true" />
                    {t("menschen.tabEditor.delete")}
                  </Button>
                ) : <span />}

                <Button
                  size="sm"
                  onClick={handleSave}
                  disabled={!isDefault && !label.trim()}
                >
                  <Save size={16} aria-hidden="true" />
                  {t("common.save")}
                </Button>
              </div>
            </div>
    </CenteredDialog>
  );
}
