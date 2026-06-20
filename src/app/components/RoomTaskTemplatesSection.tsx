import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  ChevronDown,
  ListPlus,
  PlayCircle,
  Pencil,
  Trash2,
  Plus,
  X,
} from "lucide-react";
import { AdaptiveSheet, DialogTitle } from "@/app/components/ui/AppDialog";
import {
  loadTemplatesForSpace,
  createTemplate,
  updateTemplate,
  deleteTemplate,
  instantiateTemplate,
  subscribeTemplatesChanged,
  type TemplateInput,
  type TemplatePatch,
  type InstantiateOptions,
} from "@/app/lib/room-task-templates";
import { fanOutRoomTaskUpsert } from "@/app/lib/room-tasks";
import Button from "./Button";
import type { RoomTaskTemplate, RoomTaskTemplateItem } from "@/app/types";

// ── RoomTaskTemplatesSection ───────────────────────────────────────────────
//
// Aufgabe 1177: Wiederverwendbare Aufgaben-Sets pro Raum. Eine Vorlage trägt
// N Items, beim Anwenden werden daraus N RoomTasks erzeugt (Fälligkeiten aus
// `relativeDueDays` + Anker-Datum, Zuweisungen über `defaultAssigneeRole` oder
// per-Item-Override). Die Sektion lebt im Aufgaben-Tab (6.34a) direkt unter
// der Aufgaben-Liste — kein eigener Sub-Tab, damit Vorlagen-Verwaltung und
// Aufgaben-Bestand auf einen Blick zusammen passen.
//
// ApplySheet-Container über AppDialog/AdaptiveSheet (Welle 4b, 1358). Vorher
// eigenes Overlay mit `bg-black/60`; jetzt zentrale Tokens.

const BUILTIN_ROLES = ["founder", "admin", "guest"] as const;

interface SpaceMemberLite {
  deviceId: string;
  displayName: string;
  role: string;
}

export interface RoomTaskTemplatesSectionProps {
  spaceId: string;
  myDeviceId: string;
  members: SpaceMemberLite[];
  /** Namen der Custom-Rollen im Raum — fließen in den Default-Rollen-Picker. */
  customRoleNames: string[];
  /** Darf der aktuelle Nutzer Vorlagen erstellen, ändern, löschen und anwenden? */
  canManage: boolean;
}

interface TemplateFormState {
  name: string;
  description: string;
  items: TemplateItemFormState[];
}

interface TemplateItemFormState {
  title: string;
  description: string;
  relativeDueDaysText: string;
  defaultAssigneeRole: string;
  defaultRewardPointsText: string;
}

const EMPTY_ITEM: TemplateItemFormState = {
  title: "",
  description: "",
  relativeDueDaysText: "",
  defaultAssigneeRole: "",
  defaultRewardPointsText: "",
};

const EMPTY_FORM: TemplateFormState = {
  name: "",
  description: "",
  items: [{ ...EMPTY_ITEM }],
};

