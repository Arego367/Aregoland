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
 * Snapshot-Antwort: auf `request_snapshot` (von `device-sync.ts` beim Connect
 * eines neuen Geräts gefeuert) sendet jedes Gerät einen `calendar_snapshot`
 * mit allen sechs Töpfen — der Empfänger merged jedes Element via LWW.
 *
 * Reminder-Reconciliation: bei eintreffendem `calendar_event_*` /
 * `calendar_birthday_*` / `calendar_block_*` werden die SW-Reminder lokal
 * nachgezogen, damit Notifications auf jedem Gerät korrekt feuern. Service
 * Worker dedupliziert über `tag: reminder-${eventId}`.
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
import { getDeviceSync, type DeviceSyncEvent } from "@/app/lib/device-sync";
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
  exportTombstones,
  mergeTombstones,
} from "@/app/lib/device-sync-tombstones";

// Lösch-Notiz-Töpfe (Aufgabe 370) — ein Topf pro Datentopf.
const POT_EVENT = "cal_event";
const POT_BLOCK = "cal_block";
const POT_BIRTHDAY = "cal_birthday";
const POT_LAYER = "cal_layer";
const POT_LABEL = "cal_label";
const POT_INVITATION = "cal_invitation";

// ── Storage Keys (gleiche Konstanten wie die Konsumenten verwenden) ──────────

const CAL_EVENTS_KEY = "aregoland_calendar_events";
const TIME_BLOCKS_KEY = "aregoland_calendar_time_blocks";
const BIRTHDAYS_KEY = "aregoland_calendar_birthdays";
const LAYERS_KEY = "aregoland_calendar_layers";
const LABELS_KEY = "aregoland_calendar_labels";
const INVITATIONS_KEY = "aregoland_calendar_invitations";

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
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T[]) : [];
  } catch {
    return [];
  }
}

function safeWrite(key: string, list: unknown): void {
  localStorage.setItem(key, JSON.stringify(list));
}

// ── UI-Reaktivitäts-Events (gleiche Tags wie die existierenden Stores) ──────

function notifyEvents() { dispatch("aregoland-calendar-events-changed"); }
function notifyInvitations() { dispatch("aregoland-calendar-invitations-changed"); }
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

// ── Broadcast-Helfer (Schreibseite) ─────────────────────────────────────────

function broadcast(event: DeviceSyncEvent): void {
  getDeviceSync().broadcast(event).catch(() => {});
}

export function broadcastEventUpsert(event: CalendarEvent, mode: 'add' | 'update' = 'update'): void {
  broadcast({
    type: mode === 'add' ? 'calendar_event_add' : 'calendar_event_update',
    event,
    ts: nowIso(),
  });
  logDiag("day", "calendar event → devices", `mode=${mode}`);
}

export function broadcastEventRemove(eventId: string): void {
  // 370: lokale Löschung hinterlässt auch auf dem auslösenden Gerät eine Lösch-Notiz
  // (sonst Wiederbelebung aus dem Schnappschuss eines Dritt-Geräts). Idempotent.
  markTombstone(POT_EVENT, eventId);
  broadcast({ type: 'calendar_event_remove', eventId, ts: nowIso() });
  logDiag("day", "calendar event → devices", "mode=remove");
}

export function broadcastBlockUpsert(block: TimeBlock, mode: 'add' | 'update' = 'update'): void {
  broadcast({
    type: mode === 'add' ? 'calendar_block_add' : 'calendar_block_update',
    block,
    ts: nowIso(),
  });
}

export function broadcastBlockRemove(blockId: string): void {
  markTombstone(POT_BLOCK, blockId);
  broadcast({ type: 'calendar_block_remove', blockId, ts: nowIso() });
}

/** Block-Typ-Katalog-Eintrag an die eigenen Geräte broadcasten (add/update/tombstone). */
export function broadcastBlockTypeUpsert(def: BlockTypeDef): void {
  broadcast({ type: 'calendar_block_type_upsert', def, ts: nowIso() });
}

export function broadcastBirthdayUpsert(birthday: CalendarBirthday, mode: 'add' | 'update' = 'update'): void {
  broadcast({
    type: mode === 'add' ? 'calendar_birthday_add' : 'calendar_birthday_update',
    birthday,
    ts: nowIso(),
  });
}

export function broadcastBirthdayRemove(birthdayId: string): void {
  markTombstone(POT_BIRTHDAY, birthdayId);
  broadcast({ type: 'calendar_birthday_remove', birthdayId, ts: nowIso() });
}

export function broadcastLayerUpsert(layer: CalendarLayer, mode: 'add' | 'update' = 'update'): void {
  broadcast({
    type: mode === 'add' ? 'calendar_layer_add' : 'calendar_layer_update',
    layer,
    ts: nowIso(),
  });
}

