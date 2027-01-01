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
 * Daten-Verteiler (sync-engine.ts); dieses Modul registriert die Töpfe. Since
 * 4100 the merge of a received record into its store runs in the core (part
 * `sync`, below); a received change that arrives before the cards module
 * stands waits for it (`afterCards`, `removeAfterCards` in `day-core.ts`).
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
import { registerSyncPot, syncUpsert, syncRemove, syncRemoveMany, definePot } from "@/app/lib/sync-engine";
import { logDiag } from "@/app/lib/diagnostics";
import { INVITATIONS_KEY, loadInvitations, type ReceivedInvitation } from "@/app/lib/calendar-invitations";
import {
  scheduleReminder as scheduleSWReminder,
  cancelReminder,
  scheduleBlockReminder,
  cancelBlockReminder,
} from "@/app/lib/reminder-scheduler";
import { markTombstone, clearTombstone, tombstonedAt } from "@/app/lib/device-sync-tombstones";
import { readLocal } from "@/app/lib/local-store";
import { afterCards, callSync, removeAfterCards, type SyncEffect } from "@/app/lib/day-core";
import { cardsReady } from "@/app/lib/core/app-core";

// Topf-Namen am Verteiler (zugleich Lösch-Notiz-Töpfe) — ein Topf pro Datentopf.
export const POT_EVENT = definePot<CalendarEvent>("cal_event");
const POT_BLOCK = definePot<TimeBlock>("cal_block");
const POT_BIRTHDAY = definePot<CalendarBirthday>("cal_birthday");
const POT_LAYER = definePot<CalendarLayer>("cal_layer");
const POT_LABEL = definePot<CalendarLabel>("cal_label");
export const POT_INVITATION = definePot<ReceivedInvitation>("cal_invitation");
const POT_BLOCK_TYPE = definePot<BlockTypeDef>("cal_block_type"); // Upsert-only (Soft-Delete via `deleted`-Flag)

// ── Storage Keys (gleiche Konstanten wie die Konsumenten verwenden) ──────────

// Die Kalender-Schlüssel stehen in `calendar-keys.ts` — einer Datei ohne eigene
// Abhängigkeiten. Bis 1685q standen sie hier, bei den Töpfen, die sie tragen; das
// war ein Import-Kreis mit `calendar-events-store.ts`, der zur Lade-Zeit in die
// TDZ lief. Der Grund steht dort. Hier werden sie nur noch BENUTZT, nicht
// weitergereicht: wer sie braucht, holt sie beim Eigentümer, sonst gäbe es
// wieder zwei Wege zum selben Schlüssel und einer davon führte durch den Kreis.
import { CAL_EVENTS_KEY, TIME_BLOCKS_KEY, BIRTHDAYS_KEY, LAYERS_KEY, LABELS_KEY } from "@/app/lib/calendar-keys";

function nowIso(): string { return new Date().toISOString(); }

/**
 * Stempelt ein Objekt mit `updatedAt = jetzt` — immer, ein vorhandener
 * Stempel wird überschrieben (4460dg: the doc said „falls noch nicht
 * vorhanden", the code and the core never did). The core's rule (part `sync`
 * `stamp`); this twin stays because the calendar's views and the import
 * call it synchronously on every save inside their own update loops:
 * change both together.
 */
export function stampUpdatedAt<T extends { updatedAt?: string }>(obj: T): T {
  return { ...obj, updatedAt: nowIso() };
}

/** Die Töpfe-Lese-Seite des Verteilers (Schnappschuss) — reine Speicher-Lesung. */
function safeRead<T>(key: string): T[] {
  try {
    const raw = readLocal(key);
    return raw ? (JSON.parse(raw) as T[]) : [];
  } catch {
    return [];
  }
}

// ── The core's part `sync` (4100) ───────────────────────────────────────────
//
// The merge of a received record (last-writer-wins over `updatedAt`, the
// deletion note at least as young keeping it out), a received removal, the
// layer's visibility and colour, an invitation's answer as the travelling
// record — the rules run in the core (`core/src/cards/day/sync.rs`). The web
// hands in the deletion note (the account card holds them), leaves the note
// a removal makes, and replays what the core answers: the change events, the
// note a newer record overtook, the hand-overs to the own devices.

const CHANGED: Record<string, string> = {
  cal_event: "aregoland-calendar-events-changed",
  cal_block: "aregoland-calendar-time-blocks-changed",
  cal_block_type: "aregoland-calendar-block-types-changed",
  cal_birthday: "aregoland-calendar-birthdays-changed",
  cal_layer: "aregoland-calendar-layers-changed",
  cal_label: "aregoland-calendar-labels-changed",
  cal_invitation: "aregoland-calendar-invitations-changed",
};

