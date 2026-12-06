/**
 * Datenschutz-Einwilligung — rein lokal (Aufgabe 535h, DSGVO-Befund 2).
 *
 * Der Nutzer (bzw. beim Kind das koppelnde Elternteil) bestätigt beim Onboarding
 * aktiv, dass er die Datenschutzerklärung gelesen hat und zustimmt — BEVOR es in
 * die App geht. Die Einwilligung wird ausschließlich auf dem Gerät festgehalten
 * (kein Einwilligungs-Register am Server — eiserne Regel: der Server speichert
 * nichts über den Nutzer).
 *
 * `version` ist die Fassung der Datenschutzerklärung, der zugestimmt wurde.
 *
 * 2941br — WHAT A VERSION BUMP DOES NOT DO (yet): the only consent gate sits in
 * OnboardingScreen, and a person who finished onboarding never sees it again.
 * Raising PRIVACY_POLICY_VERSION therefore re-asks NOBODY who already uses the
 * app; it only makes `hasPrivacyConsent()` false for them. (The start does
 * not stall on it: `App` waits only while the onboarding is still due, 3412.)
 * When the policy text really
 * changes, a consent-only gate has to be built first — including who answers it
 * on a child's device, where at onboarding the pairing parent consents. Until
 * then, do not raise this constant on its own.
 *
 * „Lokal löschen" keeps this record (LOCAL_DELETE_PRESERVED_KEYS, CEO 2941br).
 */

import { localKey, subscribeLocalStore } from "@/app/lib/local-store";
import { actCard, queryCard, CoreCard } from "@/app/lib/core/app-core";
export const CONSENT_KEY = localKey("aregoland_privacy_consent", {
  stays: "marker",
  why: "Die beim Onboarding festgehaltene Zustimmung zur Datenschutzerklärung auf diesem Gerät.",
});

/**
 * The current version, the record's shape and the check live in the core
 * (card 0 part `fsk`, `PRIVACY_POLICY_VERSION`, 4476an) — the native apps keep
 * the same consent the same way.
 */

/** Liegt eine gültige Zustimmung zur aktuellen Fassung lokal vor? */
export function hasPrivacyConsent(): boolean {
  return queryCard<boolean>(CoreCard.App, { fsk: { q: "consent" } });
}

/** Zustimmung lokal festhalten (wird nie zum Server geschickt). */
export function recordPrivacyConsent(): void {
  actCard(CoreCard.App, { fsk: { op: "recordConsent" } });
}

/**
 * 3412: resolves once the consent is stored (at once when it already is). The
 * start waits on this before the identity goes into the app — every way to the
 * server (WS login, `/whoami`, push token) hangs on that identity, so nothing
 * of a person who stops at the consent screen is stored on the server.
 */
export function whenPrivacyConsent(): Promise<void> {
  if (hasPrivacyConsent()) return Promise.resolve();
  return new Promise((resolve) => {
    const stop = subscribeLocalStore(() => {
      if (!hasPrivacyConsent()) return;
      stop();
      resolve();
    });
  });
}
