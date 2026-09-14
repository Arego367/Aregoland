/**
 * Akku-Ausnahme — einmal fragen, danach nie wieder (Deckblatt 956).
 *
 * WARUM: Eine Nachricht liegt IMMER beim Absender und fließt nur P2P (der Server
 * speichert nichts). Legt Android die App schlafen, geht sie nicht raus — das ist
 * die Wurzel von „Meldung da, Nachricht nicht". Wer die App vom Akku-Sparen
 * ausnimmt, wird seltener und weniger hart eingefroren; bei Samsung fällt das
 * besonders ins Gewicht.
 *
 * Bis 956 hat die App den Nutzer NIE danach gefragt. Das war schlicht eine
 * ungenutzte Möglichkeit — und die einzige, die ihm nichts Dauerhaftes kostet:
 * ein Dialog, ein Tipp, fertig. Kein Hinweis in der Leiste, kein Dauer-Dienst,
 * keine neue Abhängigkeit (der Dialog gehört dem Betriebssystem).
 *
 * EINMAL heißt EINMAL. Android zeigt den Dialog nach einer Ablehnung nicht
 * beliebig oft; wer ihn wiederholt, erzieht den Nutzer zum Wegtippen. Darum
 * merkt sich diese Datei den Versuch dauerhaft und fragt nie von selbst nach.
 * Nachholen geht jederzeit von Hand über die Benachrichtigungs-Einstellungen —
 * dort steht der Hinweis, solange die Ausnahme fehlt.
 */

import { nativeBatteryUnrestricted, nativeRequestBatteryUnrestricted } from '@/app/lib/native/bridge';
import { writeLocal, localKey } from "@/app/lib/local-store";

/** Merker: Haben wir schon einmal von selbst gefragt? */
const ASKED_KEY = localKey("aregoland_battery_exemption_asked", {
  stays: "marker",
  why: "Einmal-Merker: die Akku-Ausnahme wurde auf diesem Gerät schon erfragt.",
});

/**
 * Nach dem Start kurz warten, bevor gefragt wird. Der Dialog soll nicht in den
 * ersten Bildschirm platzen, während der Nutzer noch schaut, wo er ist — und die
 * Hülle soll ihre Brücke fertig aufgebaut haben.
 */
const ASK_DELAY_MS = 12_000;

function alreadyAsked(): boolean {
  try {
    return localStorage.getItem(ASKED_KEY) === '1';
  } catch {
    // Kein Speicher = wir könnten uns nichts merken. Dann lieber gar nicht
    // fragen, als bei jedem Start erneut.
    return true;
  }
}

function markAsked(): void {
  writeLocal(ASKED_KEY, '1');
}

/**
 * Einmalig — und nur einmalig — den System-Dialog „vom Akku-Sparen ausnehmen?"
 * zeigen. Tut nichts, wenn:
 *  • wir schon einmal gefragt haben,
 *  • die App bereits ausgenommen ist,
 *  • oder wir gar nicht auf der nativen Hülle laufen (Browser/PC kennen kein
 *    Akku-Sparen — `nativeBatteryUnrestricted` gibt dort `null`).
 *
 * Der Merker wird VOR dem Öffnen gesetzt: Ob der Nutzer zusagt oder ablehnt,
 * erfahren wir nicht zuverlässig (er kann den Dialog auch einfach wegwischen) —
 * und ein zweiter ungefragter Anlauf wäre in jedem Fall falsch.
 */
export async function askBatteryExemptionOnce(): Promise<void> {
  if (alreadyAsked()) return;
  const unrestricted = await nativeBatteryUnrestricted();
  if (unrestricted === null) return;  // nicht die native Hülle
  if (unrestricted) return;           // schon ausgenommen — nichts zu fragen
  markAsked();
  nativeRequestBatteryUnrestricted();
}

/**
 * Den einmaligen Anlauf nach dem Start anstoßen. Gibt eine Aufräum-Funktion
 * zurück (der Zeitgeber wird beim Verlassen abgeräumt), damit ein Wechsel der
 * Identität keinen Dialog hinterherwirft.
 */
export function scheduleBatteryExemptionAsk(): () => void {
  const timer = setTimeout(() => { void askBatteryExemptionOnce(); }, ASK_DELAY_MS);
  return () => clearTimeout(timer);
}

/** Nur für Tests: den Merker zurücksetzen. */
export function resetBatteryExemptionForTests(): void {
  try { localStorage.removeItem(ASKED_KEY); } catch { /* egal */ }
}
