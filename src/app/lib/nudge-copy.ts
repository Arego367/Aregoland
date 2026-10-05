/**
 * Tonfall-Helper für Task-Nudges.
 *
 * Liefert Title + Body für eine Push-Notification zu einer offenen Aufgabe,
 * deterministisch je `task.id` und `dayKey`. Stil: kurz, freundlich, fragend
 * — keine Compliance-Mahnung, keine Ausrufezeichen.
 */

import i18n from "@/i18n/i18n";
import type { Task } from "@/app/types";

export interface NudgeCopy {
  title: string;
  body: string;
}

const FRESH_THRESHOLD_DAYS = 3;
const OLD_THRESHOLD_DAYS = 14;
const TITLE_VARIANTS = 3;
const BODY_VARIANTS_PER_BUCKET = 2;

export type NudgeAgeBucket = "fresh" | "medium" | "old";

/** Was der Nudge von der Aufgabe braucht — der Plan speichert nur das (2944d #17). */
export type NudgeTask = Pick<Task, "id" | "title" | "createdAt">;

function ageInDays(task: NudgeTask, now: Date): number {
  const created = new Date(task.createdAt);
  const ms = now.getTime() - created.getTime();
  return Math.max(0, Math.floor(ms / (24 * 60 * 60 * 1000)));
}

export function nudgeAgeBucket(task: NudgeTask, now: Date = new Date()): NudgeAgeBucket {
  const days = ageInDays(task, now);
  if (days < FRESH_THRESHOLD_DAYS) return "fresh";
  if (days < OLD_THRESHOLD_DAYS) return "medium";
  return "old";
}

function hashCode(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) {
    h = ((h << 5) - h + s.charCodeAt(i)) | 0;
  }
  return Math.abs(h);
}

function bucketSuffix(bucket: NudgeAgeBucket): string {
  return bucket === "fresh" ? "Fresh" : bucket === "medium" ? "Medium" : "Old";
}

/**
 * Wählt deterministisch eine Nudge-Variante für einen Task an einem Tag.
 * Title ist stabil pro Task (wechselt nicht jeden Tag), Body wechselt täglich
 * im 2er-Pool je Alters-Bucket.
 */
export function getTaskNudgeCopy(task: NudgeTask, dayKey: string, now: Date = new Date()): NudgeCopy {
  const bucket = nudgeAgeBucket(task, now);
  const titleIdx = (hashCode(task.id) % TITLE_VARIANTS) + 1;
  const bodyIdx = (hashCode(`${task.id}|${dayKey}`) % BODY_VARIANTS_PER_BUCKET) + 1;
  const titleKey = `tasks.nudge.title${titleIdx}`;
  const bodyKey = `tasks.nudge.body${bucketSuffix(bucket)}${bodyIdx}`;
  return {
    // Ohne HTML-Escaping: der Text geht in eine Meldung, nicht ins DOM.
    title: i18n.t(titleKey),
    body: i18n.t(bodyKey, { title: task.title, interpolation: { escapeValue: false } }),
  };
}
