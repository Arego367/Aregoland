/**
 * Datenschutz-Einwilligung — rein lokal (Aufgabe 535h, DSGVO-Befund 2).
 *
 * Der Nutzer (bzw. beim Kind das koppelnde Elternteil) bestätigt beim Onboarding
 * aktiv, dass er die Datenschutzerklärung gelesen hat und zustimmt — BEVOR es in
 * die App geht. Die Einwilligung wird ausschließlich auf dem Gerät festgehalten
 * (kein Einwilligungs-Register am Server — eiserne Regel: der Server speichert
 * nichts über den Nutzer).
 *
 * `version` ist die Fassung der Datenschutzerklärung, der zugestimmt wurde. Ändert
 * sich die Erklärung wesentlich, kann diese Konstante erhöht werden, um beim
 * nächsten Onboarding erneut nach Zustimmung zu fragen.
 */

import { writeLocal, localKey } from "@/app/lib/local-store";
export const CONSENT_KEY = localKey("aregoland_privacy_consent", {
  stays: "marker",
  why: "Die beim Onboarding festgehaltene Zustimmung zur Datenschutzerklärung auf diesem Gerät.",
});

/** Aktuelle Fassung der Datenschutzerklärung (vgl. `officialPrivacyDate`). */
export const PRIVACY_POLICY_VERSION = "2026-10";

interface PrivacyConsent {
  version: string;
  acceptedAt: string; // ISO-8601
}

/** Liegt eine gültige Zustimmung zur aktuellen Fassung lokal vor? */
export function hasPrivacyConsent(): boolean {
  try {
    const raw = localStorage.getItem(CONSENT_KEY);
    if (!raw) return false;
    const parsed = JSON.parse(raw) as Partial<PrivacyConsent>;
    return parsed?.version === PRIVACY_POLICY_VERSION;
  } catch {
    return false;
  }
}

/** Zustimmung lokal festhalten (wird nie zum Server geschickt). */
export function recordPrivacyConsent(): void {
  const entry: PrivacyConsent = {
    version: PRIVACY_POLICY_VERSION,
    acceptedAt: new Date().toISOString(),
  };
  writeLocal(CONSENT_KEY, JSON.stringify(entry));
}
