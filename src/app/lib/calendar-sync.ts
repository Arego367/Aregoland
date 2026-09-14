/**
 * Calendar-Sync — verteilt persönliche Kalender-Daten zwischen verknüpften
 * Geräten desselben EUDI-Hash über den `device-sync.ts`-Kanal (1079 / Welle C,
 * Pattern wie `auth/contacts.ts` aus 1070 Sub b).
 *
 * Töpfe (alle in localStorage, gleicher Browser-Origin):
 *  - `aregoland_calendar_events`             — CalendarEvent[]
 *  - `aregoland_calendar_time_blocks`        — TimeBlock[]
 *  - `aregoland_calendar_birthdays`          — CalendarBirthday[]
 *  - `aregoland_calendar_layers`             — CalendarLayer[]   (persönliche Layer-Konfig, nicht Raum-Posts)
 *  - `aregoland_calendar_labels`             — CalendarLabel[]
 *  - `aregoland_calendar_invitations`        — ReceivedInvitation[]
 *
 * Konfliktauflösung: Last-Write-Wins via `updatedAt`-Timestamp pro Datensatz.
 * Datensätze ohne `updatedAt` (Bestand) zählen als epoch und werden vom
 * synchronisierten Stand der anderen Geräte ersetzt sobald dieser eintrifft.
 *
 * Voll-/Delta-Abgleich, LWW und Lösch-Notizen liegen zentral im gemeinsamen
 * Daten-Verteiler (sync-engine.ts); dieses Modul registriert die Töpfe.
 *
 * Reminder-Reconciliation (Nach-Abgleich-Haken): bei übernommenen Fern-
 * Änderungen werden die SW-Reminder lokal nachgezogen, damit Notifications auf
 * jedem Gerät korrekt feuern. Service Worker dedupliziert über
 * `tag: reminder-${eventId}`.
 */

import type {
  CalendarEvent,
  TimeBlock,
  CalendarBirthday,
  CalendarLayer,
  CalendarLabel,
  InviteStatus,
  BlockTypeDef,
} from "@/app/types";
import { BLOCK_TYPES_KEY } from "@/app/lib/block-types";
import { registerSyncPot, syncUpsert, syncRemove, definePot } from "@/app/lib/sync-engine";
import { logDiag } from "@/app/lib/diagnostics";
import {
  loadInvitations,
  saveInvitations,
  type ReceivedInvitation,
} from "@/app/lib/calendar-invitations";
import {
  scheduleReminder as scheduleSWReminder,
  cancelReminder,
  scheduleBirthdayReminder,
  cancelBirthdayReminder,
  scheduleBlockReminder,
  cancelBlockReminder,
} from "@/app/lib/reminder-scheduler";
import {
  markTombstone,
  clearTombstone,
  isResurrection,
} from "@/app/lib/device-sync-tombstones";
import { readLocal, writeLocal, type LocalKey, localKey } from "@/app/lib/local-store";

// Topf-Namen am Verteiler (zugleich Lösch-Notiz-Töpfe) — ein Topf pro Datentopf.
export const POT_EVENT = definePot<CalendarEvent>("cal_event");
const POT_BLOCK = definePot<TimeBlock>("cal_block");
const POT_BIRTHDAY = definePot<CalendarBirthday>("cal_birthday");
const POT_LAYER = definePot<CalendarLayer>("cal_layer");
const POT_LABEL = definePot<CalendarLabel>("cal_label");
export const POT_INVITATION = definePot<ReceivedInvitation>("cal_invitation");
const POT_BLOCK_TYPE = definePot<BlockTypeDef>("cal_block_type"); // Upsert-only (Soft-Delete via `deleted`-Flag)

// ── Storage Keys (gleiche Konstanten wie die Konsumenten verwenden) ──────────

/** Exportiert fuer `storage-watch-keys.ts`: die Absage bei vollem Speicher
 *  fragt genau ueber diesen Schluessel ab (`0 App Modul.md` 0.48). Darum als
 *  Konstante und nicht als Zeichenkette in der Oberflaeche — ein umbenannter
 *  Schluessel liesse den Hinweis sonst still verschwinden. */
// Die Kalender-Schlüssel stehen HIER, bei den Töpfen, die sie tragen (1685) —
// `CalendarScreen.tsx` und `calendar-events-store.ts` holen sie von hier.
export const CAL_EVENTS_KEY = localKey("aregoland_calendar_events", { travels: "pot", pot: "cal_event" });
export const TIME_BLOCKS_KEY = localKey("aregoland_calendar_time_blocks", { travels: "pot", pot: "cal_block" });
export const BIRTHDAYS_KEY = localKey("aregoland_calendar_birthdays", { travels: "pot", pot: "cal_birthday" });
export const LAYERS_KEY = localKey("aregoland_calendar_layers", { travels: "pot", pot: "cal_layer" });
export const LABELS_KEY = localKey("aregoland_calendar_labels", { travels: "pot", pot: "cal_label" });

