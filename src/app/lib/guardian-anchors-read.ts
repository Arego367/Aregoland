/**
 * Die LESE-Seite des Verwalter-Anker-Satzes (834) — bewusst als eigene Datei
 * OHNE einen einzigen Import.
 *
 * Warum getrennt: `guardian-anchors.ts` braucht zum SCHREIBEN den gemeinsamen
 * Daten-Verteiler (`sync-engine`), und der holt sich seinerseits
 * `getOwnDeviceName` aus `auth/identity`. Wer den Anker also in `identity.ts`
 * fragen will — und genau das muss {@link applyRecoverState} seit 1628 —,
 * schlösse damit den Zyklus identity ↔ guardian-anchors. Dieselbe Lage wie beim
 * Vertrauens-Zwischenspeicher weiter unten in `identity.ts`, dort mit demselben
 * Satz vermerkt.
 *
 * Die Antwort ist NICHT, den Satz an zwei Stellen zu lesen: zwei Fassungen einer
 * Erlaubnis laufen auseinander, und die laxere gewinnt am Ende. Stattdessen
 * liegt die eine Fassung hier, und `guardian-anchors.ts` reicht sie weiter — wer
 * dort importiert, merkt von der Trennung nichts.
 *
 * ROH GELESEN (`localStorage.getItem`), bewusst OHNE Nachhol-Brett (1409z).
 *
 * Der Anker-Satz ist eine ERLAUBNIS, keine Warteschlange: an ihm haengt, wer
 * ueberhaupt lokal zum Verwalter werden darf ({@link isGuardianAnchored}). Ein
 * Satz, den der Speicher nicht angenommen hat, darf darum nichts freischalten —
 * dieselbe Begruendung wie bei `loadFsk()` in `auth/fsk.ts` (**P16**, **R1**).
 *
 * **1409n hatte das falsch herum.** Dort wurde diese Stelle auf `readLocal`
 * gezogen, weil die Datei einen Topf am Verteiler hat — und damit galt ein
 * Verwalter, den das Geraet nie abgelegt hat, fuer diese Sitzung als bezeugt
 * (gemessen in 1409z: `addGuardianAnchor` meldete ehrlich `false`, waehrend
 * `isGuardianAnchored` fuer dieselbe ID `true` sagte). Die Trennlinie laeuft
 * nicht zwischen „hat einen Topf" und „hat keinen", sondern zwischen ERLAUBNIS
 * und WARTESCHLANGE.
 */

import { localKey } from "@/app/lib/local-store";

/** localStorage-Schlüssel des bezeugten Anker-Satzes (JSON-Array). */
export const GUARDIAN_ANCHORS_KEY = localKey("aregoland_guardian_anchors", { travels: "pot", pot: "guardian_anchor" });

/** Ein bezeugter Verwalter-Anker: die gescannte/getippte Verwalter-Geräte-ID. */
export interface GuardianAnchor {
  /** Die out-of-band bezeugte Verwalter-Geräte-ID (Fingerabdruck des Schlüssels). */
  id: string;
  /** Zeitpunkt des Bezeugens (ISO) — trägt Last-Write-Wins/Lösch-Notiz im Sync. */
  updatedAt: string;
}

/** Den Anker-Satz lesen — roh, ohne Nachhol-Brett (siehe Datei-Kopf). */
export function loadAnchors(): GuardianAnchor[] {
  try {
    const raw = localStorage.getItem(GUARDIAN_ANCHORS_KEY);
    const arr = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr)
      ? arr.filter((a): a is GuardianAnchor => !!a && typeof a.id === "string")
      : [];
  } catch {
    return [];
  }
}

/** Alle bezeugten Verwalter-IDs dieses Geräts (samt geräte-synchron gelernten). */
export function getGuardianAnchorIds(): string[] {
  return loadAnchors().map((a) => a.id);
}

/**
 * Ist `guardianId` ein bezeugter Anker? Die EINE Prüfung, an der das
 * server-autoritative Verwalter-Nachziehen hängt: nur eine hier bekannte ID darf
 * überhaupt lokal zum Verwalter werden.
 */
export function isGuardianAnchored(guardianId: string): boolean {
  if (!guardianId) return false;
  return loadAnchors().some((a) => a.id === guardianId);
}
