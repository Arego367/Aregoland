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
import { patchWire } from '@/app/lib/room-tasks';
import { isChildAccount } from '@/app/lib/child-lock';
import { isMyChild } from '@/app/lib/space-child-guardians';
import { localKeyFamily } from "@/app/lib/local-store";
import { houseRoles, houseRolesAct, houseText, type HouseSyncRules } from "@/app/lib/core/house-core";

// 4013f (N2, 3642s): the templates' records, their cleaning and applying a
// template run in the core (`core/src/cards/house/room_templates.rs`, part
// `roles`). Here stay the drawn ids, the local calendar (`computeDueDate`),
// whether this is a child account and which children are mine — the core
// asks — and the change event.

// ── Storage-Keys ────────────────────────────────────────────────────────────

const TEMPLATES_PREFIX = 'aregoland_room_task_templates_';

const templatesKeyOf = localKeyFamily(TEMPLATES_PREFIX, {
  travels: "space",
  how: "Aufgaben-Vorlagen reisen im Haus-Abgleich mit (taskTemplates).",
});
// The core names the key itself (`room_templates.rs`); declared here for the door list.
void templatesKeyOf;

const RULES: HouseSyncRules = {
  dueDate: (anchor: string, days: number | undefined) => computeDueDate(anchor, days) ?? null,
  uuid: () => crypto.randomUUID(),
  isMyChild: (id: string) => isMyChild(id),
};

function wire(args: Record<string, unknown>): Record<string, string | undefined> {
  return Object.fromEntries(Object.entries(args).map(([k, v]) => [k, houseText(v)]));
}

// ── CRUD ────────────────────────────────────────────────────────────────────

export function loadTemplatesForSpace(spaceId: string): RoomTaskTemplate[] {
  // Through the same door `saveTemplates` writes through (P16 shelf).
  return houseRoles<RoomTaskTemplate[]>('loadTemplatesForSpace', wire({ spaceId }));
}

export function saveTemplates(spaceId: string, templates: RoomTaskTemplate[]): void {
  houseRolesAct<void>('saveTemplates', wire({ spaceId, templates }));
  notifyTemplatesChanged(spaceId);
}

export function getTemplate(spaceId: string, templateId: string): RoomTaskTemplate | undefined {
  return houseRoles<RoomTaskTemplate | undefined>('getTemplate', wire({ spaceId, templateId }));
}

export interface TemplateInput {
  name: string;
  description?: string;
  items: RoomTaskTemplateItem[];
  createdBy: string;
}

export function createTemplate(spaceId: string, input: TemplateInput): RoomTaskTemplate {
  const template = houseRolesAct<RoomTaskTemplate>('createTemplate', wire({ spaceId, input, id: crypto.randomUUID() }));
  notifyTemplatesChanged(spaceId);
  return template;
}

export type TemplatePatch = Partial<Omit<RoomTaskTemplate, 'id' | 'spaceId' | 'createdBy' | 'createdAt'>>;

export function updateTemplate(
  spaceId: string,
  templateId: string,
  patch: TemplatePatch,
): RoomTaskTemplate | undefined {
  const merged = houseRolesAct<RoomTaskTemplate | undefined>('updateTemplate', wire({ spaceId, templateId, patch: patchWire(patch) }));
  if (merged !== undefined) notifyTemplatesChanged(spaceId);
  return merged;
}

export function deleteTemplate(spaceId: string, templateId: string): void {
  houseRolesAct<void>('deleteTemplate', wire({ spaceId, templateId }));
  notifyTemplatesChanged(spaceId);
}

/**
 * Empfangs-Pfad: Vorlagen-Array komplett ersetzen, wenn ein Raum-Sync mit
 * neuerer `versionMeta` ankommt (analog zu `replaceCustomEmojis`). Jedes Feld
 * wird dabei bereinigt (im Kern).
 */
export function replaceTemplates(spaceId: string, templates: RoomTaskTemplate[]): void {
  houseRolesAct<void>('replaceTemplates', wire({ spaceId, templates }));
  notifyTemplatesChanged(spaceId);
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
  return houseRolesAct<InstantiationResult>('instantiateTemplate', wire({ spaceId, templateId, options, child: isChildAccount() }), RULES);
}

/** The local calendar day `relativeDays` after `anchor` (YYYY-MM-DD), or `undefined`. */
export function computeDueDate(anchor: string, relativeDays: number | undefined): string | undefined {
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