function nowIso(): string { return new Date().toISOString(); }

/** Stempelt ein Objekt mit `updatedAt = jetzt`, falls noch nicht vorhanden. */
export function stampUpdatedAt<T extends { updatedAt?: string }>(obj: T): T {
  return { ...obj, updatedAt: nowIso() };
}

/** Vergleicht zwei `updatedAt`-Werte. Fehlend → epoch (= verliert immer). */
function ts(updatedAt?: string): number {
  return updatedAt ? Date.parse(updatedAt) || 0 : 0;
}

function safeRead<T>(key: string): T[] {
  try {
    const raw = readLocal(key);
    return raw ? (JSON.parse(raw) as T[]) : [];
  } catch {
    return [];
  }
}

function safeWrite(key: LocalKey, list: unknown): void {
  writeLocal(key, JSON.stringify(list));
}

// ── UI-Reaktivitäts-Events (gleiche Tags wie die existierenden Stores) ──────

function notifyEvents() { dispatch("aregoland-calendar-events-changed"); }
function notifyBirthdays() { dispatch("aregoland-calendar-birthdays-changed"); }
function notifyTimeBlocks() { dispatch("aregoland-calendar-time-blocks-changed"); }
function notifyBlockTypes() { dispatch("aregoland-calendar-block-types-changed"); }
function notifyLayers() { dispatch("aregoland-calendar-layers-changed"); }
function notifyLabels() { dispatch("aregoland-calendar-labels-changed"); }

function dispatch(name: string) {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(name));
  }
}

// ── internalSave* / internalRemove* (LWW, kein Re-Broadcast) ────────────────

export function internalSaveEvent(ev: CalendarEvent): boolean {
  if (isResurrection(POT_EVENT, ev.id, ts(ev.updatedAt))) return false;
  const all = safeRead<CalendarEvent>(CAL_EVENTS_KEY);
  const idx = all.findIndex((e) => e.id === ev.id);
  if (idx >= 0) {
    if (ts(all[idx].updatedAt) >= ts(ev.updatedAt)) return false;
    all[idx] = ev;
  } else {
    all.push(ev);
  }
  clearTombstone(POT_EVENT, ev.id);
  safeWrite(CAL_EVENTS_KEY, all);
  notifyEvents();
  return true;
}

export function internalRemoveEvent(eventId: string, deletedAtMs = Date.now()): boolean {
  markTombstone(POT_EVENT, eventId, deletedAtMs);
  const all = safeRead<CalendarEvent>(CAL_EVENTS_KEY);
  const filtered = all.filter((e) => e.id !== eventId);
  if (filtered.length === all.length) return false;
  safeWrite(CAL_EVENTS_KEY, filtered);
  notifyEvents();
  return true;
}

export function internalSaveTimeBlock(block: TimeBlock): boolean {
  if (isResurrection(POT_BLOCK, block.id, ts(block.updatedAt))) return false;
  const all = safeRead<TimeBlock>(TIME_BLOCKS_KEY);
  const idx = all.findIndex((b) => b.id === block.id);
  if (idx >= 0) {
    if (ts(all[idx].updatedAt) >= ts(block.updatedAt)) return false;
    all[idx] = block;
  } else {
    all.push(block);
  }
  clearTombstone(POT_BLOCK, block.id);
  safeWrite(TIME_BLOCKS_KEY, all);
  notifyTimeBlocks();
  return true;
}

export function internalRemoveTimeBlock(blockId: string, deletedAtMs = Date.now()): boolean {
  markTombstone(POT_BLOCK, blockId, deletedAtMs);
  const all = safeRead<TimeBlock>(TIME_BLOCKS_KEY);
  const filtered = all.filter((b) => b.id !== blockId);
  if (filtered.length === all.length) return false;
  safeWrite(TIME_BLOCKS_KEY, filtered);
  notifyTimeBlocks();
  return true;
}

