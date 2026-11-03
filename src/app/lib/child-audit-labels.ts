/**
 * Beschriftung der Zeilen im Verwalter-Änderungsverlauf (2.5.9).
 *
 * Der Server hält vom Verlauf nur ART + DATUM (368g, Weg A): `kategorie` sagt,
 * WORUM es ging, `aktion` bei manchen Arten zusätzlich, WAS geschah. Hier wird
 * beides in einen kurzen deutschen Satz übersetzt; Verwalter-Sicht und
 * Eigen-Sicht nehmen dieselbe Zuordnung.
 *
 * WARUM DAS EIN EIGENES MODUL IST (1180): Die Zuordnung stand als lokale
 * Funktion in `FamilyTab.tsx` und war damit nur über eine gerenderte Oberfläche
 * erreichbar — geprüft hat sie niemand. Ihr Rückfall gibt die ROHE Kennung aus,
 * ein Mensch las also „konto", „guardian_link" oder „space_search" in seiner
 * Oberfläche, und zwar über Monate: die Kategorien kamen nach und nach dazu, die
 * Beschriftung nicht. Als eigenes, abhängigkeitsfreies Modul lässt sie sich
 * direkt aufrufen — `tests/guardian-audit-categories.smoke.mjs` hält jede Art,
 * die geschrieben werden kann, gegen `auditEntryLabelKey()` und wird rot, sobald
 * eine ohne Beschriftung dazukommt.
 *
 * Since 3900d the mapping is the core's (card 2, part `guardianAudit`,
 * `core/src/cards/account/guardian_audit.rs`): the native apps label the same
 * way, and the check run still calls {@link auditEntryLabelKey} directly.
 */

import { queryCard, CoreCard } from "@/app/lib/core/app-core";

export type AuditTranslateFn = (key: string, opts?: Record<string, unknown>) => string;

/**
 * Der Text-Schlüssel zu einer Art — oder `null`, wenn es für sie (noch) keine
 * Beschriftung gibt.
 *
 * `null` statt eines Ersatztextes, weil beide Aufrufer verschiedenes damit tun:
 * die Oberfläche zeigt notgedrungen die rohe Kennung, der Prüf-Lauf wird rot.
 * Ein „unbekannt"-Text an dieser Stelle hätte die Lücke unsichtbar gemacht.
 */
export function auditEntryLabelKey(kategorie: string, aktion: string): string | null {
  return queryCard<string | null>(CoreCard.Account, { guardianAudit: { q: "labelKey", kategorie: String(kategorie), aktion: String(aktion) } });
}

/** Die fertige Beschriftung. Ohne Zuordnung bleibt nur die rohe Kennung. */
export function auditEntryLabel(t: AuditTranslateFn, kategorie: string, aktion: string): string {
  const key = auditEntryLabelKey(kategorie, aktion);
  return key === null ? kategorie : t(key);
}
