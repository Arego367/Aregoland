/**
 * 343d — Entscheidungs-Log auf dem Verwalter-Gerät (FSK-Treppe, FSK 12).
 *
 * Ab FSK 12 entscheidet ein Kind eingehende Kontakt-Anfragen selbst. Der Verwalter
 * greift nicht ein, sieht aber jede Entscheidung: Das Kind-Gerät meldet sie über die
 * Bridge (parent-inbox.ts → notifyGuardiansOfChildDecision), der Server fächert sie an
 * alle Verwalter-Geräte auf, und das Verwalter-Gerät legt sie hier ab. FamilyTab
 * rendert die Liste; eine Push-Benachrichtigung weist live darauf hin.
 *
 * Rein informativ: keine Aktion durch den Verwalter, nur Sichtbarkeit. Der Verwalter
 * kann Einträge ausblenden. FIFO-Cap, damit der Speicher nicht unbegrenzt wächst.
 */

import type { ShareableName } from "@/app/lib/shareable-name";
import type { ChildRequestDecision } from "@/app/lib/parent-inbox";
import { writeLocal, localKey } from "@/app/lib/local-store";

const LOG_KEY = localKey("aregoland_child_decision_log", {
  travels: "sender",
  how: "Die Entscheidung des Kindes über eine Kontakt-Anfrage fächert der Server an jedes Verwalter-Gerät auf.",
});
const MAX_ENTRIES = 30;

export interface ChildDecisionNotice {
  /** Eindeutige ID des Hinweises. */
  id: string;
  /** Aregoland-ID des entscheidenden Kindes. */
  childId: string;
  /** Aregoland-ID der anfragenden Person. */
  fromDeviceId: string;
  /** Anzeigename der anfragenden Person (kann unverifiziert sein). */
  fromDisplayName: ShareableName;
  /** Was das Kind entschieden hat. */
  decision: ChildRequestDecision;
  /** Zeitpunkt der Entscheidung auf dem Verwalter-Gerät (Unix-ms). */
  decidedAt: number;
}

export function loadChildDecisionLog(): ChildDecisionNotice[] {
  try {
    const raw = localStorage.getItem(LOG_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveLog(list: ChildDecisionNotice[]): void {
  writeLocal(LOG_KEY, JSON.stringify(list));
  window.dispatchEvent(new CustomEvent("aregoland-child-decision-log-updated"));
}

/**
 * Legt einen Entscheidungs-Hinweis ab. Älteste Einträge fallen bei Überlauf weg
 * (FIFO-Cap).
 *
 * 2138: One line per (child, person, DECISION). Until then the person alone was
 * the key, and „blocked" wiped the „accepted" before it — the guardian never saw
 * that the child had taken that person in first (measured 1824n, case 18). A
 * decision is an event; the same decision again replaces its older line, so
 * deciding back and forth shows at most three lines per person.
 */
export function addChildDecisionNotice(
  notice: Omit<ChildDecisionNotice, "id" | "decidedAt"> & { id?: string; decidedAt?: number },
): ChildDecisionNotice {
  const list = loadChildDecisionLog().filter(
    (n) => !(n.childId === notice.childId && n.fromDeviceId === notice.fromDeviceId && n.decision === notice.decision),
  );
  const entry: ChildDecisionNotice = {
    id: notice.id ?? `dec_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
    decidedAt: notice.decidedAt ?? Date.now(),
    childId: notice.childId,
    fromDeviceId: notice.fromDeviceId,
    fromDisplayName: notice.fromDisplayName,
    decision: notice.decision,
  };
  list.push(entry);
  // Bei Überlauf die ältesten Einträge abschneiden.
  while (list.length > MAX_ENTRIES) list.shift();
  saveLog(list);
  return entry;
}

export function removeChildDecisionNotice(id: string): void {
  saveLog(loadChildDecisionLog().filter((n) => n.id !== id));
}

export function clearChildDecisionLog(): void {
  saveLog([]);
}