// ── Block-Typ-Katalog (eigene Typen + Overrides eingebauter) ────────────────
// Der Katalog speichert Einträge inkl. `deleted`-Tombstone (versteckte Typen)
// als reguläre Datensätze — anders als die harten Löschungen oben. Ein Eintrag
// wird also nie physisch entfernt, sondern per LWW ge-upsertet.
export function internalSaveBlockType(def: BlockTypeDef): boolean {
  const all = safeRead<BlockTypeDef>(BLOCK_TYPES_KEY);
  const idx = all.findIndex((d) => d.id === def.id);
  if (idx >= 0) {
    if (ts(all[idx].updatedAt) >= ts(def.updatedAt)) return false;
    all[idx] = def;
  } else {
    all.push(def);
  }
  safeWrite(BLOCK_TYPES_KEY, all);
  notifyBlockTypes();
  return true;
}

export function internalSaveBirthday(bd: CalendarBirthday): boolean {
  if (isResurrection(POT_BIRTHDAY, bd.id, ts(bd.updatedAt))) return false;
  const all = safeRead<CalendarBirthday>(BIRTHDAYS_KEY);
  const idx = all.findIndex((b) => b.id === bd.id);
  if (idx >= 0) {
    if (ts(all[idx].updatedAt) >= ts(bd.updatedAt)) return false;
    all[idx] = bd;
  } else {
    all.push(bd);
  }
  clearTombstone(POT_BIRTHDAY, bd.id);
  safeWrite(BIRTHDAYS_KEY, all);
  notifyBirthdays();
  return true;
}

export function internalRemoveBirthday(birthdayId: string, deletedAtMs = Date.now()): boolean {
  markTombstone(POT_BIRTHDAY, birthdayId, deletedAtMs);
  const all = safeRead<CalendarBirthday>(BIRTHDAYS_KEY);
  const filtered = all.filter((b) => b.id !== birthdayId);
  if (filtered.length === all.length) return false;
  safeWrite(BIRTHDAYS_KEY, filtered);
  notifyBirthdays();
  return true;
}

export function internalSaveLayer(layer: CalendarLayer): boolean {
  if (isResurrection(POT_LAYER, layer.spaceId, ts(layer.updatedAt))) return false;
  const all = safeRead<CalendarLayer>(LAYERS_KEY);
  const idx = all.findIndex((l) => l.spaceId === layer.spaceId);
  if (idx >= 0) {
    if (ts(all[idx].updatedAt) >= ts(layer.updatedAt)) return false;
    all[idx] = layer;
  } else {
    all.push(layer);
  }
  clearTombstone(POT_LAYER, layer.spaceId);
  safeWrite(LAYERS_KEY, all);
  notifyLayers();
  return true;
}

export function internalRemoveLayer(spaceId: string, deletedAtMs = Date.now()): boolean {
  markTombstone(POT_LAYER, spaceId, deletedAtMs);
  const all = safeRead<CalendarLayer>(LAYERS_KEY);
  const filtered = all.filter((l) => l.spaceId !== spaceId);
  if (filtered.length === all.length) return false;
  safeWrite(LAYERS_KEY, filtered);
  notifyLayers();
  return true;
}

/**
 * User-Action: Sichtbarkeit eines Raum-Layers togglen.
 * Stempelt updatedAt, persistiert, dispatcht UI-Event, broadcastet an verknüpfte Geräte (1079).
 * Aufrufer: CalendarSettingsTab (1174).
 */
export function toggleLayerVisibility(spaceId: string): void {
  const all = safeRead<CalendarLayer>(LAYERS_KEY);
  const idx = all.findIndex((l) => l.spaceId === spaceId);
  if (idx < 0) return;
  const updated = stampUpdatedAt({ ...all[idx], visible: !all[idx].visible });
  all[idx] = updated;
  safeWrite(LAYERS_KEY, all);
  notifyLayers();
  broadcastLayerUpsert(updated, 'update');
}

/**
 * User-Action: Farb-Override eines Raum-Layers setzen oder zurücksetzen (override === undefined).
 * Stempelt updatedAt, persistiert, dispatcht UI-Event, broadcastet an verknüpfte Geräte (1079).
 * Aufrufer: CalendarSettingsTab (1174).
 */
export function setLayerColorOverride(spaceId: string, override: string | undefined): void {
  const all = safeRead<CalendarLayer>(LAYERS_KEY);
  const idx = all.findIndex((l) => l.spaceId === spaceId);
  if (idx < 0) return;
  const copy: CalendarLayer = { ...all[idx] };
  if (override === undefined) delete copy.colorOverride;
  else copy.colorOverride = override;
  const updated = stampUpdatedAt(copy);
  all[idx] = updated;
  safeWrite(LAYERS_KEY, all);
  notifyLayers();
  broadcastLayerUpsert(updated, 'update');
}

