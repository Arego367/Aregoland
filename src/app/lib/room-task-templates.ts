/**
 * Aufgaben-Vorlagen pro Raum (1177).
 *
 * Eine Vorlage ist ein wiederverwendbarer Satz von Items. Anwenden erzeugt
 * N RoomTasks in einem Schwung — Fälligkeiten werden aus `relativeDueDays`
 * + Anker-Datum berechnet, Zuweisungen aus `defaultAssigneeRole` über die
 * aktuellen Raum-Mitglieder aufgelöst (oder per Override durch den Anwender).
 *
 * Storage-Layout (clientseitig, pro Raum):
 *   - `aregoland_room_task_templates_<spaceId>` → RoomTaskTemplate[]
 *
 * Sync: Vorlagen reisen in `SpaceSyncPayload.taskTemplates` mit dem normalen
 * Raum-Sync (Versions-LWW, identische Mechanik wie `customEmojis`/`reports`).
 * Per-Template-Updates werden auf Raum-Ebene LWW-mergt — kein eigener Item-
 * level-Merge nötig.
 */

import type { RoomTask, RoomTaskTemplate, RoomTaskTemplateItem } from '@/app/types';
import { addRoomTask, type RoomTaskInput } from '@/app/lib/room-tasks';
import { isRewardActiveForSpace } from '@/app/lib/room-tasks';
import { writeLocal, readLocal, localKeyFamily, type LocalKey } from "@/app/lib/local-store";

// ── Storage-Keys ────────────────────────────────────────────────────────────

const TEMPLATES_PREFIX = 'aregoland_room_task_templates_';
const SPACES_KEY = 'aregoland_spaces';

const templatesKeyOf = localKeyFamily(TEMPLATES_PREFIX, {
  travels: "space",
  how: "Aufgaben-Vorlagen reisen im Haus-Abgleich mit (taskTemplates).",
});

function templatesKey(spaceId: string): LocalKey {
  return templatesKeyOf(spaceId);
}

interface SpaceMemberLite {
  deviceId: string;
  role: string;
  /** Multi-role members carry the full list here (`role` is only the primary one). */
  roles?: string[];
}

interface SpaceLite {
  id: string;
  founderId?: string;
  members?: SpaceMemberLite[];
}

function loadSpace(spaceId: string): SpaceLite | null {
  try {
    const raw = JSON.parse(readLocal(SPACES_KEY) ?? '[]') as SpaceLite[];
    if (!Array.isArray(raw)) return null;
    return raw.find((s) => s && s.id === spaceId) ?? null;
  } catch {
    return null;
  }
}

// ── CRUD ────────────────────────────────────────────────────────────────────

export function loadTemplatesForSpace(spaceId: string): RoomTaskTemplate[] {
  try {
    // Through the same door `saveTemplates` writes through (P16 shelf).
    const parsed = JSON.parse(readLocal(templatesKey(spaceId)) ?? '[]');
    return Array.isArray(parsed) ? (parsed as RoomTaskTemplate[]) : [];
  } catch {
    return [];
  }
}

export function saveTemplates(spaceId: string, templates: RoomTaskTemplate[]): void {
  writeLocal(templatesKey(spaceId), JSON.stringify(templates));
  notifyTemplatesChanged(spaceId);
}

export function getTemplate(spaceId: string, templateId: string): RoomTaskTemplate | undefined {
  return loadTemplatesForSpace(spaceId).find((t) => t.id === templateId);
}

export interface TemplateInput {
  name: string;
  description?: string;
  items: RoomTaskTemplateItem[];
  createdBy: string;
}

export function createTemplate(spaceId: string, input: TemplateInput): RoomTaskTemplate {
  const now = new Date().toISOString();
  const template: RoomTaskTemplate = {
    id: crypto.randomUUID(),
    spaceId,
    name: input.name,
    description: input.description,
    items: input.items.map(sanitizeItem),
    createdAt: now,
    updatedAt: now,
    createdBy: input.createdBy,
  };
  const all = loadTemplatesForSpace(spaceId);
  all.push(template);
  saveTemplates(spaceId, all);
  return template;
}

