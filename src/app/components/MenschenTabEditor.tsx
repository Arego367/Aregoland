import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import * as Dialog from "@radix-ui/react-dialog";
import { X, Trash2, Save, Check } from "lucide-react";
import {
  type MenschenTab,
  type MenschenTabFilter,
  type MenschenSortMode,
  emptyFilter,
  newUserTab,
  MAX_USER_TABS,
  DEFAULT_TAB_ID,
} from "@/app/lib/menschen-tabs";
import { loadContacts } from "@/app/auth/contacts";
import { loadPersistedChats } from "@/app/lib/chats";

interface MenschenTabEditorProps {
  open: boolean;
  /** Existierender Reiter zum Bearbeiten oder null für „neu". */
  editing: MenschenTab | null;
  /** Anzahl bereits existierender User-Reiter (für „neu"-Schranke). */
  userTabCount: number;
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

export function MenschenTabEditor({ open, editing, userTabCount, onClose, onSave, onDelete }: MenschenTabEditorProps) {
  const { t } = useTranslation();
  const [label, setLabel] = useState("");
  const [filter, setFilter] = useState<MenschenTabFilter>(emptyFilter());
  const [sortMode, setSortMode] = useState<MenschenSortMode>("activity");

  const isNew = editing === null;
  const isFull = isNew && userTabCount >= MAX_USER_TABS;
  const isDefault = editing?.id === DEFAULT_TAB_ID;

  const categoryOptions = useMemo(loadKnownCategories, [open]);
  const groupOptions = useMemo(loadGroupOptions, [open]);
  const roomOptions = useMemo(loadRoomOptions, [open]);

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

  function toggle<T>(arr: T[], item: T): T[] {
    return arr.includes(item) ? arr.filter((x) => x !== item) : [...arr, item];
  }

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
    <Dialog.Root open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 bg-black/80 backdrop-blur-sm z-50 data-[state=open]:animate-fadeIn" />
        <Dialog.Content className="fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-full max-w-md bg-gray-900 rounded-3xl border border-gray-800 shadow-2xl p-6 z-50 max-h-[85vh] overflow-y-auto data-[state=open]:animate-contentShow">
          <div className="flex justify-between items-center mb-5">
            <Dialog.Title className="text-xl font-bold text-white">
              {isNew ? t("menschen.tabEditor.titleNew") : t("menschen.tabEditor.titleEdit")}
            </Dialog.Title>
            <button onClick={onClose} className="text-gray-400 hover:text-white">
              <X size={22} />
            </button>
          </div>

          {isFull ? (
            <p className="text-sm text-red-400">{t("menschen.tabEditor.maxReached", { n: MAX_USER_TABS })}</p>
          ) : (
            <div className="space-y-5">
              {/* Name */}
              <div>
                <label className="text-xs uppercase tracking-wide text-gray-500 mb-1.5 block">
                  {t("menschen.tabEditor.name")}
                </label>
                <input
                  type="text"
                  value={isDefault ? t("menschen.tabs.activity") : label}
                  onChange={(e) => setLabel(e.target.value)}
                  disabled={isDefault}
                  placeholder={t("menschen.tabEditor.namePlaceholder")}
                  className="w-full bg-gray-800 border border-gray-700 rounded-xl px-3 py-2.5 text-sm text-white placeholder-gray-500 outline-none focus:border-blue-500 disabled:opacity-50"
                />
              </div>

              {/* Sort mode */}
              <div>
                <label className="text-xs uppercase tracking-wide text-gray-500 mb-1.5 block">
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
                          ? "bg-blue-600 border-blue-500 text-white"
                          : "bg-gray-800 border-gray-700 text-gray-300 hover:bg-gray-700"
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
                    <label className="text-xs uppercase tracking-wide text-gray-500 mb-1.5 block">
                      {t("menschen.tabEditor.kinds")}
                    </label>
                    <div className="flex flex-wrap gap-1.5">
                      {(["person", "group", "room"] as const).map((k) => (
                        <FilterChip
                          key={k}
                          label={t(`menschen.kinds.${k}`)}
                          active={filter.kinds.includes(k)}
                          onClick={() => setFilter((f) => ({ ...f, kinds: toggle(f.kinds, k) }))}
                        />
                      ))}
                    </div>
                    <p className="text-[11px] text-gray-500 mt-1">{t("menschen.tabEditor.kindsHint")}</p>
                  </div>

                  {categoryOptions.length > 0 && (
                    <div>
                      <label className="text-xs uppercase tracking-wide text-gray-500 mb-1.5 block">
                        {t("menschen.tabEditor.categories")}
                      </label>
                      <div className="flex flex-wrap gap-1.5">
                        {categoryOptions.map((c) => (
                          <FilterChip
                            key={c}
                            label={t(`menschen.categories.${c}`, { defaultValue: c })}
                            active={filter.categories.includes(c)}
                            onClick={() => setFilter((f) => ({ ...f, categories: toggle(f.categories, c) }))}
                          />
                        ))}
                      </div>
                      <p className="text-[11px] text-gray-500 mt-1">{t("menschen.tabEditor.categoriesHint")}</p>
                    </div>
                  )}

                  {groupOptions.length > 0 && (
                    <div>
                      <label className="text-xs uppercase tracking-wide text-gray-500 mb-1.5 block">
                        {t("menschen.tabEditor.groups")}
                      </label>
                      <div className="flex flex-wrap gap-1.5">
                        {groupOptions.map((g) => (
                          <FilterChip
                            key={g.id}
                            label={g.name}
                            active={filter.groupIds.includes(g.id)}
                            onClick={() => setFilter((f) => ({ ...f, groupIds: toggle(f.groupIds, g.id) }))}
                          />
                        ))}
                      </div>
                    </div>
                  )}

                  {roomOptions.length > 0 && (
                    <div>
                      <label className="text-xs uppercase tracking-wide text-gray-500 mb-1.5 block">
                        {t("menschen.tabEditor.rooms")}
                      </label>
                      <div className="flex flex-wrap gap-1.5">
                        {roomOptions.map((r) => (
                          <FilterChip
                            key={r.id}
                            label={r.name}
                            active={filter.roomIds.includes(r.id)}
                            onClick={() => setFilter((f) => ({ ...f, roomIds: toggle(f.roomIds, r.id) }))}
                          />
                        ))}
                      </div>
                    </div>
                  )}
                </>
              )}

              {/* Actions */}
              <div className="flex items-center justify-between pt-2">
                {!isNew && !isDefault && onDelete ? (
                  <button
                    onClick={() => { if (editing) onDelete(editing.id); onClose(); }}
                    type="button"
                    className="flex items-center gap-1.5 px-3 py-2 text-red-400 hover:text-red-300 hover:bg-red-500/10 rounded-lg text-sm transition-colors"
                  >
                    <Trash2 size={16} />
                    {t("menschen.tabEditor.delete")}
                  </button>
                ) : <span />}

                <button
                  onClick={handleSave}
                  type="button"
                  disabled={!isDefault && !label.trim()}
                  className="flex items-center gap-1.5 px-4 py-2 bg-blue-600 hover:bg-blue-500 disabled:opacity-40 disabled:cursor-not-allowed text-white rounded-lg text-sm font-medium transition-colors"
                >
                  <Save size={16} />
                  {t("common.save")}
                </button>
              </div>
            </div>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function FilterChip({ label, active, onClick }: { label: string; active: boolean; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      type="button"
      className={`flex items-center gap-1 px-2.5 py-1.5 rounded-full text-xs font-medium transition-colors ${
        active
          ? "bg-blue-600 text-white shadow-sm shadow-blue-500/25"
          : "bg-gray-800 text-gray-300 hover:bg-gray-700 border border-gray-700"
      }`}
    >
      {active && <Check size={12} />}
      {label}
    </button>
  );
}