export function internalSaveLabel(label: CalendarLabel): boolean {
  if (isResurrection(POT_LABEL, label.id, ts(label.updatedAt))) return false;
  const all = safeRead<CalendarLabel>(LABELS_KEY);
  const idx = all.findIndex((l) => l.id === label.id);
  if (idx >= 0) {
    if (ts(all[idx].updatedAt) >= ts(label.updatedAt)) return false;
    all[idx] = label;
  } else {
    all.push(label);
  }
  clearTombstone(POT_LABEL, label.id);
  safeWrite(LABELS_KEY, all);
  notifyLabels();
  return true;
}

export function internalRemoveLabel(labelId: string, deletedAtMs = Date.now()): boolean {
  markTombstone(POT_LABEL, labelId, deletedAtMs);
  const all = safeRead<CalendarLabel>(LABELS_KEY);
  const filtered = all.filter((l) => l.id !== labelId);
  if (filtered.length === all.length) return false;
  safeWrite(LABELS_KEY, filtered);
  notifyLabels();
  return true;
}

export function internalSaveInvitation(inv: ReceivedInvitation): boolean {
  if (isResurrection(POT_INVITATION, inv.eventId, ts(inv.updatedAt))) return false;
  const all = loadInvitations();
  const idx = all.findIndex((i) => i.eventId === inv.eventId);
  if (idx >= 0) {
    if (ts(all[idx].updatedAt) >= ts(inv.updatedAt)) return false;
    all[idx] = inv;
  } else {
    all.push(inv);
  }
  clearTombstone(POT_INVITATION, inv.eventId);
  saveInvitations(all);
  return true;
}

export function internalUpdateInvitationStatus(
  eventId: string,
  status: InviteStatus,
  updatedAt: string,
): boolean {
  const all = loadInvitations();
  const idx = all.findIndex((i) => i.eventId === eventId);
  if (idx < 0) return false;
  if (ts(all[idx].updatedAt) >= ts(updatedAt)) return false;
  all[idx] = { ...all[idx], myStatus: status, updatedAt };
  saveInvitations(all);
  return true;
}

export function internalRemoveInvitation(eventId: string, deletedAtMs = Date.now()): boolean {
  markTombstone(POT_INVITATION, eventId, deletedAtMs);
  const all = loadInvitations();
  const filtered = all.filter((i) => i.eventId !== eventId);
  if (filtered.length === all.length) return false;
  saveInvitations(filtered);
  return true;
}

// ── Verteil-Helfer (Schreibseite — Aufrufer haben lokal schon gespeichert) ───

export function broadcastEventUpsert(event: CalendarEvent, mode: 'add' | 'update' = 'update'): void {
  syncUpsert(POT_EVENT, event);
  logDiag("day", "calendar event → devices", `mode=${mode}`);
}

export function broadcastEventRemove(eventId: string): void {
  // syncRemove hinterlässt die Lösch-Notiz auch auf dem auslösenden Gerät
  // (sonst Wiederbelebung aus dem Voll-Stand eines Dritt-Geräts).
  syncRemove(POT_EVENT, eventId);
  logDiag("day", "calendar event → devices", "mode=remove");
}

export function broadcastBlockUpsert(block: TimeBlock, _mode: 'add' | 'update' = 'update'): void {
  syncUpsert(POT_BLOCK, block);
}

export function broadcastBlockRemove(blockId: string): void {
  syncRemove(POT_BLOCK, blockId);
}

/** Block-Typ-Katalog-Eintrag an die eigenen Geräte verteilen (add/update/Soft-Delete). */
export function broadcastBlockTypeUpsert(def: BlockTypeDef): void {
  syncUpsert(POT_BLOCK_TYPE, def);
}

export function broadcastBirthdayUpsert(birthday: CalendarBirthday, _mode: 'add' | 'update' = 'update'): void {
  syncUpsert(POT_BIRTHDAY, birthday);
}

export function broadcastBirthdayRemove(birthdayId: string): void {
  syncRemove(POT_BIRTHDAY, birthdayId);
}

export function broadcastLayerUpsert(layer: CalendarLayer, _mode: 'add' | 'update' = 'update'): void {
  syncUpsert(POT_LAYER, layer);
}

export function broadcastLayerRemove(spaceId: string): void {
  syncRemove(POT_LAYER, spaceId);
}

export function broadcastLabelUpsert(label: CalendarLabel, _mode: 'add' | 'update' = 'update'): void {
  syncUpsert(POT_LABEL, label);
}

export function broadcastLabelRemove(labelId: string): void {
  syncRemove(POT_LABEL, labelId);
}

