/**
 * Schicht 1 von Aufgabe 635 — Anruf an einen VERWALTER (oder ein Kind) am
 * server-aufgelösten LEBENDEN Geräte-Verbund festmachen, statt an der beim Kontakt
 * eingefrorenen Geräte-ID.
 *
 * Problem (Befund #25): Ein Kontakt friert GENAU EINE Geräte-ID ein. Wandert die
 * lebende Identität der Person auf ein anderes Gerät (oder wird die alte zum toten
 * Husk), war die Person bisher still unerreichbar — der Anruf ging an die tote ID.
 * Für die berechtigte, server-autoritative Kind↔Verwalter-Beziehung (Kinderschutz)
 * darf der Server das auflösen: er beantwortet „welche Geräte des Verbunds gibt es"
 * (Presence/Signaling), damit der Anruf den lebenden Verbund erreicht.
 *
 * EISERNE REGEL: Der Server LÖST nur auf (POST /call/guardian-targets) — er
 * speichert NICHTS Neues (kein Kontakt, keine Liste, kein Verzeichnis). Auch hier
 * lokal bleibt das Ergebnis FLÜCHTIG: nur eine In-Memory-Override-Map für die
 * laufende Sitzung, KEIN localStorage. Normale (Nicht-Verwalter-)Kontakte bekommen
 * vom Server ein 403 und laufen über den Konto-Schlüssel-Pfad (Schicht 2).
 */

import { signData, type SigningKey } from '@/app/auth/crypto';
import { registerFamilyVerbund } from '@/app/lib/person-identity';

const SIGNALING_BASE_URL =
  (import.meta as any).env?.VITE_SIGNALING_URL_HTTP ??
  `${window.location.protocol}//${window.location.host}`;

/**
 * In-Memory-Override: bekannte Kontakt-Geräte-ID → server-aufgelöste lebende
 * Geräte des Verbunds. Flüchtig (nur Laufzeit), bewusst KEIN persistenter Speicher
 * — diese Auflösung ist Presence, kein Kontakt-/Geräte-Verzeichnis.
 */
const guardianTargetOverrides = new Map<string, string[]>();

/**
 * Die zuletzt server-aufgelösten lebenden Verwalter-/Kind-Geräte zu einer bekannten
 * Kontakt-Geräte-ID (synchron, für den Merge in {@link resolveCallTargets}). Leeres
 * Array, solange für diesen Kontakt nichts aufgelöst wurde (Normalfall: kein
 * Verwalter-Kontakt → der Server liefert nie etwas).
 */
export function getGuardianTargetDeviceIds(contactDeviceId: string): string[] {
  if (!contactDeviceId) return [];
  return guardianTargetOverrides.get(contactDeviceId) ?? [];
}

/**
 * Löst die lebenden Geräte einer berechtigten Verwalter-/Kind-Beziehung beim
 * Signaling-Server auf und legt sie in der Override-Map ab. Best-effort: bei 403
 * (keine berechtigte Beziehung) oder Netzfehler bleibt der Override leer und der
 * normale Anruf-Ziel-Pfad unverändert. Gibt die aufgelösten Geräte-IDs zurück.
 */
export async function resolveGuardianTargets(
  deviceId: string,
  signingKey: SigningKey,
  contactDeviceId: string,
  publicKeyJwk: JsonWebKey,
): Promise<string[]> {
  if (!deviceId || !contactDeviceId || deviceId === contactDeviceId) return [];
  try {
    const timestamp = new Date().toISOString();
    const dataToSign = deviceId + contactDeviceId + timestamp;
    const signature = await signData(signingKey, dataToSign);
    const resp = await fetch(`${SIGNALING_BASE_URL}/call/guardian-targets`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        device_id: deviceId,
        target_device_id: contactDeviceId,
        signature,
        timestamp,
        // Self-zertifizierender Public-Key (424l) — Auflösung greift auch, wenn der
        // WS gerade nicht steht (z.B. direkt beim Anruf-Start).
        public_key_jwk: publicKeyJwk,
      }),
    });
    if (!resp.ok) return [];
    const data = (await resp.json().catch(() => null)) as { targets?: unknown } | null;
    const targets = Array.isArray(data?.targets)
      ? data!.targets.filter((id): id is string => typeof id === 'string' && id.length > 0)
      : [];
    if (targets.length) {
      guardianTargetOverrides.set(contactDeviceId, targets);
      // 726: die Auflösung ist zugleich der server-autoritative Beweis, dass diese
      // Geräte-IDs EINE Person sind — als Familien-Verbund-Anker in den Personen-
      // Index speisen, damit doppelte Verwalter-/Kind-Einträge zu EINER Zeile falten.
      if (registerFamilyVerbund([[contactDeviceId, ...targets]])) {
        window.dispatchEvent(new CustomEvent('aregoland-contacts-changed'));
      }
    }
    return targets;
  } catch {
    return [];
  }
}

/** Override-Eintrag EINES Kontakts vergessen (Kontakt entfernt). */
export function clearGuardianTarget(contactDeviceId: string): void {
  if (contactDeviceId) guardianTargetOverrides.delete(contactDeviceId);
}

/** Override-Map leeren (vollständiger Account-Reset / Abmelden). */
export function clearGuardianTargets(): void {
  guardianTargetOverrides.clear();
}
