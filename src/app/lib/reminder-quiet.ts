/**
 * Ruhezeit-Ende für Erinnerungen (2944d #8/#10, Entscheidung Aras).
 *
 * Eine Erinnerung, die in eine Ruhezeit fällt, wird NICHT verworfen, sondern
 * ans ENDE der Ruhezeit verschoben. Diese Datei rechnet nur das Ende — rein,
 * ohne Speicher, ohne `window`: der Service Worker zieht sie ebenso herein wie
 * der lokale Läufer und der Abgleich (Android-Hülle, dort rechnet
 * `QuietHoursStore.quietEndAt` dasselbe in Kotlin).
 *
 * Fenster wie in `quiet-hours.ts`: Start/Ende „HH:mm", Wochentage 0 = Mo …
 * 6 = So; ein Fenster über Mitternacht gehört zu seinem START-Tag. Grenzen
 * mehrere Fenster aneinander oder überlappen sie (Schule bis 13:00, Mittagsruhe
 * ab 13:00), zählt das Ende der ganzen Kette — sonst käme die Erinnerung in der
 * Minute dazwischen.
 */

export interface QuietWindowLite {
  start: string;
  end: string;
  days: number[];
}

function toMinutes(t: string): number {
  const [h, m] = (t ?? "").split(":").map((n) => parseInt(n, 10));
  return (Number.isFinite(h) ? h : 0) * 60 + (Number.isFinite(m) ? m : 0);
}

/** Wochentag in unserer Konvention (0 = Mo … 6 = So). */
function weekday(d: Date): number {
  const js = d.getDay();
  return js === 0 ? 6 : js - 1;
}

/** Ende (ms) des Laufs von `w`, der `at` umfasst — oder `null`, wenn `w` dann nicht läuft. */
function windowEndAt(w: QuietWindowLite, at: Date): number | null {
  if (!Array.isArray(w?.days) || w.days.length === 0) return null;
  const start = toMinutes(w.start);
  const end = toMinutes(w.end);
  if (start === end) return null;
  const mins = at.getHours() * 60 + at.getMinutes();
  const today = weekday(at);
  const yesterday = (today + 6) % 7;
  const endOn = (dayOffset: number): number => {
    const d = new Date(at);
    d.setDate(d.getDate() + dayOffset);
    d.setHours(0, end, 0, 0);
    return d.getTime();
  };
  if (start < end) {
    return w.days.includes(today) && mins >= start && mins < end ? endOn(0) : null;
  }
  if (w.days.includes(today) && mins >= start) return endOn(1);
  if (w.days.includes(yesterday) && mins < end) return endOn(0);
  return null;
}

/**
 * Liegt `at` in einer Ruhezeit, das Ende der (ganzen, verketteten) Ruhezeit in
 * ms; sonst `null`. Nach höchstens 16 Gliedern ist Schluss — eine lückenlose
 * Dauer-Ruhe soll keine Schleife werden; die Erinnerung kommt dann am Ende des
 * 16. Glieds.
 */
export function quietEndAt(windows: readonly QuietWindowLite[], at: number): number | null {
  if (!Array.isArray(windows) || windows.length === 0) return null;
  let t = at;
  let found = false;
  for (let i = 0; i < 16; i++) {
    const d = new Date(t);
    let next: number | null = null;
    for (const w of windows) {
      const e = windowEndAt(w, d);
      if (e !== null && e > t && (next === null || e > next)) next = e;
    }
    if (next === null) break;
    found = true;
    t = next;
  }
  return found ? t : null;
}

/**
 * What the service worker does with due reminders inside quiet hours (2944d
 * #10). Deferring only works when someone then tells the server the new time:
 * the open app does (`reminders-deferred` → sync). With no window open the
 * server does not wake again — its entry was used up by the wakeup — and the
 * deferred reminder never came. Then it is shown now, only silently.
 */
export type QuietReminderAction = "show" | "defer" | "show-silent";

export function quietReminderAction(quietEnd: number | null, appCanResync: boolean): QuietReminderAction {
  if (quietEnd === null) return "show";
  return appCanResync ? "defer" : "show-silent";
}