function todayISO(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function formStateFromTemplate(template: RoomTaskTemplate): TemplateFormState {
  return {
    name: template.name,
    description: template.description ?? "",
    items: template.items.map((it) => ({
      title: it.title,
      description: it.description ?? "",
      relativeDueDaysText:
        typeof it.relativeDueDays === "number" ? String(it.relativeDueDays) : "",
      defaultAssigneeRole: it.defaultAssigneeRole ?? "",
      defaultRewardPointsText:
        typeof it.defaultRewardPoints === "number" && it.defaultRewardPoints > 0
          ? String(it.defaultRewardPoints)
          : "",
    })),
  };
}

function itemsFromForm(form: TemplateFormState): RoomTaskTemplateItem[] {
  return form.items
    .map((it) => {
      const title = it.title.trim();
      if (!title) return null;
      const item: RoomTaskTemplateItem = { title };
      if (it.description.trim()) item.description = it.description.trim();
      const days = parseIntOrNull(it.relativeDueDaysText);
      if (days !== null) item.relativeDueDays = days;
      if (it.defaultAssigneeRole.trim()) item.defaultAssigneeRole = it.defaultAssigneeRole.trim();
      const pts = parseIntOrNull(it.defaultRewardPointsText);
      if (pts !== null && pts > 0) item.defaultRewardPoints = pts;
      return item;
    })
    .filter((x): x is RoomTaskTemplateItem => x !== null);
}

function parseIntOrNull(s: string): number | null {
  const trimmed = s.trim();
  if (!trimmed) return null;
  const n = Number(trimmed);
  if (!Number.isFinite(n)) return null;
  return Math.floor(n);
}

export default function RoomTaskTemplatesSection({
  spaceId,
  myDeviceId,
  members,
  customRoleNames,
  canManage,
}: RoomTaskTemplatesSectionProps) {
  const { t } = useTranslation();

  const [expanded, setExpanded] = useState(false);
  const [templates, setTemplates] = useState<RoomTaskTemplate[]>(() =>
    loadTemplatesForSpace(spaceId),
  );
  const [editingTemplateId, setEditingTemplateId] = useState<string | null>(null);
  const [showAddForm, setShowAddForm] = useState(false);
  const [form, setForm] = useState<TemplateFormState>(EMPTY_FORM);
  const [applyingTemplateId, setApplyingTemplateId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const refresh = useCallback(() => {
    setTemplates(loadTemplatesForSpace(spaceId));
  }, [spaceId]);

  useEffect(() => {
    refresh();
  }, [refresh, spaceId]);

  useEffect(() => {
    return subscribeTemplatesChanged((changedSpaceId) => {
      if (changedSpaceId === spaceId) refresh();
    });
  }, [spaceId, refresh]);

  // Liste der Rollen, die im Default-Picker auswählbar sind: eingebaute
  // SpaceRoles + alle Custom-Rollen. „founder" und „admin" sind selten
  // sinnvoll als Default-Assignee (es gibt typisch nur einen), aber wir lassen
  // sie zu — der Anwender entscheidet.
  const roleOptions = useMemo(() => {
    const set = new Set<string>([...BUILTIN_ROLES, ...customRoleNames]);
    return Array.from(set);
  }, [customRoleNames]);

  const handleStartAdd = () => {
    setForm({ ...EMPTY_FORM, items: [{ ...EMPTY_ITEM }] });
    setEditingTemplateId(null);
    setShowAddForm(true);
  };

  const handleStartEdit = (template: RoomTaskTemplate) => {
    setForm(formStateFromTemplate(template));
    setEditingTemplateId(template.id);
    setShowAddForm(true);
  };

  const handleCancelForm = () => {
    setShowAddForm(false);
    setEditingTemplateId(null);
    setForm(EMPTY_FORM);
  };

  const handleSaveForm = () => {
    const name = form.name.trim();
    if (!name) return;
    const items = itemsFromForm(form);
    if (items.length === 0) return;
    if (editingTemplateId) {
      const patch: TemplatePatch = {
        name,
        description: form.description.trim() || undefined,
        items,
      };
      updateTemplate(spaceId, editingTemplateId, patch);
    } else {
      const input: TemplateInput = {
        name,
        description: form.description.trim() || undefined,
        items,
        createdBy: myDeviceId,
      };
      createTemplate(spaceId, input);
    }
    setShowAddForm(false);
    setEditingTemplateId(null);
    setForm(EMPTY_FORM);
  };

  const handleConfirmDelete = (templateId: string) => {
    deleteTemplate(spaceId, templateId);
    setConfirmDeleteId(null);
  };

  const handleApplyDone = (count: number) => {
    setApplyingTemplateId(null);
    if (count > 0) {
      // Erfolgs-Toast via globalem Event — die App-Toast-Lib hört darauf.
      window.dispatchEvent(
        new CustomEvent("aregoland:toast", {
          detail: {
            kind: "success",
            text: t("spaces.taskTemplates.applied", { count }),
          },
        }),
      );
    }
  };

  // Sichtbarkeit: Bei null Vorlagen blendet die Sektion sich für nicht-
  // Berechtigte komplett aus. Berechtigte sehen den „+"-Button immer.
  if (templates.length === 0 && !canManage) return null;

  const headerLabel = t("spaces.taskTemplates.heading", { count: templates.length });

  return (
    <div className="mt-6 border-t border-gray-800 pt-4">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="w-full flex items-center gap-2 text-start text-xs font-semibold uppercase tracking-wider text-gray-400 hover:text-white transition-colors"
      >
        <ListPlus size={14} aria-hidden="true" />
        <span className="flex-1">{headerLabel}</span>
        <ChevronDown
          size={14}
          className={`transition-transform ${expanded ? "rotate-180" : ""}`}
          aria-hidden="true"
        />
      </button>

      {expanded && (
        <div className="mt-3 space-y-2">
          {templates.length === 0 && (
            <div className="text-xs text-gray-500 italic py-2">
              {t("spaces.taskTemplates.empty")}
            </div>
          )}

          {templates.map((tpl) => (
            <div
              key={tpl.id}
              className="rounded-xl border border-gray-700 bg-gray-800/50 p-3 space-y-2"
            >
              <div className="flex items-start gap-2">
                <div className="flex-1 min-w-0">
                  <div className="text-sm font-semibold text-white truncate">{tpl.name}</div>
                  {tpl.description && (
                    <div className="text-xs text-gray-400 mt-0.5 line-clamp-2">
                      {tpl.description}
                    </div>
                  )}
                  <div className="text-[11px] text-gray-500 mt-1">
                    {t("spaces.taskTemplates.itemCount", { count: tpl.items.length })}
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-2 flex-wrap">
                {canManage && (
                  <Button
                    size="sm"
                    onClick={() => setApplyingTemplateId(tpl.id)}
                    className="text-xs"
                  >
                    <PlayCircle size={14} aria-hidden="true" />
                    {t("spaces.taskTemplates.apply")}
                  </Button>
                )}
                {canManage && (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => handleStartEdit(tpl)}
                    className="bg-gray-700 hover:bg-gray-600 text-gray-100 text-xs"
                  >
                    <Pencil size={14} aria-hidden="true" />
                    {t("spaces.taskTemplates.edit")}
                  </Button>
                )}
                {canManage && confirmDeleteId !== tpl.id && (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => setConfirmDeleteId(tpl.id)}
                    className="bg-gray-700 hover:bg-red-700 text-gray-300 hover:text-white text-xs font-normal"
                    aria-label={t("spaces.taskTemplates.delete")}
                  >
                    <Trash2 size={14} aria-hidden="true" />
                  </Button>
                )}
                {canManage && confirmDeleteId === tpl.id && (
                  <>
                    <Button
                      variant="danger"
                      size="sm"
                      onClick={() => handleConfirmDelete(tpl.id)}
                      className="text-xs"
                    >
                      {t("spaces.taskTemplates.confirmDelete")}
                    </Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => setConfirmDeleteId(null)}
                      className="bg-gray-700 hover:bg-gray-600 text-gray-200 text-xs font-normal"
                    >
                      {t("common.cancel")}
                    </Button>
                  </>
                )}
              </div>
            </div>
          ))}

          {canManage && !showAddForm && (
            <button
              onClick={handleStartAdd}
              className="w-full py-2.5 rounded-xl border border-dashed border-gray-600 text-gray-400 hover:text-white hover:border-gray-400 text-xs font-semibold transition-colors"
            >
              + {t("spaces.taskTemplates.create")}
            </button>
          )}

          {canManage && showAddForm && (
            <TemplateFormCard
              form={form}
              onChange={setForm}
              roleOptions={roleOptions}
              onSave={handleSaveForm}
              onCancel={handleCancelForm}
              isEditing={editingTemplateId !== null}
            />
          )}

          {applyingTemplateId && (
            <ApplySheet
              template={templates.find((tt) => tt.id === applyingTemplateId)!}
              members={members}
              myDeviceId={myDeviceId}
              spaceId={spaceId}
              onClose={() => setApplyingTemplateId(null)}
              onApplied={handleApplyDone}
            />
          )}
        </div>
      )}
    </div>
  );
}

