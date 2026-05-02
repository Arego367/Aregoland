import * as Dialog from "@radix-ui/react-dialog";
import { X, Trash2, Save, Plus, ChevronDown, ChevronUp } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  type MenschenEntry,
  type MenschenReiter,
  MAX_USER_REITER,
} from "@/app/lib/menschen";
import type { Tab } from "@/app/types";

interface MenschenReiterModalProps {
  isOpen: boolean;
  onClose: () => void;
  reiter: MenschenReiter[];
  onSave: (reiter: MenschenReiter[]) => void;
  /** Alle bekannten Eintraege — fuer Raum/Gruppen-Filter-Auswahl */
  allEntries: MenschenEntry[];
}

const TABS_KEY = "aregoland_tabs";

function loadTabsFromStorage(): Tab[] {
  try {
    const saved = JSON.parse(localStorage.getItem(TABS_KEY) ?? "[]");
    if (Array.isArray(saved)) return saved as Tab[];
  } catch { /* ignore */ }
  return [];
}

function emptyReiter(name: string): MenschenReiter {
  return {
    id: `r_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
    name,
    filter: { kategorien: [], raumIds: [], gruppenIds: [] },
  };
}

function toggleInArray(arr: string[], value: string): string[] {
  return arr.includes(value) ? arr.filter((x) => x !== value) : [...arr, value];
}

export default function MenschenReiterModal({
  isOpen,
  onClose,
  reiter,
  onSave,
  allEntries,
}: MenschenReiterModalProps) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState<MenschenReiter[]>(reiter);
  const [expandedId, setExpandedId] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      setDraft(reiter);
      setExpandedId(reiter[0]?.id ?? null);
    }
  }, [isOpen, reiter]);

  const tabs = useMemo(() => loadTabsFromStorage().filter((t) => t.id !== "all" && !t.hidden), []);
  const raeume = useMemo(() => allEntries.filter((e) => e.kind === "room"), [allEntries]);
  const gruppen = useMemo(() => allEntries.filter((e) => e.kind === "group"), [allEntries]);

  const updateReiter = (id: string, patch: Partial<MenschenReiter>) => {
    setDraft((prev) => prev.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  };

  const updateFilter = (id: string, patch: Partial<MenschenReiter["filter"]>) => {
    setDraft((prev) =>
      prev.map((r) => (r.id === id ? { ...r, filter: { ...r.filter, ...patch } } : r)),
    );
  };

  const handleAdd = () => {
    if (draft.length >= MAX_USER_REITER) return;
    const next = emptyReiter(t("menschenReiter.defaultName"));
    setDraft((prev) => [...prev, next]);
    setExpandedId(next.id);
  };

  const handleDelete = (id: string) => {
    setDraft((prev) => prev.filter((r) => r.id !== id));
    if (expandedId === id) setExpandedId(null);
  };

  const handleSave = () => {
    const cleaned = draft
      .map((r) => ({ ...r, name: r.name.trim() }))
      .filter((r) => r.name.length > 0)
      .slice(0, MAX_USER_REITER);
    onSave(cleaned);
    onClose();
  };

  return (
    <Dialog.Root open={isOpen} onOpenChange={onClose}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 bg-black/80 backdrop-blur-sm z-50 data-[state=open]:animate-fadeIn" />
        <Dialog.Content className="fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-full max-w-md bg-gray-900 rounded-3xl border border-gray-800 shadow-2xl p-6 z-50 data-[state=open]:animate-contentShow max-h-[90vh] flex flex-col">
          <div className="flex justify-between items-center mb-4">
            <Dialog.Title className="text-xl font-bold text-white">
              {t("menschenReiter.title")}
            </Dialog.Title>
            <button onClick={onClose} className="text-gray-400 hover:text-white transition-colors">
              <X size={24} />
            </button>
          </div>

          <p className="text-sm text-gray-400 mb-4">{t("menschenReiter.help")}</p>

          <div className="space-y-3 overflow-y-auto pr-1 flex-1">
            {draft.length === 0 ? (
              <p className="text-sm text-gray-500 italic text-center py-6">
                {t("menschenReiter.empty")}
              </p>
            ) : (
              draft.map((r) => {
                const isExpanded = expandedId === r.id;
                const filterCount =
                  r.filter.kategorien.length + r.filter.raumIds.length + r.filter.gruppenIds.length;
                return (
                  <div
                    key={r.id}
                    className="bg-gray-800/50 border border-gray-700/50 rounded-xl"
                  >
                    <div className="flex items-center gap-2 p-3">
                      <input
                        type="text"
                        value={r.name}
                        onChange={(e) => updateReiter(r.id, { name: e.target.value })}
                        className="flex-1 bg-transparent text-white text-sm outline-none placeholder-gray-500 min-w-0"
                        placeholder={t("menschenReiter.namePlaceholder")}
                        maxLength={32}
                      />
                      <span className="text-xs text-gray-500 shrink-0">
                        {filterCount > 0
                          ? t("menschenReiter.filterCount", { n: filterCount })
                          : t("menschenReiter.noFilter")}
                      </span>
                      <button
                        onClick={() => setExpandedId(isExpanded ? null : r.id)}
                        className="p-1.5 text-gray-400 hover:text-white rounded-lg transition-colors"
                        title={isExpanded ? t("menschenReiter.collapse") : t("menschenReiter.expand")}
                      >
                        {isExpanded ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
                      </button>
                      <button
                        onClick={() => handleDelete(r.id)}
                        className="p-1.5 text-red-400 hover:text-red-300 hover:bg-red-500/10 rounded-lg transition-colors"
                        title={t("common.delete")}
                      >
                        <Trash2 size={16} />
                      </button>
                    </div>

                    {isExpanded && (
                      <div className="border-t border-gray-700/50 p-3 space-y-3">
                        <FilterGroup
                          label={t("menschenReiter.kategorien")}
                          options={tabs.map((tab) => ({ id: tab.id, label: tab.label }))}
                          selected={r.filter.kategorien}
                          onToggle={(id) =>
                            updateFilter(r.id, { kategorien: toggleInArray(r.filter.kategorien, id) })
                          }
                          emptyHint={t("menschenReiter.noKategorien")}
                        />
                        <FilterGroup
                          label={t("menschenReiter.raeume")}
                          options={raeume.map((e) => ({ id: e.id, label: e.name }))}
                          selected={r.filter.raumIds}
                          onToggle={(id) =>
                            updateFilter(r.id, { raumIds: toggleInArray(r.filter.raumIds, id) })
                          }
                          emptyHint={t("menschenReiter.noRaeume")}
                        />
                        <FilterGroup
                          label={t("menschenReiter.gruppen")}
                          options={gruppen.map((e) => ({ id: e.id, label: e.name }))}
                          selected={r.filter.gruppenIds}
                          onToggle={(id) =>
                            updateFilter(r.id, { gruppenIds: toggleInArray(r.filter.gruppenIds, id) })
                          }
                          emptyHint={t("menschenReiter.noGruppen")}
                        />
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>

          <div className="mt-4 flex items-center justify-between gap-2">
            <button
              onClick={handleAdd}
              disabled={draft.length >= MAX_USER_REITER}
              className="flex items-center gap-1.5 px-3 py-2 bg-gray-800 hover:bg-gray-700 text-gray-200 rounded-xl border border-gray-700 transition-colors disabled:opacity-30 text-sm"
            >
              <Plus size={16} />
              <span>{t("menschenReiter.addBtn")}</span>
              <span className="text-xs text-gray-500">
                {draft.length}/{MAX_USER_REITER}
              </span>
            </button>
            <button
              onClick={handleSave}
              className="flex items-center gap-2 px-5 py-2 bg-blue-600 hover:bg-blue-500 text-white rounded-xl font-medium transition-all active:scale-95 text-sm"
            >
              <Save size={16} />
              <span>{t("common.save")}</span>
            </button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

interface FilterGroupProps {
  label: string;
  options: Array<{ id: string; label: string }>;
  selected: string[];
  onToggle: (id: string) => void;
  emptyHint: string;
}

function FilterGroup({ label, options, selected, onToggle, emptyHint }: FilterGroupProps) {
  return (
    <div>
      <p className="text-xs font-semibold uppercase tracking-wider text-gray-500 mb-1.5">
        {label}
      </p>
      {options.length === 0 ? (
        <p className="text-xs text-gray-600 italic">{emptyHint}</p>
      ) : (
        <div className="flex flex-wrap gap-1.5">
          {options.map((opt) => {
            const active = selected.includes(opt.id);
            return (
              <button
                key={opt.id}
                onClick={() => onToggle(opt.id)}
                className={`px-2.5 py-1 rounded-lg text-xs transition-colors border ${
                  active
                    ? "bg-blue-600 border-blue-500 text-white"
                    : "bg-gray-800 border-gray-700 text-gray-300 hover:border-gray-600"
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
