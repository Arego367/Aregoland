/**
 * Push-Trigger-System (1155e) — Notification-Sektion + Default-on per Trigger.
 *
 * Zentraler Fire-Pfad für alle Trigger rund um geteilte Aufgaben/Listen.
 * Respektiert den Master-Push-Toggle aus den Notification-Settings
 * (`aregoland_notifications.push`), den Per-Trigger-Toggle aus
 * `aregoland_push_triggers` und den FSK-4.9-Hardlock auf Kinder-Konten —
 * dort feuern nur die `CHILD_ALLOWED_TRIGGERS`.
 *
 * Default für jeden Trigger: an. Settings-UI lebt in
 * `src/app/components/settings/NotificationsTab.tsx`.
 */

import { isChildAccount } from "@/app/lib/child-lock";
import { defaultPushEnabled } from "@/app/lib/notif-settings";
import { postAppNotification } from "@/app/lib/app-notification";
import type { NotificationTarget } from "@/app/lib/notification-target";
import { writeLocal, localKey } from "@/app/lib/local-store";

export type PushTriggerKey =
  | "task_member_done"
  | "task_member_snoozed"
  | "list_item_member_done"
  | "task_threshold_reached"
  | "task_parent_auto_done"
  | "task_member_reported"
  | "task_approval_decided";

export const PUSH_TRIGGER_KEYS: PushTriggerKey[] = [
  "task_member_done",
  "task_member_snoozed",
  "list_item_member_done",
  "task_threshold_reached",
  "task_parent_auto_done",
  "task_member_reported",
  "task_approval_decided",
];

/** Trigger, die auf Kinder-Konten (FSK 6/12) trotzdem feuern dürfen — alles
 *  was den User selbst betrifft (eigene Trigger-Aufgaben, eigene Sub-Cascade).
 *  Kollaborative Member-Trigger werden auf Kind-Konten unterdrückt, weil der
 *  FSK-Hardlock dort die Mitglieder-Pools ohnehin eng kuratiert hält (4.9).
 *  `task_approval_decided` gehört zur Selbst-Kategorie: das Kind ist der
 *  typische Melder einer Freigabe-Aufgabe (5.60) und muss die Bestätigung/
 *  Ablehnung seiner eigenen Meldung mitbekommen. */
export const CHILD_ALLOWED_TRIGGERS: PushTriggerKey[] = [
  "task_threshold_reached",
  "task_parent_auto_done",
  "task_approval_decided",
];

export interface PushTriggerSettings {
  task_member_done: boolean;
  task_member_snoozed: boolean;
  list_item_member_done: boolean;
  task_threshold_reached: boolean;
  task_parent_auto_done: boolean;
  task_member_reported: boolean;
  task_approval_decided: boolean;
}

export const PUSH_TRIGGER_KEY = localKey("aregoland_push_triggers", {
  stays: "unserved",
  why: "Push-Schalter je Auslöser gehören dem Menschen, liegen aber nur auf dem Gerät, auf dem sie gesetzt sind.",
});
const NOTIF_KEY = "aregoland_notifications";

export const PUSH_TRIGGER_DEFAULTS: PushTriggerSettings = {
  task_member_done: true,
  task_member_snoozed: true,
  list_item_member_done: true,
  task_threshold_reached: true,
  task_parent_auto_done: true,
  task_member_reported: true,
  task_approval_decided: true,
};

export function loadPushTriggerSettings(): PushTriggerSettings {
  if (typeof localStorage === "undefined") return { ...PUSH_TRIGGER_DEFAULTS };
  try {
    return { ...PUSH_TRIGGER_DEFAULTS, ...JSON.parse(localStorage.getItem(PUSH_TRIGGER_KEY) ?? "{}") };
  } catch {
    return { ...PUSH_TRIGGER_DEFAULTS };
  }
}

export function savePushTriggerSettings(settings: PushTriggerSettings): void {
  if (typeof localStorage === "undefined") return;
  writeLocal(PUSH_TRIGGER_KEY, JSON.stringify(settings));
}

export function setPushTrigger(key: PushTriggerKey, enabled: boolean): void {
  const settings = loadPushTriggerSettings();
  settings[key] = enabled;
  savePushTriggerSettings(settings);
}

interface MasterPushSettings {
  push: boolean;
  sounds: boolean;
}

function readMasterPush(): MasterPushSettings {
  if (typeof localStorage === "undefined") return { push: defaultPushEnabled(), sounds: true };
  try {
    const s = JSON.parse(localStorage.getItem(NOTIF_KEY) ?? "{}") as Partial<MasterPushSettings>;
    return { push: s.push ?? defaultPushEnabled(), sounds: s.sounds ?? true };
  } catch {
    return { push: defaultPushEnabled(), sounds: true };
  }
}

export interface PushTriggerOptions {
  title: string;
  body: string;
  tag?: string;
  /**
   * Wohin der Tap führt. Ohne Angabe fällt es auf den Alltag zurück — alle
   * heutigen Trigger sind Aufgaben-/Listen-Ereignisse und leben dort. Nie
   * `null`: auf der Startseite zu landen ist bei einer Meldung nie richtig.
   */
  target?: NotificationTarget;
}

/**
 * Feuert eine Browser-Benachrichtigung für einen Trigger. No-Op wenn:
 *  - Master-Push aus (`aregoland_notifications.push === false`),
 *  - Trigger-Toggle aus (`aregoland_push_triggers[key] === false`),
 *  - Browser-Notification-Permission nicht `granted`,
 *  - Kinder-Konto ohne Listung in `CHILD_ALLOWED_TRIGGERS`.
 *
 * Schluckt Notification-Konstruktor-Fehler, damit der Aufrufer-Pfad nicht
 * blockiert wird.
 */
export function firePushTrigger(key: PushTriggerKey, opts: PushTriggerOptions): void {
  if (typeof window === "undefined") return;
  if (!("Notification" in window) || Notification.permission !== "granted") return;

  const master = readMasterPush();
  if (!master.push) return;

  const settings = loadPushTriggerSettings();
  if (!settings[key]) return;

  if (isChildAccount() && !CHILD_ALLOWED_TRIGGERS.includes(key)) return;

  postAppNotification(
    opts.title,
    {
      body: opts.body,
      icon: "/favicon.ico",
      tag: opts.tag ?? `aregoland-${key}`,
      silent: !master.sounds,
    },
    opts.target ?? { screen: "calendar" },
  );
}