/** Replays the effects of part `sync` (also for `calendar-resync.ts`). */
export function replayCalendarSync(fx: SyncEffect[]): void {
  for (const e of fx) {
    if (e.e === "changed") dispatch(CHANGED[e.pot]);
    else if (e.e === "tombClear") clearTombstone(e.pot, e.id);
    else if (e.e === "upsert") {
      if (e.pot === "cal_event") broadcastEventUpsert(e.rec as CalendarEvent, "add");
      else if (e.pot === "cal_layer") broadcastLayerUpsert(e.rec as CalendarLayer);
      else if (e.pot === "cal_invitation") broadcastInvitationAdd(e.rec as ReceivedInvitation);
    }
  }
}

/** One call of part `sync`, its effects replayed; the web answer. */
export function calendarSyncCall<T>(act: boolean, q: string, args: Record<string, unknown>, prove?: (id: string, of: string) => boolean): T {
  const { ret, fx } = callSync<T>(act, q, args, prove);
  replayCalendarSync(fx);
  return ret;
}

function dispatch(name: string) {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(name));
  }
}

/** A received record into its pot's store (LWW, kein Re-Broadcast). */
function saveIn(pot: string, rec: object, id: unknown): boolean {
  // Every pot's note goes in; the core's pot table drops it for the block
  // types, which hide by their `deleted` flag and keep no notes (4460dg).
  const tomb = tombstonedAt(pot, id as string);
  return calendarSyncCall<boolean>(true, "save", { pot, rec, tomb });
}

/** A received removal: the note first, then the record goes. */
function removeIn(pot: string, id: string, deletedAtMs: number): boolean {
  markTombstone(pot, id, deletedAtMs);
  return calendarSyncCall<boolean>(true, "remove", { pot, id });
}

// ── internalSave* / internalRemove* (LWW, kein Re-Broadcast) ────────────────

export function internalSaveEvent(ev: CalendarEvent): boolean {
  return saveIn(POT_EVENT, ev, ev.id);
}

export function internalRemoveEvent(eventId: string, deletedAtMs = Date.now()): boolean {
  return removeIn(POT_EVENT, eventId, deletedAtMs);
}

export function internalSaveTimeBlock(block: TimeBlock): boolean {
  return saveIn(POT_BLOCK, block, block.id);
}

export function internalRemoveTimeBlock(blockId: string, deletedAtMs = Date.now()): boolean {
  return removeIn(POT_BLOCK, blockId, deletedAtMs);
}

// ── Block-Typ-Katalog (eigene Typen + Overrides eingebauter) ────────────────
// Der Katalog speichert Einträge inkl. `deleted`-Tombstone (versteckte Typen)
// als reguläre Datensätze — anders als die harten Löschungen oben. Ein Eintrag
// wird also nie physisch entfernt, sondern per LWW ge-upsertet.
export function internalSaveBlockType(def: BlockTypeDef): boolean {
  return saveIn(POT_BLOCK_TYPE, def, def.id);
}

export function internalSaveBirthday(bd: CalendarBirthday): boolean {
  return saveIn(POT_BIRTHDAY, bd, bd.id);
}

export function internalRemoveBirthday(birthdayId: string, deletedAtMs = Date.now()): boolean {
  return removeIn(POT_BIRTHDAY, birthdayId, deletedAtMs);
}

export function internalSaveLayer(layer: CalendarLayer): boolean {
  return saveIn(POT_LAYER, layer, layer.spaceId);
}

export function internalRemoveLayer(spaceId: string, deletedAtMs = Date.now()): boolean {
  return removeIn(POT_LAYER, spaceId, deletedAtMs);
}

/**
 * User-Action: Sichtbarkeit eines Raum-Layers togglen.
 * Stempelt updatedAt, persistiert, dispatcht UI-Event, broadcastet an verknüpfte Geräte (1079).
 * Aufrufer: CalendarSettingsTab (1174).
 */
export function toggleLayerVisibility(spaceId: string): void {
  calendarSyncCall<void>(true, "layerVisible", { spaceId });
}

/**
 * Every house has its layer (4477ahi): the core's rule, over the stored houses —
 * the person's choices stay, name and colour follow the house, a new house
 * starts hidden. Whether something was written; nothing goes to the own devices.
 */
