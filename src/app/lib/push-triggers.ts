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
 *
 * Since 4460c the rules — the table, the switches over the defaults, the
 * order of the fire path, what a notification and the Alltag wake notice say
 * by the preview level — are in the core (`core/src/cards/app/push_triggers.rs`):
 * the table is card 0's (`notif-core.ts`, start module — a child's safe
 * defaults name the keys at any time), the rest card 5's part `triggers`
 * (cards module; the task and list receivers and Settings wait for it). This
 * file keeps the store key and its read and write, the asking of the child
 * lock, the gate, the preview level, the app's visibility and the
 * Notification permission, the words and the posting.
 */

import { isChildAccount } from "@/app/lib/child-lock";
import { decideNotif, type NotifCategory } from "@/app/lib/notif-gate";
import { effectiveChatPreviewLevel, type ChatPreviewLevel } from "@/app/lib/notif-content";
import { appIsVisible, postAppNotification } from "@/app/lib/app-notification";
import { encodeNotificationTarget, type NotificationTarget } from "@/app/lib/notification-target";
import { nativeEnrichWakeup } from "@/app/lib/native/bridge";
import { writeLocal, localKey } from "@/app/lib/local-store";
import i18n from "@/i18n/i18n";
import { notifAsk } from "@/app/lib/notif-core";
import { filledOnTouch } from "@/app/lib/core/lazy-table";
import { askDay } from "@/app/lib/day-core";

type TriggerTable = { keys: PushTriggerKey[]; childAllowed: PushTriggerKey[]; defaults: string };
let table: TriggerTable | null = null;
/** The core's table, asked once on first use (nothing may ask the core while modules load). */
const triggerTable = (): TriggerTable => (table ??= notifAsk<TriggerTable>({ q: "triggerTable" }));

export type PushTriggerKey =
  | "task_member_done"
  | "task_member_snoozed"
  | "list_item_member_done"
  | "task_threshold_reached"
  | "task_parent_auto_done"
  | "task_member_reported"
  | "task_approval_decided";

export const PUSH_TRIGGER_KEYS: PushTriggerKey[] = filledOnTouch<PushTriggerKey[]>([], (t) => { t.push(...triggerTable().keys); });

/** Trigger, die auf Kinder-Konten (FSK 6/12) trotzdem feuern dürfen — alles
 *  was den User selbst betrifft (eigene Trigger-Aufgaben, eigene Sub-Cascade).
 *  Kollaborative Member-Trigger werden auf Kind-Konten unterdrückt, weil der
 *  FSK-Hardlock dort die Mitglieder-Pools ohnehin eng kuratiert hält (4.9).
 *  `task_approval_decided` gehört zur Selbst-Kategorie: das Kind ist der
 *  typische Melder einer Freigabe-Aufgabe (5.60) und muss die Bestätigung/
 *  Ablehnung seiner eigenen Meldung mitbekommen. */
export const CHILD_ALLOWED_TRIGGERS: PushTriggerKey[] = filledOnTouch<PushTriggerKey[]>([], (t) => { t.push(...triggerTable().childAllowed); });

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

export const PUSH_TRIGGER_DEFAULTS: PushTriggerSettings = filledOnTouch<PushTriggerSettings>({} as PushTriggerSettings, (t) => { Object.assign(t, JSON.parse(triggerTable().defaults)); });

export function loadPushTriggerSettings(): PushTriggerSettings {
  if (typeof localStorage === "undefined") return { ...PUSH_TRIGGER_DEFAULTS };
  const raw = localStorage.getItem(PUSH_TRIGGER_KEY);
  return JSON.parse(askDay<string>("triggers", "settings", { raw: raw ?? undefined })) as PushTriggerSettings;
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
  const choice = askDay<{ title: string; body: string | null } | null>("triggers", "shown", { key, level: effectiveChatPreviewLevel() });
  if (choice === null) return { title: opts.title, body: opts.body };
  const title = t(choice.title);
  return { title, body: choice.body === null ? opts.body : t(choice.body) };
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
  type Round = { stop: true } | { ask: "child" } | { ask: "gate"; category: NotifCategory; sender: string | null } | { go: { wake: "task" | "list"; tag: string; silent: boolean; target: NotificationTarget; icon: string } };
  const facts: { child?: boolean; decision?: ReturnType<typeof decideNotif> } = {};
  const { title, body, tag, target, senderDeviceId } = opts;
  for (let round = 0; round < 4; round++) {
    const r = askDay<Round>("triggers", "fire", { key, settings, opts: { title, body, tag, target, senderDeviceId }, facts });
    if ("stop" in r) return;
    if ("ask" in r) {
      if (r.ask === "child") facts.child = isChildAccount();
      else facts.decision = decideNotif(r.category, { senderDeviceId: r.sender });
      continue;
    }
    const go = r.go;
    const shown = pushTriggerShownText(key, opts, (k) => i18n.t(k));
    // 4393: the Android shell has no web `Notification` — its system notice is
    // the wake notice, named here (what and who, by the preview level). The
    // kind is the one the sender woke with (DELIVERY_RULES `wake`).
    if (!appIsVisible()) nativeEnrichWakeup(go.wake, shown.title, shown.body, encodeNotificationTarget(go.target));
    if (!("Notification" in window) || Notification.permission !== "granted") return;
    postAppNotification(shown.title, { body: shown.body, icon: go.icon, tag: go.tag, silent: go.silent }, go.target);
    return;
  }
  throw new Error("push trigger: asked again what it was told");
}

// ── 4393: the Alltag wake notice's words (`day-wake-notice.ts` posts them) ──

/** The shell's wake kinds this file names. */
export type DayWakeKind = "calendar" | "task" | "list";

/** What came — the words of the in-app toast, which the shell's coarse line also says. */
export type DayWakeWhat = "calendar" | "task" | "listItem" | "list";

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
  const { senderName, objectTitle, level, named } = opts;
  const form = askDay<{ what: string; form: "kind" | "withTitle" | "sender"; title?: string; withTitle?: string }>("triggers", "wake", { what, opts: { senderName, objectTitle, level, named } });
  const kindWords = t(form.what);
  if (form.form === "kind") return { title: kindWords };
  if (form.form === "withTitle") return { title: senderName as string, body: t(form.withTitle as string, { what: kindWords, title: form.title as string }) };
  return { title: senderName as string, body: kindWords };
}
