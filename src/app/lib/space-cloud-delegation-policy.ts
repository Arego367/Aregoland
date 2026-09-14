/**
 * Aregoland — Verwalter-Rechte-Merker des Gründers (Aufgabe 418y, Delegation
 * Teil 2 / Schritt 4 von 4, Card 6.74 / 10.7).
 *
 * Der Server ist blind (Aras-Linie 418): er führt KEINE Rechte-/Rollen-Liste.
 * Welche Rollen der Gründer auf „darf verwalten" (`manage`) gestellt hat, ist
 * deshalb SEINE eigene Notiz — sie lebt lokal beim Gründer, nicht am Server. Die
 * echte Durchsetzung steckt allein im signierten Berechtigungs-Nachweis
 * (`space-cloud-delegation.ts`, Schritt 1), den jedes berechtigte Gerät bei der
 * Aktion vorlegt.
 *
 * Wozu der Merker:
 *  - Den Verwalter-Dialog mit der zuletzt gewählten Rollen-Auswahl vorbelegen.
 *  - Wissen, WEN bei der automatischen Erneuerung (Ablauf-Modell, Aras 418u) und
 *    bei Mitglieder-Beitritt erneut zu bedienen ist — damit das Recht bestehen
 *    bleibt, solange die Rolle im Merker steht. Entfernt der Gründer die Rolle,
 *    wird nicht mehr erneuert → der Nachweis läuft nach ≤ TTL ab (= „entziehen").
 *
 * Bewusst KEIN Schlüssel-/Signatur-Material — nur die Klartext-Auswahl (Rollen-
 * Namen, zuletzt bediente Geräte-IDs) plus die Ablauf-Zeit der letzten Ausgabe.
 * localStorage genügt; geht der Merker verloren (anderes Gerät, Neuinstallation),
 * bleiben bereits ausgestellte Nachweise gültig bis zu ihrem Ablauf — der Dialog
 * startet dann nur ohne Vorbelegung, und ohne Merker wird nicht mehr erneuert.
 */

import { writeLocal, localKeyFamily, type LocalKey } from "@/app/lib/local-store";

export interface DelegationPolicy {
  /** Rollen-Namen, die „darf verwalten" (`manage`) bekommen haben. */
  roles: string[];
  /** Geräte-IDs, an die zuletzt ein Nachweis zugestellt wurde (delivered) —
   *  damit Erneuerung/Beitritt erkennt, wer noch keinen hat. */
  issuedDeviceIds: string[];
  /** ISO-Datum der letzten Ausgabe. */
  lastIssuedAt: string;
  /** Ablauf-Zeitpunkt (epoch ms) der zuletzt ausgestellten Nachweise — steuert
   *  die automatische Erneuerung (vor Ablauf erneut verteilen). */
  expiresAt: number;
}

const delegationKey = localKeyFamily("aregoland_space_delegation:", {
  stays: "unserved",
  why: "Der Verwalter-Rechte-Merker des Gründers liegt nur auf dem Gerät, auf dem er ihn gesetzt hat.",
});

function storageKey(spaceId: string): LocalKey {
  return delegationKey(spaceId);
}

/** Liest den Verwalter-Rechte-Merker eines Hauses (oder `null`, wenn keiner da
 *  ist). */
export function loadDelegationPolicy(spaceId: string): DelegationPolicy | null {
  try {
    const raw = localStorage.getItem(storageKey(spaceId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<DelegationPolicy>;
    if (!Array.isArray(parsed.roles)) return null;
    return {
      roles: parsed.roles.filter((r) => typeof r === 'string'),
      issuedDeviceIds: Array.isArray(parsed.issuedDeviceIds)
        ? parsed.issuedDeviceIds.filter((m) => typeof m === 'string')
        : [],
      lastIssuedAt: typeof parsed.lastIssuedAt === 'string' ? parsed.lastIssuedAt : '',
      expiresAt: typeof parsed.expiresAt === 'number' ? parsed.expiresAt : 0,
    };
  } catch {
    return null;
  }
}

/** Speichert den Verwalter-Rechte-Merker eines Hauses. */
export function saveDelegationPolicy(spaceId: string, policy: DelegationPolicy): void {
  writeLocal(storageKey(spaceId), JSON.stringify(policy));
}

/** Entfernt den Merker (z. B. wenn der Gründer alle Rollen wieder abschaltet). */
export function clearDelegationPolicy(spaceId: string): void {
  try {
    localStorage.removeItem(storageKey(spaceId));
  } catch {
    /* egal */
  }
}
