/**
 * Push-Trigger-System (1155e) — Notification-Sektion + Default-on per Trigger.
 *
 * Zentraler Fire-Pfad für alle Trigger rund um geteilte Aufgaben/Listen.
 * Respektiert den Torwächter `decideNotif` (Master, Kategorie, Ruhe — 2941f),
 * die Vorschau-Stufe aus `notif-content.ts`, den Per-Trigger-Toggle aus
 * `aregoland_push_triggers` und den FSK-4.9-Hardlock auf Kinder-Konten —
 * dort feuern nur die `CHILD_ALLOWED_TRIGGERS`.
 *
 * Default für jeden Trigger: an. Settings-UI lebt in
 * `src/app/components/settings/NotificationsTab.tsx`.
 */

import { isChildAccount } from "@/app/lib/child-lock";
import { decideNotif, type NotifCategory } from "@/app/lib/notif-gate";
import { effectiveChatPreviewLevel, type ChatPreviewLevel } from "@/app/lib/notif-content";
import { appIsVisible, postAppNotification } from "@/app/lib/app-notification";
import { encodeNotificationTarget, type NotificationTarget } from "@/app/lib/notification-target";
import { nativeEnrichWakeup } from "@/app/lib/native/bridge";
import { writeLocal, localKey } from "@/app/lib/local-store";
import i18n from "@/i18n/i18n";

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

export interface PushTriggerOptions {
  /** Der Inhalt: Titel der Aufgabe/Liste. Steht nur bei Vorschau-Stufe „full". */
  title: string;
  /** Wer was getan hat („X hat erledigt"). Steht ab Vorschau-Stufe „sender". */
  body: string;
  tag?: string;
  /**
   * Wohin der Tap führt. Ohne Angabe fällt es auf den Alltag zurück — alle
   * heutigen Trigger sind Aufgaben-/Listen-Ereignisse und leben dort. Nie
   * `null`: auf der Startseite zu landen ist bei einer Meldung nie richtig.
   */
  target?: NotificationTarget;
  /**
   * 2941f: Wer es ausgelöst hat (belegte Geräte-ID des Absenders), für die
   * Ruhe-Auflösung je Absender (Stumm pro Chat, Block-DND). Fehlt bei den
   * eigenen Triggern (Schwelle, Hauptaufgabe) — dann gelten nur die
   * absenderlosen Ruhezeiten.
   */
  senderDeviceId?: string | null;
}

/** 2941f: Welche Kategorie des Torwächters (`decideNotif`) ein Trigger ist. */
const TRIGGER_CATEGORY: Record<PushTriggerKey, NotifCategory> = {
  task_member_done: "task",
  task_member_snoozed: "task",
  list_item_member_done: "list",
  task_threshold_reached: "task",
  task_parent_auto_done: "task",
  task_member_reported: "task",
  task_approval_decided: "task",
};

/**
 * Was die Meldung zeigt — nach der Vorschau-Stufe (`notif-content.ts`), wie
 * die Chat-Meldung. 2941f: bis dahin standen Aufgaben-Titel und Mitglieds-Name
 * IMMER in der Meldung des Betriebssystems, auch auf dem gesperrten Schirm und
 * auch bei der Vorgabe „zuverlässig anonym" (459f).
 *  - `none`   → nur, DASS sich etwas getan hat (Aufgabe/Liste).
 *  - `sender` → wer was getan hat, ohne den Titel.
 *  - `full`   → Titel und wer.
 */
export function pushTriggerShownText(
  key: PushTriggerKey,
  opts: Pick<PushTriggerOptions, "title" | "body">,
  t: (k: string) => string,
): { title: string; body: string } {
  const level = effectiveChatPreviewLevel();
  if (level === "full") return { title: opts.title, body: opts.body };
  const isList = TRIGGER_CATEGORY[key] === "list";
  const genericTitle = t(isList ? "settings.notifContentGenericListTitle" : "settings.notifContentGenericTaskTitle");
  if (level === "sender") return { title: genericTitle, body: opts.body };
  return {
    title: genericTitle,
    body: t(isList ? "settings.notifContentGenericListBody" : "settings.notifContentGenericTaskBody"),
  };
}

