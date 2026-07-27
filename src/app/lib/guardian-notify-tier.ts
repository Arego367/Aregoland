/**
 * FSK-Treppe für Kind→Verwalter-Meldungen (873s, Aras-Entscheidung).
 *
 * Wie stark ein Kind-Ereignis (Kontakt-Anfrage entschieden, Raum-Kalender
 * abonniert, Cloud-Dienst) die Verwalter erreicht, hängt an der FSK-Stufe DES
 * KINDES — nicht an einer Einstellung der Verwalter:
 *
 *  - **FSK 6 (0–6) → `'wake'`:** Das Kind darf solche Dinge gar nicht allein
 *    entscheiden, es läuft über den Verwalter. Der muss es SOFORT erfahren, auch
 *    wenn er offline ist → inhaltsfreier Weck-Ruf (`kind:'family'`).
 *  - **FSK 12 → `'info'`:** dient nur der Information. Die Meldung reist normal
 *    mit, aber es wird NICHT geweckt (keine Dringlichkeit).
 *  - **FSK 16 und höher → `'none'`:** keine Eltern-Meldung mehr. Es wird gar
 *    nichts gesendet, es entsteht also auch kein Signal.
 *
 * Bewertet wird auf dem KIND-Gerät (dem Absender): nur dort ist die eigene
 * FSK-Stufe verlässlich bekannt. Ein Verwalter-Gerät kennt die Stufe seines
 * Kindes nicht zwingend, könnte die Treppe also nicht anwenden.
 *
 * Kein FSK gesetzt → wie die strengste Aufsichts-Stufe behandeln (`'wake'`):
 * ein noch unverifiziertes Konto ist im Zweifel ein junges, und eine Meldung zu
 * viel an die Verwalter ist harmloser als eine verpasste Freigabe-Anfrage.
 */

import { loadFsk } from "@/app/auth/fsk";

export type GuardianNotifyTier = "wake" | "info" | "none";

export function guardianNotifyTier(): GuardianNotifyTier {
  let level: number | null = null;
  try {
    level = loadFsk()?.level ?? null;
  } catch {
    level = null; // FSK nicht lesbar (kein DOM o.ä.) → strengste Stufe
  }
  if (level === null) return "wake";
  if (level >= 16) return "none";
  if (level >= 12) return "info";
  return "wake";
}
