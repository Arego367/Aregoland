/**
 * 154l — Kalender-Abo-Log auf dem Verwalter-Gerät (FSK-Treppe, FSK 12).
 *
 * Ab FSK 12 abonniert ein Kind Raum-Kalender selbst. Der Verwalter greift nicht
 * ein, sieht aber jedes Abonnieren/Beenden: Das Kind-Gerät meldet es über die
 * Bridge (parent-inbox.ts → notifyGuardiansOfChildCalendarSubscription), der
 * Server fächert es an alle Verwalter-Geräte auf, und das Verwalter-Gerät legt es
 * hier ab. FamilyTab rendert die Liste; ein Toast weist live darauf hin.
 *
 * Rein informativ: keine Aktion durch den Verwalter, nur Sichtbarkeit. Der
 * Verwalter kann Einträge ausblenden. FIFO-Cap, damit der Speicher nicht
 * unbegrenzt wächst. Bei FSK 16+ kommt hier nie etwas an (das Kind-Gerät meldet
 * dann nicht — Aras-Regel aus 154k).
 */

import type { ChildCalendarSubscriptionAction } from "@/app/lib/parent-inbox";
import { writeLocal, localKey } from "@/app/lib/local-store";

const LOG_KEY = localKey("aregoland_child_calendar_log", {
  travels: "sender",
  how: "Das Kind-Gerät meldet Abo-Änderungen; der Server fächert sie an jedes Verwalter-Gerät auf.",
});
/**
 * 2944c #18: each child has its OWN FIFO of {@link MAX_PER_CHILD} lines (as in
 * `child-decision-log.ts`, 2943 D14) — one child's flood no longer pushes
 * another child's notices out. {@link MAX_ENTRIES} is only the safety net over
 * all children.
 */
const MAX_PER_CHILD = 30;
const MAX_ENTRIES = 150;

export interface ChildCalendarNotice {
  /** Eindeutige ID des Hinweises. */
  id: string;
  /** Aregoland-ID des Kindes, das abonniert/beendet hat. */
  childId: string;
  /** Raum-ID des abonnierten Kalenders. */
  spaceId: string;
  /** Anzeigename des Raums (kann leer sein → Fallback in der Anzeige). */
  spaceName: string;
  /** Ob das Kind abonniert oder das Abo beendet hat. */
  action: ChildCalendarSubscriptionAction;
  /** Zeitpunkt auf dem Verwalter-Gerät (Unix-ms). */
  noticedAt: number;
}

export function loadChildCalendarLog(): ChildCalendarNotice[] {
  try {
    const raw = localStorage.getItem(LOG_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveLog(list: ChildCalendarNotice[]): void {
  writeLocal(LOG_KEY, JSON.stringify(list));
  window.dispatchEvent(new CustomEvent("aregoland-child-calendar-log-updated"));
}

/**
 * Legt einen Kalender-Abo-Hinweis ab. Pro (Kind, Raum) gewinnt der jüngste
 * Hinweis — abonnieren und später beenden desselben Raums ersetzt den Vor-
 * Eintrag (es bleibt der aktuelle Stand sichtbar). Älteste Einträge fallen bei
 * Überlauf weg (FIFO-Cap).
 */
export function addChildCalendarNotice(
  notice: Omit<ChildCalendarNotice, "id" | "noticedAt"> & { id?: string; noticedAt?: number },
): ChildCalendarNotice {
  const list = loadChildCalendarLog().filter(
    (n) => !(n.childId === notice.childId && n.spaceId === notice.spaceId),
  );
  const entry: ChildCalendarNotice = {
    id: notice.id ?? `cal_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
    noticedAt: notice.noticedAt ?? Date.now(),
    childId: notice.childId,
    spaceId: String(notice.spaceId ?? "").slice(0, 64), // 2944c #18: bounded lines
    spaceName: String(notice.spaceName ?? "").slice(0, 200),
    action: notice.action,
  };
  list.push(entry);
  // 2944c #18: overflow cuts the oldest line of THIS child first, then (only
  // as a safety net) the oldest overall.
  let own = list.filter((n) => n.childId === entry.childId).length;
  while (own > MAX_PER_CHILD) {
    list.splice(list.findIndex((n) => n.childId === entry.childId), 1);
    own--;
  }
  while (list.length > MAX_ENTRIES) list.shift();
  saveLog(list);
  return entry;
}

export function removeChildCalendarNotice(id: string): void {
  saveLog(loadChildCalendarLog().filter((n) => n.id !== id));
}