/**
 * Feuert eine Browser-Benachrichtigung für einen Trigger. No-Op wenn:
 *  - Browser-Notification-Permission nicht `granted`,
 *  - Trigger-Toggle aus (`aregoland_push_triggers[key] === false`),
 *  - Kinder-Konto ohne Listung in `CHILD_ALLOWED_TRIGGERS`,
 *  - 2941f: der Torwächter `decideNotif` nein sagt — Master `push`, der
 *    Kategorie-Schalter („Aufgaben"/„Listen"), Stumm pro Absender, eigene und
 *    Verwalter-Ruhezeit, Block-DND. Bis dahin las dieser Pfad nur den Master
 *    und lief an allen anderen vorbei (Befund 873 G1 in neuer Form).
 *
 * Schluckt Notification-Konstruktor-Fehler, damit der Aufrufer-Pfad nicht
 * blockiert wird.
 */
export function firePushTrigger(key: PushTriggerKey, opts: PushTriggerOptions): void {
  if (typeof window === "undefined") return;

  const settings = loadPushTriggerSettings();
  if (!settings[key]) return;

  if (isChildAccount() && !CHILD_ALLOWED_TRIGGERS.includes(key)) return;

  const decision = decideNotif(TRIGGER_CATEGORY[key], { senderDeviceId: opts.senderDeviceId ?? null });
  if (!decision.show) return;

  const shown = pushTriggerShownText(key, opts, (k) => i18n.t(k));
  // 4393: the Android shell has no web `Notification` — its system notice is
  // the wake notice, named here (what and who, by the preview level). The kind
  // is the one the sender woke with: a list entry's state wakes as `list`,
  // everything else of a task as `task` (DELIVERY_RULES `wake`).
  if (!appIsVisible()) {
    nativeEnrichWakeup(TRIGGER_CATEGORY[key] === "list" ? "list" : "task", shown.title, shown.body,
      encodeNotificationTarget(opts.target ?? { screen: "calendar" }));
  }
  if (!("Notification" in window) || Notification.permission !== "granted") return;
  postAppNotification(
    shown.title,
    {
      body: shown.body,
      icon: "/favicon.ico",
      tag: opts.tag ?? `aregoland-${key}`,
      silent: !decision.sound,
    },
    opts.target ?? { screen: "calendar" },
  );
}

// ── 4393: the Alltag wake notice's words (`day-wake-notice.ts` posts them) ──

/** The shell's wake kinds this file names. */
export type DayWakeKind = "calendar" | "task" | "list";

/** What came — the words of the in-app toast, which the shell's coarse line also says. */
export type DayWakeWhat = "calendar" | "task" | "listItem" | "list";

const WHAT_KEY: Record<DayWakeWhat, string> = {
  calendar: "settings.notifToastNewCalendar",
  task: "settings.notifToastNewTask",
  listItem: "settings.notifToastNewListItem",
  list: "settings.notifToastNewList",
};

export interface DayWakeNotice {
  title: string;
  body?: string;
}

/** The words, by the preview level. Pure — the smoke drives it. */
export function dayWakeNoticeText(
  what: DayWakeWhat,
  opts: { senderName: string | null; objectTitle: string | null; level: ChatPreviewLevel; named: boolean },
  t: (key: string, vars?: Record<string, string>) => string,
): DayWakeNotice {
  const kindWords = t(WHAT_KEY[what]);
  if (opts.level === "none" || !opts.named || !opts.senderName) return { title: kindWords };
  const title = opts.objectTitle?.trim();
  if (opts.level === "full" && title) {
    return { title: opts.senderName, body: t("settings.notifWakeWithTitle", { what: kindWords, title }) };
  }
  return { title: opts.senderName, body: kindWords };
}
