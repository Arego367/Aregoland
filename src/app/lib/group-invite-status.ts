/**
 * Was der EINLADENDE über seine Einladung erfährt (1950).
 *
 * Aras lud zwei Menschen in eine Gruppe ein und erfuhr danach gar nichts —
 * weder dass es geklappt hat noch dass es nicht geklappt hat. Der Rückgabewert
 * des Versands sagt es seit 1414s, aber die Oberfläche warf ihn weg
 * (`void announceNewGroup(...)`). Damit sagte die App Ja, wo sie es nicht wusste
 * (**P16**).
 *
 * VIER ZUSTÄNDE, UND MEHR GIBT ES NICHT ZU SAGEN:
 *
 *  - `arrived`     — die Einladung liegt bei jedem Mitglied auf dem Gerät.
 *  - `on-the-way`  — mindestens eine wartet noch in der Outbox. **Das ist kein
 *                    Fehler**, sondern der Normalfall, wenn jemand offline ist:
 *                    die Warteschlange ist das Netz, und der Weck-Ruf holt ihn.
 *  - `stopped`     — mindestens eine wartet noch, wird aber nicht mehr versucht.
 *  - `lost`        — mindestens ein Mitglied ist weder versorgt noch gemerkt.
 *                    Das kann nur an DIESEM Gerät liegen: der Speicher hat den
 *                    Eintrag nicht angenommen.
 *
 * **WARUM `stopped` DAZUKAM** (Support #130, 2038). Eine wartende Sendung wartet
 * nicht endlos: die Zeile `group-timeline` trägt eine Frist und einen Deckel
 * (`delivery-pipeline.ts`), und ist einer von beiden erreicht, überspringt der
 * Lauf den Eintrag von da an jedes Mal. Der Eintrag selbst bleibt liegen — das
 * ist Absicht und steht so in `circle-receipts.ts`. Bis 2038 fragte diese
 * Auskunft nur, OB etwas liegt, und sagte darum weiter „noch unterwegs, dein
 * Gerät schickt sie weiter, bis sie da ist" über eine Sendung, die niemand mehr
 * versuchte. Ein Ja, das nicht mehr stimmt, ist keins (**P16**) — und die
 * Zustell-Tür sagt dasselbe an ihrer eigenen Stelle: die Frage „ist das
 * Versuchen vorbei?" stellt sich vor jedem Versuch UND für die Anzeige beim
 * Absender, und beide bekommen dieselbe Antwort aus demselben Feld
 * (`tryingEnded`).
 *
 * **Die beiden Grenzen aus P9, und sie sind hart.** Der Absender erfährt nie,
 * was der andere mit der Einladung MACHT — angenommen, abgelehnt, für einen
 * Verwalter zurückgelegt. Und er erfährt nie, WARUM sie nicht ankam, wenn der
 * Grund beim anderen liegt. Darum steht hier kein Zustand je Mitglied und kein
 * Wort über die Gegenseite: „unterwegs" sagt nichts darüber, wer offline ist,
 * es sagt nur, dass meine Sendung noch nicht durch ist. Den einzigen Grund, den
 * es hier zu nennen gibt, trägt der Mensch selbst auf seinem eigenen Gerät
 * (**P14**) — und genau der steht in `lost`.
 *
 * ABGELESEN, NICHT NACHGEHALTEN. „Unterwegs" kommt aus der Warteschlange selbst
 * (`pendingGroupEventState`) und wechselt darum von allein, sobald ihr Eintrag
 * geräumt ist — ohne dass irgendwer den Zustand nachführen müsste. Seit 1758m
 * räumt ihn die Empfangs-Quittung des Mitglieds (bei einer App ohne
 * Lebenslauf-Quittung der Sende-Erfolg): „angekommen" heißt damit wirklich
 * abgelegt, nicht nur „die Leitung hat die Bytes genommen". Die Quittung sagt
 * auch dann nichts darüber, was der andere damit tut — ein für den Verwalter
 * zurückgelegtes oder hier abgelehntes Ereignis quittiert genauso (1844). Gespeichert wird
 * nur das eine, was die Warteschlange nicht weiß: ob der letzte Versuch
 * überhaupt JEDEN versorgt hat.
 */

