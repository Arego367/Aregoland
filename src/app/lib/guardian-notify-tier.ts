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
 *  - **FSK 12 und höher → `'none'`:** keine Eltern-Meldung mehr. Es wird gar
 *    nichts gesendet, es entsteht also auch kein Signal. Bis 3023 stand FSK 12
 *    auf einer eigenen Stufe `'info'` (Meldung ohne Weck-Ruf); Aras 3022 Q27:
 *    ab 12 ist das Kind ganz eigenständig, und kein Hinweis über das, was es in
 *    der App tut, geht mehr an einen Verwalter. Was das Kind selbst erbittet
 *    (ein Haus über seiner Stufe, 2945ak), ist keine Meldung über es, sondern
 *    seine eigene Bitte — die Ausnahme steht an `sendGuardianRelay`.
 *
 * Bewertet wird auf dem KIND-Gerät (dem Absender): nur dort ist die eigene
 * FSK-Stufe verlässlich bekannt. Ein Verwalter-Gerät kennt die Stufe seines
 * Kindes nicht zwingend, könnte die Treppe also nicht anwenden.
 *
 * Kein FSK gesetzt → wie die strengste Aufsichts-Stufe behandeln (`'wake'`):
 * ein noch unverifiziertes Konto ist im Zweifel ein junges, und eine Meldung zu
 * viel an die Verwalter ist harmloser als eine verpasste Freigabe-Anfrage.
 */

import { localFskLevel, serverAccountState } from "@/app/lib/child-lock";
import { num, peopleAsk } from "@/app/lib/core/people-core";

export type GuardianNotifyTier = "wake" | "none";

/**
 * 2943 D8: the level that decides is the STRICTER of the stored one and the
 * last server-confirmed one (owner-proven `/whoami`, `child-account-sync.ts`).
 * A child that edits its storage to 16/18 no longer silences the reports to
 * its guardians; nothing known at all stays the strictest tier.
 */
export function guardianNotifyTier(): GuardianNotifyTier {
  return notifyTierOf(localFskLevel(), serverAccountState().level);
}

/** The tier over the two levels — the core's rule (card 4, `family.rs`); the vectors' seam (3882z). */
export function notifyTierOf(local: number | null, server: number | null): GuardianNotifyTier {
  return peopleAsk<GuardianNotifyTier>("family", { q: "tier", local: local === null ? null : num(local), server: server === null ? null : num(server) });
}