export function broadcastInvitationAdd(invitation: ReceivedInvitation): void {
  syncUpsert(POT_INVITATION, invitation);
}

export function broadcastInvitationStatus(eventId: string, status: InviteStatus, updatedAt: string): void {
  // Status-Änderung reist als voller Einladungs-Datensatz (LWW über updatedAt).
  const inv = loadInvitations().find((i) => i.eventId === eventId);
  if (inv) {
    syncUpsert(POT_INVITATION, { ...inv, myStatus: status, updatedAt });
  }
}

export function broadcastInvitationRemove(eventId: string): void {
  syncRemove(POT_INVITATION, eventId);
}

// ── Registrierung am Verteiler (idempotent) ──────────────────────────────────
//
// Nach-Abgleich-Haken: SW-Reminder für übernommene Fern-Änderungen nachziehen —
// der Service Worker dedupliziert über `tag: reminder-${eventId}` u.ä.

let calendarSyncWired = false;

export function initCalendarSync(): void {
  if (calendarSyncWired) return;
  calendarSyncWired = true;

  registerSyncPot<CalendarEvent>({
    pot: POT_EVENT,
    idOf: (e) => e.id,
    updatedAtOf: (e) => e.updatedAt ?? "",
    applyUpsert: internalSaveEvent,
    applyRemove: (id) => internalRemoveEvent(id),
    readState: () => safeRead<CalendarEvent>(CAL_EVENTS_KEY),
    afterApply: (applied, removedIds) => {
      for (const e of applied) scheduleSWReminder(e).catch(() => {});
      for (const id of removedIds) cancelReminder(id).catch(() => {});
    },
  });

  registerSyncPot<TimeBlock>({
    pot: POT_BLOCK,
    idOf: (b) => b.id,
    updatedAtOf: (b) => b.updatedAt ?? "",
    applyUpsert: internalSaveTimeBlock,
    applyRemove: (id) => internalRemoveTimeBlock(id),
    readState: () => safeRead<TimeBlock>(TIME_BLOCKS_KEY),
    afterApply: (applied, removedIds) => {
      // Ersetzen → cancel + reschedule für die nächsten 14 Tage.
      for (const b of applied) {
        cancelBlockReminder(b.id).then(() => scheduleBlockReminder(b)).catch(() => {});
      }
      for (const id of removedIds) cancelBlockReminder(id).catch(() => {});
    },
  });

  registerSyncPot<BlockTypeDef>({
    pot: POT_BLOCK_TYPE,
    idOf: (d) => d.id,
    updatedAtOf: (d) => d.updatedAt ?? "",
    applyUpsert: internalSaveBlockType,
    applyRemove: () => false, // Upsert-only: Verstecken läuft als `deleted`-Flag
    readState: () => safeRead<BlockTypeDef>(BLOCK_TYPES_KEY),
  });

  registerSyncPot<CalendarBirthday>({
    pot: POT_BIRTHDAY,
    idOf: (b) => b.id,
    updatedAtOf: (b) => b.updatedAt ?? "",
    applyUpsert: internalSaveBirthday,
    applyRemove: (id) => internalRemoveBirthday(id),
    readState: () => safeRead<CalendarBirthday>(BIRTHDAYS_KEY),
    afterApply: (applied, removedIds) => {
      for (const bd of applied) {
        cancelBirthdayReminder(bd.id).then(() => scheduleBirthdayReminder(bd)).catch(() => {});
      }
      for (const id of removedIds) cancelBirthdayReminder(id).catch(() => {});
    },
  });

  registerSyncPot<CalendarLayer>({
    pot: POT_LAYER,
    idOf: (l) => l.spaceId,
    updatedAtOf: (l) => l.updatedAt ?? "",
    applyUpsert: internalSaveLayer,
    applyRemove: (id) => internalRemoveLayer(id),
    readState: () => safeRead<CalendarLayer>(LAYERS_KEY),
  });

  registerSyncPot<CalendarLabel>({
    pot: POT_LABEL,
    idOf: (l) => l.id,
    updatedAtOf: (l) => l.updatedAt ?? "",
    applyUpsert: internalSaveLabel,
    applyRemove: (id) => internalRemoveLabel(id),
    readState: () => safeRead<CalendarLabel>(LABELS_KEY),
  });

  registerSyncPot<ReceivedInvitation>({
    pot: POT_INVITATION,
    idOf: (i) => i.eventId,
    updatedAtOf: (i) => i.updatedAt ?? "",
    applyUpsert: internalSaveInvitation,
    applyRemove: (id) => internalRemoveInvitation(id),
    readState: loadInvitations,
  });
}