export function broadcastLayerRemove(spaceId: string): void {
  markTombstone(POT_LAYER, spaceId);
  broadcast({ type: 'calendar_layer_remove', spaceId, ts: nowIso() });
}

export function broadcastLabelUpsert(label: CalendarLabel, mode: 'add' | 'update' = 'update'): void {
  broadcast({
    type: mode === 'add' ? 'calendar_label_add' : 'calendar_label_update',
    label,
    ts: nowIso(),
  });
}

export function broadcastLabelRemove(labelId: string): void {
  markTombstone(POT_LABEL, labelId);
  broadcast({ type: 'calendar_label_remove', labelId, ts: nowIso() });
}

export function broadcastInvitationAdd(invitation: ReceivedInvitation): void {
  broadcast({ type: 'calendar_invitation_add', invitation, ts: nowIso() });
}

export function broadcastInvitationStatus(eventId: string, status: InviteStatus, updatedAt: string): void {
  broadcast({ type: 'calendar_invitation_update', eventId, status, updatedAt, ts: nowIso() });
}

export function broadcastInvitationRemove(eventId: string): void {
  markTombstone(POT_INVITATION, eventId);
  broadcast({ type: 'calendar_invitation_remove', eventId, ts: nowIso() });
}

// ── Snapshot-Build (Antwort auf request_snapshot) ───────────────────────────

const ALL_CAL_POTS = [POT_EVENT, POT_BLOCK, POT_BIRTHDAY, POT_LAYER, POT_LABEL, POT_INVITATION];

function buildSnapshot(): DeviceSyncEvent {
  const events = safeRead<CalendarEvent>(CAL_EVENTS_KEY);
  const blocks = safeRead<TimeBlock>(TIME_BLOCKS_KEY);
  const birthdays = safeRead<CalendarBirthday>(BIRTHDAYS_KEY);
  logDiag("day", "calendar snapshot → new device", `events=${events.length} blocks=${blocks.length} birthdays=${birthdays.length}`);
  return {
    type: 'calendar_snapshot',
    events,
    blocks,
    blockTypes: safeRead<BlockTypeDef>(BLOCK_TYPES_KEY),
    birthdays,
    layers: safeRead<CalendarLayer>(LAYERS_KEY),
    labels: safeRead<CalendarLabel>(LABELS_KEY),
    invitations: safeRead<ReceivedInvitation>(INVITATIONS_KEY),
    tombstones: exportTombstones(ALL_CAL_POTS),
    ts: nowIso(),
  };
}

/**
 * 370: nach dem additiven Schnappschuss-Merge lokale Einträge entfernen, die eine
 * (jetzt bekannte) Lösch-Notiz verdeckt. Ohne Re-Broadcast — reiner lokaler Abgleich.
 */
function pruneTombstonedCalendar(): void {
  const prune = <T>(key: string, pot: string, idOf: (x: T) => string, notify: () => void) => {
    const all = safeRead<T>(key);
    const keep = all.filter((x) => !isResurrection(pot, idOf(x), ts((x as { updatedAt?: string }).updatedAt)));
    if (keep.length !== all.length) {
      safeWrite(key, keep);
      notify();
    }
  };
  prune<CalendarEvent>(CAL_EVENTS_KEY, POT_EVENT, (e) => e.id, notifyEvents);
  prune<TimeBlock>(TIME_BLOCKS_KEY, POT_BLOCK, (b) => b.id, notifyTimeBlocks);
  prune<CalendarBirthday>(BIRTHDAYS_KEY, POT_BIRTHDAY, (b) => b.id, notifyBirthdays);
  prune<CalendarLayer>(LAYERS_KEY, POT_LAYER, (l) => l.spaceId, notifyLayers);
  prune<CalendarLabel>(LABELS_KEY, POT_LABEL, (l) => l.id, notifyLabels);
  prune<ReceivedInvitation>(INVITATIONS_KEY, POT_INVITATION, (i) => i.eventId, notifyInvitations);
}

// ── Init: Empfangs-Listener am Device-Sync registrieren (idempotent) ────────

let calendarSyncWired = false;