export type TemplatePatch = Partial<Omit<RoomTaskTemplate, 'id' | 'spaceId' | 'createdBy' | 'createdAt'>>;

export function updateTemplate(
  spaceId: string,
  templateId: string,
  patch: TemplatePatch,
): RoomTaskTemplate | undefined {
  const all = loadTemplatesForSpace(spaceId);
  const idx = all.findIndex((t) => t.id === templateId);
  if (idx < 0) return undefined;
  const merged: RoomTaskTemplate = {
    ...all[idx],
    ...patch,
    items: patch.items ? patch.items.map(sanitizeItem) : all[idx].items,
    updatedAt: new Date().toISOString(),
  };
  all[idx] = merged;
  saveTemplates(spaceId, all);
  return merged;
}

export function deleteTemplate(spaceId: string, templateId: string): void {
  const remaining = loadTemplatesForSpace(spaceId).filter((t) => t.id !== templateId);
  saveTemplates(spaceId, remaining);
}

/**
 * Empfangs-Pfad: Vorlagen-Array komplett ersetzen, wenn ein Raum-Sync mit
 * neuerer `versionMeta` ankommt (analog zu `replaceCustomEmojis`).
 */
export function replaceTemplates(spaceId: string, templates: RoomTaskTemplate[]): void {
  saveTemplates(spaceId, templates.map(sanitizeTemplate));
}

function sanitizeTemplate(input: RoomTaskTemplate): RoomTaskTemplate {
  return {
    id: String(input.id),
    spaceId: String(input.spaceId),
    name: String(input.name ?? ''),
    description: typeof input.description === 'string' ? input.description : undefined,
    items: Array.isArray(input.items) ? input.items.map(sanitizeItem) : [],
    createdAt: String(input.createdAt ?? new Date().toISOString()),
    updatedAt: String(input.updatedAt ?? input.createdAt ?? new Date().toISOString()),
    createdBy: String(input.createdBy ?? ''),
  };
}

function sanitizeItem(input: RoomTaskTemplateItem): RoomTaskTemplateItem {
  const item: RoomTaskTemplateItem = {
    title: String(input.title ?? ''),
  };
  if (typeof input.description === 'string' && input.description.trim()) {
    item.description = input.description;
  }
  if (typeof input.relativeDueDays === 'number' && Number.isFinite(input.relativeDueDays)) {
    item.relativeDueDays = Math.floor(input.relativeDueDays);
  }
  if (typeof input.defaultAssigneeRole === 'string' && input.defaultAssigneeRole.trim()) {
    item.defaultAssigneeRole = input.defaultAssigneeRole;
  }
  if (
    typeof input.defaultRewardPoints === 'number' &&
    Number.isFinite(input.defaultRewardPoints) &&
    input.defaultRewardPoints > 0
  ) {
    item.defaultRewardPoints = Math.floor(input.defaultRewardPoints);
  }
  return item;
}

// ── Anwenden / Instanzieren ─────────────────────────────────────────────────

export interface InstantiateOptions {
  /** YYYY-MM-DD — Anker-Datum für die Fälligkeits-Berechnung. */
  anchorDate: string;
  /**
   * Pro-Item-Override für die Zuweisung. Key ist der Item-Index (0-basiert),
   * Wert die Liste deviceIds, an die das Item zugewiesen werden soll.
   * Wenn ein Item keinen Override hat, fällt die Auflösung auf
   * `defaultAssigneeRole` (alle Mitglieder mit dieser Rolle) zurück. Ist
   * weder Override noch Default-Rolle gesetzt, bleibt die Aufgabe unzugewiesen.
   */
  assigneeOverrides?: Record<number, string[]>;
  /** DeviceId des Anwenders (wird `createdBy` auf den erzeugten Tasks). */
  createdBy: string;
}

export interface InstantiationResult {
  /** Die erzeugten Aufgaben — der Caller ist für den Fan-Out (`fanOutRoomTaskUpsert`) zuständig. */
  tasks: RoomTask[];
  /** Anzahl der erzeugten Aufgaben (= `tasks.length`, bequemer Helper). */
  count: number;
}