// ── Template Form ──────────────────────────────────────────────────────────

interface TemplateFormCardProps {
  form: TemplateFormState;
  onChange: (next: TemplateFormState) => void;
  roleOptions: string[];
  onSave: () => void;
  onCancel: () => void;
  isEditing: boolean;
}

function TemplateFormCard({
  form,
  onChange,
  roleOptions,
  onSave,
  onCancel,
  isEditing,
}: TemplateFormCardProps) {
  const { t } = useTranslation();

  const updateItem = (idx: number, patch: Partial<TemplateItemFormState>) => {
    const items = [...form.items];
    items[idx] = { ...items[idx], ...patch };
    onChange({ ...form, items });
  };

  const removeItem = (idx: number) => {
    if (form.items.length <= 1) return;
    onChange({ ...form, items: form.items.filter((_, i) => i !== idx) });
  };

  const addItem = () => {
    onChange({ ...form, items: [...form.items, { ...EMPTY_ITEM }] });
  };

  const itemsValid = form.items.some((it) => it.title.trim());
  const canSave = form.name.trim() && itemsValid;

  return (
    <div className="rounded-xl border border-gray-700 bg-gray-800/70 p-3 space-y-3">
      <div className="text-xs font-semibold text-white">
        {isEditing
          ? t("spaces.taskTemplates.editHeading")
          : t("spaces.taskTemplates.createHeading")}
      </div>

      <div>
        <label className="text-[11px] text-gray-400 block mb-1">
          {t("spaces.taskTemplates.name")}
        </label>
        <input aria-label={t("spaces.taskTemplates.namePlaceholder")}
          type="text"
          value={form.name}
          onChange={(e) => onChange({ ...form, name: e.target.value })}
          placeholder={t("spaces.taskTemplates.namePlaceholder")}
          className="w-full px-2.5 py-1.5 rounded-lg bg-gray-900 border border-gray-700 text-sm text-white placeholder-gray-500 focus:outline-none focus:border-blue-500"
        />
      </div>

      <div>
        <label className="text-[11px] text-gray-400 block mb-1">
          {t("spaces.taskTemplates.description")}
        </label>
        <textarea aria-label={t("spaces.taskTemplates.descriptionPlaceholder")}
          value={form.description}
          onChange={(e) => onChange({ ...form, description: e.target.value })}
          placeholder={t("spaces.taskTemplates.descriptionPlaceholder")}
          rows={2}
          className="w-full px-2.5 py-1.5 rounded-lg bg-gray-900 border border-gray-700 text-sm text-white placeholder-gray-500 focus:outline-none focus:border-blue-500 resize-none"
        />
      </div>

      <div className="space-y-2">
        <div className="text-[11px] font-semibold text-gray-300">
          {t("spaces.taskTemplates.items")}
        </div>
        {form.items.map((item, idx) => (
          <div
            key={idx}
            className="rounded-lg border border-gray-700 bg-gray-900/60 p-2.5 space-y-2"
          >
            <div className="flex items-start gap-2">
              <div className="flex-1 min-w-0 space-y-2">
                <input aria-label={t("spaces.taskTemplates.itemTitle")}
                  type="text"
                  value={item.title}
                  onChange={(e) => updateItem(idx, { title: e.target.value })}
                  placeholder={t("spaces.taskTemplates.itemTitle")}
                  className="w-full px-2 py-1 rounded bg-gray-800 border border-gray-700 text-xs text-white placeholder-gray-500 focus:outline-none focus:border-blue-500"
                />
                <input aria-label={t("spaces.taskTemplates.itemDescription")}
                  type="text"
                  value={item.description}
                  onChange={(e) => updateItem(idx, { description: e.target.value })}
                  placeholder={t("spaces.taskTemplates.itemDescription")}
                  className="w-full px-2 py-1 rounded bg-gray-800 border border-gray-700 text-xs text-white placeholder-gray-500 focus:outline-none focus:border-blue-500"
                />
                <div className="grid grid-cols-3 gap-1.5">
                  <div>
                    <label className="text-[10px] text-gray-500 block mb-0.5">
                      {t("spaces.taskTemplates.itemDueDays")}
                    </label>
                    <input aria-label={t("spaces.taskTemplates.itemDueDays")}
                      type="number"
                      value={item.relativeDueDaysText}
                      onChange={(e) =>
                        updateItem(idx, { relativeDueDaysText: e.target.value })
                      }
                      placeholder="—"
                      className="w-full px-1.5 py-1 rounded bg-gray-800 border border-gray-700 text-xs text-white placeholder-gray-500 focus:outline-none focus:border-blue-500"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] text-gray-500 block mb-0.5">
                      {t("spaces.taskTemplates.itemDefaultRole")}
                    </label>
                    <select
                      value={item.defaultAssigneeRole}
                      onChange={(e) =>
                        updateItem(idx, { defaultAssigneeRole: e.target.value })
                      }
                      className="w-full px-1.5 py-1 rounded bg-gray-800 border border-gray-700 text-xs text-white focus:outline-none focus:border-blue-500"
                    >
                      <option value="">{t("spaces.taskTemplates.itemDefaultRoleNone")}</option>
                      {roleOptions.map((r) => (
                        <option key={r} value={r}>
                          {r}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="text-[10px] text-gray-500 block mb-0.5">
                      {t("spaces.taskTemplates.itemReward")}
                    </label>
                    <input aria-label={t("spaces.taskTemplates.itemReward")}
                      type="number"
                      min={0}
                      value={item.defaultRewardPointsText}
                      onChange={(e) =>
                        updateItem(idx, { defaultRewardPointsText: e.target.value })
                      }
                      placeholder="—"
                      className="w-full px-1.5 py-1 rounded bg-gray-800 border border-gray-700 text-xs text-white placeholder-gray-500 focus:outline-none focus:border-blue-500"
                    />
                  </div>
                </div>
              </div>
              {form.items.length > 1 && (
                <button
                  onClick={() => removeItem(idx)}
                  className="p-1 rounded text-gray-500 hover:text-red-400 hover:bg-red-500/10 transition-colors"
                  aria-label={t("spaces.taskTemplates.removeItem")}
                >
                  <X size={14} aria-hidden="true" />
                </button>
              )}
            </div>
          </div>
        ))}
        <button
          onClick={addItem}
          className="w-full py-1.5 rounded-lg border border-dashed border-gray-700 text-gray-500 hover:text-white hover:border-gray-500 text-xs font-medium flex items-center justify-center gap-1 transition-colors"
        >
          <Plus size={12} aria-hidden="true" />
          {t("spaces.taskTemplates.addItem")}
        </button>
      </div>

      <div className="flex gap-2 pt-1">
        <Button size="sm" onClick={onSave} disabled={!canSave} className="flex-1 text-xs">
          {isEditing ? t("spaces.taskTemplates.saveEdit") : t("spaces.taskTemplates.saveNew")}
        </Button>
        <Button
          variant="secondary"
          size="sm"
          onClick={onCancel}
          className="bg-gray-700 hover:bg-gray-600 text-gray-200 text-xs font-normal"
        >
          {t("common.cancel")}
        </Button>
      </div>
    </div>
  );
}

// ── Apply Sheet ────────────────────────────────────────────────────────────

interface ApplySheetProps {
  template: RoomTaskTemplate;
  members: SpaceMemberLite[];
  myDeviceId: string;
  spaceId: string;
  onClose: () => void;
  onApplied: (count: number) => void;
}

function ApplySheet({
  template,
  members,
  myDeviceId,
  spaceId,
  onClose,
  onApplied,
}: ApplySheetProps) {
  const { t } = useTranslation();
  const [anchorDate, setAnchorDate] = useState<string>(todayISO());

  // Per-Item-Override: nur Items mit `defaultAssigneeRole` brauchen einen
  // expliziten Default — die anderen bleiben ohne Override (= unzugewiesen
  // oder leer). Wir initialisieren `overrides[i]` mit den Default-Rolle-
  // Mitgliedern, damit das Sheet vorausgewählte Häkchen zeigt.
  const initialOverrides = useMemo(() => {
    const map: Record<number, string[]> = {};
    template.items.forEach((it, idx) => {
      if (it.defaultAssigneeRole) {
        const ids = members
          .filter((m) => m.role === it.defaultAssigneeRole)
          .map((m) => m.deviceId);
        map[idx] = ids;
      } else {
        map[idx] = [];
      }
    });
    return map;
  }, [template, members]);

  const [overrides, setOverrides] = useState<Record<number, string[]>>(initialOverrides);

  const toggleAssignee = (idx: number, deviceId: string) => {
    const current = overrides[idx] ?? [];
    const next = current.includes(deviceId)
      ? current.filter((id) => id !== deviceId)
      : [...current, deviceId];
    setOverrides({ ...overrides, [idx]: next });
  };

  const handleApply = () => {
    const options: InstantiateOptions = {
      anchorDate,
      assigneeOverrides: overrides,
      createdBy: myDeviceId,
    };
    const { tasks } = instantiateTemplate(spaceId, template.id, options);
    for (const task of tasks) {
      fanOutRoomTaskUpsert(spaceId, task);
    }
    // 6.34g: Lokale Ansicht des Anwenders sofort auffrischen. instantiateTemplate
    // speichert die Aufgaben nur, fanOutRoomTaskUpsert geht nur an Peers (der
    // Sender überspringt sich selbst). Ohne dieses Event bliebe die Aufgaben-Liste
    // im Raum und die DayView-Sektion „Aus Räumen" beim Ersteller stale, bis ein
    // anderes Ereignis ein Refresh auslöst. Ein Event für den spaceId deckt
    // Manager (RoomTaskManagerSection) und DayView gleichzeitig ab.
    if (tasks.length > 0) {
      window.dispatchEvent(
        new CustomEvent("aregoland:room-tasks-changed", {
          detail: { spaceId, kind: "apply" },
        }),
      );
    }
    // Award-Logik (1172c) läuft erst beim `done`-Wechsel — die frisch
    // erstellten Aufgaben stehen auf `open`, also hier kein Punkte-Pfad.
    onApplied(tasks.length);
  };

  return (
    <AdaptiveSheet open onClose={onClose} size="md" padding="compact">
      <div className="space-y-3 max-h-[85vh] overflow-y-auto">
        <div className="flex items-start gap-2">
          <div className="flex-1 min-w-0">
            <DialogTitle className="text-sm font-semibold text-white">
              {t("spaces.taskTemplates.applyHeading", { name: template.name })}
            </DialogTitle>
            <div className="text-[11px] text-gray-400 mt-0.5">
              {t("spaces.taskTemplates.itemCount", { count: template.items.length })}
            </div>
          </div>
          <button
            onClick={onClose}
            className="min-h-[44px] min-w-[44px] p-1 rounded text-gray-400 hover:text-white hover:bg-gray-800 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
            aria-label={t("common.cancel")}
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>

        <div>
          <label className="text-[11px] text-gray-400 block mb-1">
            {t("spaces.taskTemplates.anchorDate")}
          </label>
          <input aria-label={t("spaces.taskTemplates.anchorDate")}
            type="date"
            value={anchorDate}
            onChange={(e) => setAnchorDate(e.target.value)}
            className="w-full px-2.5 py-1.5 rounded-lg bg-gray-800 border border-gray-700 text-sm text-white focus:outline-none focus:border-blue-500"
          />
          <div className="text-[11px] text-gray-500 mt-1">
            {t("spaces.taskTemplates.anchorDateHint")}
          </div>
        </div>

        <div className="space-y-2">
          <div className="text-[11px] font-semibold text-gray-300">
            {t("spaces.taskTemplates.assignmentTitle")}
          </div>
          {template.items.map((it, idx) => {
            const hasDefault = !!it.defaultAssigneeRole;
            const selected = overrides[idx] ?? [];
            return (
              <div
                key={idx}
                className="rounded-lg border border-gray-700 bg-gray-800/60 p-2.5 space-y-1.5"
              >
                <div className="text-xs text-white font-medium">{it.title}</div>
                {hasDefault ? (
                  <>
                    <div className="text-[11px] text-gray-500">
                      {t("spaces.taskTemplates.assignmentRoleNote", {
                        role: it.defaultAssigneeRole,
                      })}
                    </div>
                    <div className="flex flex-wrap gap-1">
                      {members.map((m) => {
                        const isOn = selected.includes(m.deviceId);
                        return (
                          <button
                            key={m.deviceId}
                            onClick={() => toggleAssignee(idx, m.deviceId)}
                            className={`px-2 py-0.5 rounded-full text-[11px] border transition-colors ${
                              isOn
                                ? "bg-blue-600/30 border-blue-500 text-blue-200"
                                : "bg-gray-900 border-gray-700 text-gray-400 hover:text-white"
                            }`}
                          >
                            {m.displayName}
                          </button>
                        );
                      })}
                    </div>
                  </>
                ) : (
                  <div className="text-[11px] text-gray-500 italic">
                    {t("spaces.taskTemplates.assignmentNoneNote")}
                  </div>
                )}
              </div>
            );
          })}
        </div>

        <div className="flex gap-2 pt-1">
          <Button size="sm" onClick={handleApply} disabled={!anchorDate} className="flex-1">
            {t("spaces.taskTemplates.applyConfirm")}
          </Button>
          <Button
            variant="secondary"
            size="sm"
            onClick={onClose}
            className="bg-gray-700 hover:bg-gray-600 text-gray-200 font-normal"
          >
            {t("common.cancel")}
          </Button>
        </div>
      </div>
    </AdaptiveSheet>
  );
}