export function initCalendarSync(): void {
  if (calendarSyncWired) return;
  calendarSyncWired = true;
  const sync = getDeviceSync();

  sync.onEvent((event) => {
    switch (event.type) {
      // ── Events ──
      case 'calendar_event_add':
      case 'calendar_event_update': {
        if (internalSaveEvent(event.event)) {
          logDiag("day", "calendar event ← device", `mode=${event.type === 'calendar_event_add' ? 'add' : 'update'}`);
          // Reminder lokal nachziehen — SW dedupliziert über `tag: reminder-${eventId}`.
          scheduleSWReminder(event.event).catch(() => {});
        }
        break;
      }
      case 'calendar_event_remove': {
        if (internalRemoveEvent(event.eventId, Date.parse(event.ts) || Date.now())) {
          cancelReminder(event.eventId).catch(() => {});
        }
        break;
      }

      // ── Time Blocks ──
      case 'calendar_block_add':
      case 'calendar_block_update': {
        if (internalSaveTimeBlock(event.block)) {
          // Ersetzen → cancel + reschedule für die nächsten 14 Tage.
          cancelBlockReminder(event.block.id)
            .then(() => scheduleBlockReminder(event.block))
            .catch(() => {});
        }
        break;
      }
      case 'calendar_block_remove': {
        if (internalRemoveTimeBlock(event.blockId, Date.parse(event.ts) || Date.now())) {
          cancelBlockReminder(event.blockId).catch(() => {});
        }
        break;
      }

      // ── Block-Typ-Katalog ──
      case 'calendar_block_type_upsert': {
        internalSaveBlockType(event.def);
        break;
      }

      // ── Birthdays ──
      case 'calendar_birthday_add':
      case 'calendar_birthday_update': {
        if (internalSaveBirthday(event.birthday)) {
          cancelBirthdayReminder(event.birthday.id)
            .then(() => scheduleBirthdayReminder(event.birthday))
            .catch(() => {});
        }
        break;
      }
      case 'calendar_birthday_remove': {
        if (internalRemoveBirthday(event.birthdayId, Date.parse(event.ts) || Date.now())) {
          cancelBirthdayReminder(event.birthdayId).catch(() => {});
        }
        break;
      }

      // ── Layers ──
      case 'calendar_layer_add':
      case 'calendar_layer_update': {
        internalSaveLayer(event.layer);
        break;
      }
      case 'calendar_layer_remove': {
        internalRemoveLayer(event.spaceId, Date.parse(event.ts) || Date.now());
        break;
      }

      // ── Labels ──
      case 'calendar_label_add':
      case 'calendar_label_update': {
        internalSaveLabel(event.label);
        break;
      }
      case 'calendar_label_remove': {
        internalRemoveLabel(event.labelId, Date.parse(event.ts) || Date.now());
        break;
      }

      // ── Invitations (eingehende Termin-Einladungen anderer Nutzer) ──
      case 'calendar_invitation_add': {
        internalSaveInvitation(event.invitation);
        break;
      }
      case 'calendar_invitation_update': {
        internalUpdateInvitationStatus(event.eventId, event.status, event.updatedAt);
        break;
      }
      case 'calendar_invitation_remove': {
        internalRemoveInvitation(event.eventId, Date.parse(event.ts) || Date.now());
        break;
      }

      // ── Snapshot (vom anderen Gerät als Antwort auf unseren Request) ──
      case 'calendar_snapshot': {
        mergeTombstones(event.tombstones);
        const eventsBefore = new Map(
          safeRead<CalendarEvent>(CAL_EVENTS_KEY).map((e) => [e.id, e.updatedAt] as const)
        );
        const blocksBefore = new Map(
          safeRead<TimeBlock>(TIME_BLOCKS_KEY).map((b) => [b.id, b.updatedAt] as const)
        );
        const bdBefore = new Map(
          safeRead<CalendarBirthday>(BIRTHDAYS_KEY).map((b) => [b.id, b.updatedAt] as const)
        );

        for (const e of event.events) internalSaveEvent(e);
        for (const b of event.blocks) internalSaveTimeBlock(b);
        for (const bt of event.blockTypes ?? []) internalSaveBlockType(bt);
        for (const bd of event.birthdays) internalSaveBirthday(bd);
        for (const l of event.layers) internalSaveLayer(l);
        for (const lb of event.labels) internalSaveLabel(lb);
        for (const inv of event.invitations) internalSaveInvitation(inv);

        // Reminder-Schedules nur für tatsächlich neuere/neue Einträge nachziehen.
        for (const e of event.events) {
          if (ts(e.updatedAt) > ts(eventsBefore.get(e.id))) {
            scheduleSWReminder(e).catch(() => {});
          }
        }
        for (const b of event.blocks) {
          if (ts(b.updatedAt) > ts(blocksBefore.get(b.id))) {
            cancelBlockReminder(b.id).then(() => scheduleBlockReminder(b)).catch(() => {});
          }
        }
        for (const bd of event.birthdays) {
          if (ts(bd.updatedAt) > ts(bdBefore.get(bd.id))) {
            cancelBirthdayReminder(bd.id).then(() => scheduleBirthdayReminder(bd)).catch(() => {});
          }
        }
        // Lokale Einträge entfernen, die fremde Lösch-Notizen verdecken (257b).
        pruneTombstonedCalendar();
        break;
      }

      // ── Snapshot-Anfrage vom anderen Gerät — eigenen Stand antworten ──
      case 'request_snapshot': {
        sync.broadcast(buildSnapshot()).catch(() => {});
        break;
      }
    }
  });
}