export function instantiateTemplate(
  spaceId: string,
  templateId: string,
  options: InstantiateOptions,
): InstantiationResult {
  const template = getTemplate(spaceId, templateId);
  if (!template) return { tasks: [], count: 0 };

  const space = loadSpace(spaceId);
  const membersByRole = buildMembersByRole(space);
  const rewardActive = isRewardActiveForSpace(spaceId);
  const created: RoomTask[] = [];

  for (let i = 0; i < template.items.length; i++) {
    const item = template.items[i];
    const assigneeIds = resolveAssignees(item, i, options.assigneeOverrides, membersByRole);
    const dueDate = computeDueDate(options.anchorDate, item.relativeDueDays);
    const input: RoomTaskInput = {
      title: item.title,
      description: item.description,
      assignedTo: assigneeIds,
      dueDate,
      proofRequired: false,
      proofVisibility: 'requester_and_assignee',
      tags: [],
      createdBy: options.createdBy,
      rewardPoints:
        rewardActive && item.defaultRewardPoints && item.defaultRewardPoints > 0
          ? Math.floor(item.defaultRewardPoints)
          : undefined,
    };
    created.push(addRoomTask(spaceId, input));
  }

  return { tasks: created, count: created.length };
}

function buildMembersByRole(space: SpaceLite | null): Map<string, string[]> {
  const map = new Map<string, string[]>();
  if (!space) return map;
  for (const m of space.members ?? []) {
    if (!m?.deviceId) continue;
    // Every role of a multi-role member counts (same rule as `memberRoleList`).
    const roles = Array.isArray(m.roles) && m.roles.length > 0 ? m.roles : (m.role ? [m.role] : []);
    for (const role of new Set(roles)) {
      const list = map.get(role) ?? [];
      list.push(m.deviceId);
      map.set(role, list);
    }
  }
  // Gründer ohne members-Eintrag landet als 'founder' im Lookup — der Foundation-
  // Code hält den Gründer immer in members, aber zur Sicherheit hinzufügen.
  if (space.founderId && !(map.get('founder') ?? []).includes(space.founderId)) {
    const list = map.get('founder') ?? [];
    list.push(space.founderId);
    map.set('founder', list);
  }
  return map;
}

function resolveAssignees(
  item: RoomTaskTemplateItem,
  index: number,
  overrides: Record<number, string[]> | undefined,
  membersByRole: Map<string, string[]>,
): string[] {
  const override = overrides?.[index];
  if (override) return [...new Set(override)];
  if (item.defaultAssigneeRole) {
    return [...new Set(membersByRole.get(item.defaultAssigneeRole) ?? [])];
  }
  return [];
}

function computeDueDate(anchor: string, relativeDays: number | undefined): string | undefined {
  if (typeof relativeDays !== 'number' || !Number.isFinite(relativeDays)) return undefined;
  if (!anchor) return undefined;
  const d = new Date(anchor + 'T00:00:00');
  if (Number.isNaN(d.getTime())) return undefined;
  d.setDate(d.getDate() + Math.floor(relativeDays));
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

// ── Change-Event ────────────────────────────────────────────────────────────

const TEMPLATES_CHANGED_EVENT = 'aregoland:room-task-templates-changed';

function notifyTemplatesChanged(spaceId: string): void {
  try {
    window.dispatchEvent(
      new CustomEvent(TEMPLATES_CHANGED_EVENT, { detail: { spaceId } }),
    );
  } catch {
    /* SSR / no window — ignore */
  }
}

export function subscribeTemplatesChanged(handler: (spaceId: string) => void): () => void {
  const listener = (e: Event) => {
    const detail = (e as CustomEvent<{ spaceId: string }>).detail;
    if (detail?.spaceId) handler(detail.spaceId);
  };
  window.addEventListener(TEMPLATES_CHANGED_EVENT, listener);
  return () => window.removeEventListener(TEMPLATES_CHANGED_EVENT, listener);
}