export function keepHouseLayers(): boolean {
  return calendarSyncCall<boolean>(true, "layersKeep", {});
}

/**
 * User-Action: Farb-Override eines Raum-Layers setzen oder zurücksetzen (override === undefined).
 * Stempelt updatedAt, persistiert, dispatcht UI-Event, broadcastet an verknüpfte Geräte (1079).
 * Aufrufer: CalendarSettingsTab (1174).
 */
export function setLayerColorOverride(spaceId: string, override: string | undefined): void {
  calendarSyncCall<void>(true, "layerColor", { spaceId, override });
}

export function internalSaveLabel(label: CalendarLabel): boolean {
  return saveIn(POT_LABEL, label, label.id);
}

export function internalRemoveLabel(labelId: string, deletedAtMs = Date.now()): boolean {
  return removeIn(POT_LABEL, labelId, deletedAtMs);
}

export function internalSaveInvitation(inv: ReceivedInvitation): boolean {
  return saveIn(POT_INVITATION, inv, inv.eventId);
}

export function internalRemoveInvitation(eventId: string, deletedAtMs = Date.now()): boolean {
  return removeIn(POT_INVITATION, eventId, deletedAtMs);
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

/** 7048: many deleted appointments, their deletion notes in one write. */
export function broadcastEventRemoveMany(eventIds: readonly string[]): void {
  if (eventIds.length) syncRemoveMany(POT_EVENT, eventIds);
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
  calendarSyncCall<void>(false, "invStatus", { eventId, status, updatedAt });
}

export function broadcastInvitationRemove(eventId: string): void {
  syncRemove(POT_INVITATION, eventId);
}

/** 5373: many removed invitations, their deletion notes in one write. */
export function broadcastInvitationRemoveMany(eventIds: readonly string[]): void {
  if (eventIds.length) syncRemoveMany(POT_INVITATION, eventIds);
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
    applyUpsert: afterCards(internalSaveEvent),
    applyRemove: removeAfterCards((id) => internalRemoveEvent(id)),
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
    applyUpsert: afterCards(internalSaveTimeBlock),
    applyRemove: removeAfterCards((id) => internalRemoveTimeBlock(id)),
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
    applyUpsert: afterCards(internalSaveBlockType),
    applyRemove: () => false, // Upsert-only: Verstecken läuft als `deleted`-Flag
    readState: () => safeRead<BlockTypeDef>(BLOCK_TYPES_KEY),
  });

  registerSyncPot<CalendarBirthday>({
    pot: POT_BIRTHDAY,
    idOf: (b) => b.id,
    updatedAtOf: (b) => b.updatedAt ?? "",
    applyUpsert: afterCards(internalSaveBirthday),
    applyRemove: removeAfterCards((id) => internalRemoveBirthday(id)),
    readState: () => safeRead<CalendarBirthday>(BIRTHDAYS_KEY),
    // Reminders: the change event above reaches the one birthday plan
    // (`calendar-birthday-sources.ts` `initBirthdayReminderWatch`), which plans
    // every shown birthday with the rules of the settings.
  });

  registerSyncPot<CalendarLayer>({
    pot: POT_LAYER,
    idOf: (l) => l.spaceId,
    updatedAtOf: (l) => l.updatedAt ?? "",
    applyUpsert: afterCards(internalSaveLayer),
    applyRemove: removeAfterCards((id) => internalRemoveLayer(id)),
    readState: () => safeRead<CalendarLayer>(LAYERS_KEY),
  });

  registerSyncPot<CalendarLabel>({
    pot: POT_LABEL,
    idOf: (l) => l.id,
    updatedAtOf: (l) => l.updatedAt ?? "",
    applyUpsert: afterCards(internalSaveLabel),
    applyRemove: removeAfterCards((id) => internalRemoveLabel(id)),
    readState: () => safeRead<CalendarLabel>(LABELS_KEY),
  });

  registerSyncPot<ReceivedInvitation>({
    pot: POT_INVITATION,
    idOf: (i) => i.eventId,
    updatedAtOf: (i) => i.updatedAt ?? "",
    applyUpsert: afterCards(internalSaveInvitation),
    applyRemove: removeAfterCards((id) => internalRemoveInvitation(id)),
    // Before the cards module stands the store is read plain (a snapshot asked
    // that early threw `CoreNotReady` and broke the whole export).
    readState: () => (cardsReady() ? loadInvitations() : safeRead<ReceivedInvitation>(INVITATIONS_KEY)),
  });
}
