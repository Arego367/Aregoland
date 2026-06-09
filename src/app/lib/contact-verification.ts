/**
 * Verifikations-Status pro Kontakt (Aufgabe 382) — rein lokal, pro Gerät, nicht
 * geteilt und nicht über device-sync verteilt. Gespeichert wird die zum Zeitpunkt
 * der Bestätigung gültige Sicherheitsnummer (`sn`). Beim Anzeigen wird die Nummer
 * neu aus den aktuellen Schlüsseln berechnet und verglichen: ändert sich der
 * Schlüssel der Gegenseite, weicht der neue Wert ab und die Verifikation gilt als
 * verfallen — sichtbar zurückgesetzt, analog Signal.
 */

const KEY = "aregoland_contact_verifications";

interface VerificationRecord {
  /** Die bei der Bestätigung gültige 60-stellige Sicherheitsnummer. */
  sn: string;
  /** Zeitpunkt der Bestätigung (ISO). */
  at: string;
}

type Store = Record<string, VerificationRecord>;

function load(): Store {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "{}") as Store;
  } catch {
    return {};
  }
}

function persist(store: Store): void {
  localStorage.setItem(KEY, JSON.stringify(store));
}

export function getContactVerification(deviceId: string): VerificationRecord | null {
  return load()[deviceId] ?? null;
}

export function setContactVerified(deviceId: string, sn: string): void {
  const store = load();
  store[deviceId] = { sn, at: new Date().toISOString() };
  persist(store);
}

export function clearContactVerification(deviceId: string): void {
  const store = load();
  if (store[deviceId]) {
    delete store[deviceId];
    persist(store);
  }
}

/** Für den vollständigen Account-Reset (vgl. deleteContacts). */
export function deleteAllContactVerifications(): void {
  localStorage.removeItem(KEY);
}