import { pendingGroupEventState } from "@/app/lib/group-event-pending";
import { localKey, readLocal, writeLocal } from "@/app/lib/local-store";

export type GroupInviteStatus = "arrived" | "on-the-way" | "stopped" | "lost";

const RESULT_KEY = localKey("aregoland_group_invite_result", {
  stays: "transport",
  why: "Ergebnis des eigenen Einladungs-Versands je Gruppe — es gilt für die Leitung dieses Geräts und sagt über die Gruppe selbst nichts aus.",
});

/** Fällt mit dem Ergebnis. Die Karte im Kreis hört darauf UND auf
 *  `GROUP_EVENT_PENDING_EVENT` — der zweite ist der, der „unterwegs" zu
 *  „zugestellt" macht, ohne dass hier irgendwer etwas schreibt. */
export const GROUP_INVITE_STATUS_EVENT = "aregoland-group-invite-status-changed";

interface InviteResult {
  /** Jedes Mitglied versorgt — zugestellt ODER verlässlich vorgemerkt (`groupFanoutServed`). */
  supplied: boolean;
  /** Wann der Versuch lief (ms). */
  at: number;
}

function loadResults(): Record<string, InviteResult> {
  try {
    const raw = JSON.parse(readLocal(RESULT_KEY) ?? "{}");
    return raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, InviteResult>) : {};
  } catch {
    return {};
  }
}

/**
 * Das Ergebnis EINES Einladungs-Versands festhalten. Rufen soll das nur, wer
 * wirklich Empfänger hatte: eine Gruppe ohne andere Mitglieder hat keine
 * Einladung, über die zu berichten wäre.
 *
 * Scheitert das Ablegen am vollen Speicher, bleibt schlicht der vorige Stand
 * stehen — die Auskunft ist dann älter, nie erfunden. Die Absage selbst sieht
 * der Mensch über `StorageFailureNotice` (`storage-watch-keys.ts`).
 */
export function noteGroupInviteResult(groupId: string, supplied: boolean): void {
  if (!groupId) return;
  const results = loadResults();
  results[groupId] = { supplied, at: Date.now() };
  writeLocal(RESULT_KEY, JSON.stringify(results));
  try { window.dispatchEvent(new CustomEvent(GROUP_INVITE_STATUS_EVENT)); } catch { /* SSR / no DOM */ }
}

/** Die Gruppe ist weg (verlassen, aufgelöst) — ihr Ergebnis geht mit (**R6**). */
export function dropGroupInviteResult(groupId: string): void {
  const results = loadResults();
  if (!(groupId in results)) return;
  delete results[groupId];
  writeLocal(RESULT_KEY, JSON.stringify(results));
  try { window.dispatchEvent(new CustomEvent(GROUP_INVITE_STATUS_EVENT)); } catch { /* SSR / no DOM */ }
}

/**
 * Wie steht es um meine Einladung in diese Gruppe? `null` = von diesem Gerät
 * ging keine hinaus (ich bin selbst eingeladen worden, oder die Gruppe hat
 * außer mir niemanden).
 *
 * **`lost` schlägt `stopped` schlägt `on-the-way`.** Wurde beim letzten Versuch
 * auch nur EIN Mitglied weder zugestellt noch gemerkt, ist die Einladung nicht
 * vollständig draußen — dass für die anderen noch etwas wartet, macht sie nicht
 * besser. Und ist für auch nur eine Leitung das Versuchen vorbei, ist sie nicht
 * mehr unterwegs. Im Zweifel steht der unfreiere Zustand (**P16**). Ein
 * späterer, geglückter Versuch überschreibt das Ergebnis.
 */
export function groupInviteStatus(groupId: string): GroupInviteStatus | null {
  const noted = loadResults()[groupId];
  if (!noted) return null;
  if (!noted.supplied) return "lost";
  switch (pendingGroupEventState(groupId, "group_announce")) {
    case "stopped": return "stopped";
    case "trying": return "on-the-way";
    default: return "arrived";
  }
}
