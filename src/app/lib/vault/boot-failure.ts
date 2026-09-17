/**
 * What the start screen says when the device vault does not open
 * (`0 App Modul.md` 0.88). The app does not start on such a store: it would
 * create a new account over data it cannot read (P16). So the start screen
 * stops and says why, and who can resolve it (P14).
 *
 * Runs before any language file is loaded; the text is German only, like every
 * new interface text (the maintenance loop translates).
 */

import type { VaultOpenFailure } from './local-vault';

const RESET_HINT =
  'Auflösen kannst du das, indem du die gespeicherten Daten von Aregoland auf diesem Gerät löschst (in den Einstellungen des Browsers bzw. der App) und das Gerät neu einrichtest. Deine anderen Geräte behalten ihre Daten.';

export const VAULT_FAILURE_TEXT: Readonly<Record<VaultOpenFailure, { title: string; body: string }>> = {
  header_unreadable: {
    title: 'Die Daten auf diesem Gerät lassen sich nicht öffnen.',
    body: `Der Schlüssel dazu ist beschädigt. Gelöscht wurde nichts. ${RESET_HINT}`,
  },
  header_missing: {
    title: 'Die Daten auf diesem Gerät lassen sich nicht öffnen.',
    body: `Der Schlüssel dazu fehlt. Gelöscht wurde nichts. ${RESET_HINT}`,
  },
  header_tampered: {
    title: 'Die Daten auf diesem Gerät lassen sich nicht öffnen.',
    body: `Der Schlüssel dazu wurde von außen verändert. Gelöscht wurde nichts. ${RESET_HINT}`,
  },
  locked: {
    title: 'Die Daten auf diesem Gerät lassen sich nicht öffnen.',
    body: `Keiner der Schlüssel dieses Geräts passt. Gelöscht wurde nichts. ${RESET_HINT}`,
  },
  storage_full: {
    title: 'Der Speicher dieses Browsers ist voll.',
    body: 'Aregoland kann seine Daten darum gerade nicht verschlüsseln. Gelöscht wurde nichts. Schaff Platz, zum Beispiel indem du die Daten anderer Websites löschst, und lade die Seite neu.',
  },
  no_crypto: {
    title: 'Dieser Browser kann nicht sicher verschlüsseln.',
    body: 'Ihm fehlt eine sichere Zufallsquelle. Öffne Aregoland in einem aktuellen Browser.',
  },
};

/** Replace the spinner of the start screen with the reason. */
export function showVaultFailure(reason: VaultOpenFailure): void {
  if (typeof document === 'undefined') return;
  const splash = document.getElementById('boot-splash');
  if (!splash) return;
  const text = VAULT_FAILURE_TEXT[reason];
  splash.setAttribute('role', 'alert');
  splash.removeAttribute('aria-label');
  splash.querySelector('.boot-spinner')?.remove();
  const title = document.createElement('p');
  title.className = 'boot-vault-title';
  title.textContent = text.title;
  const body = document.createElement('p');
  body.className = 'boot-vault-body';
  body.textContent = text.body;
  for (const el of [title, body]) {
    el.style.maxWidth = '32rem';
    el.style.margin = '0 1.5rem';
    el.style.textAlign = 'center';
    el.style.font = '1rem/1.5 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
  }
  title.style.fontWeight = '600';
  splash.append(title, body);
  splash.style.userSelect = 'text';
}
