/**
 * What the start screen says when the device vault does not open
 * (`0 App Module.md` 0.88; the screen itself is 0.1.76). The app does not start
 * on such a store: it would create a new account over data it cannot read
 * (P16). So the start screen stops and says why, and who can resolve it (P14).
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
    body: 'Aregoland kann seine Daten darum gerade nicht verschlüsseln. Gelöscht wurde nichts. Schaff Platz, zum Beispiel indem du die Daten anderer Websites löschst, und tippe auf „Erneut versuchen“.',
  },
  no_crypto: {
    title: 'Dieser Browser kann nicht sicher verschlüsseln.',
    body: 'Ihm fehlt eine sichere Zufallsquelle. Öffne Aregoland in einem aktuellen Browser.',
  },
};

/** The retry label; `no_crypto` has no retry, the same browser fails again. */
export const VAULT_RETRY_LABEL = 'Erneut versuchen';

/**
 * Put the start screen into its failure state. The reason goes into the
 * standing alert region `#boot-alert`, the retry into `#boot-act` beside it —
 * never into the region, whose text focusing the button would read again.
 * The focus does not move: the alert reads itself.
 */
export function showVaultFailure(reason: VaultOpenFailure): void {
  if (typeof document === 'undefined') return;
  const splash = document.getElementById('boot-splash');
  const alert = document.getElementById('boot-alert');
  const act = document.getElementById('boot-act');
  if (!splash || !alert || !act) return;
  const text = VAULT_FAILURE_TEXT[reason];
  // The text takes the spinner's slot; the wordmark above it does not move.
  splash.querySelector('.boot-spinner')?.remove();
  const title = document.createElement('p');
  title.className = 'boot-title';
  title.textContent = text.title;
  const body = document.createElement('p');
  body.className = 'boot-body';
  body.id = 'boot-reason';
  body.textContent = text.body;
  alert.replaceChildren(title, body);
  if (reason === 'no_crypto') {
    act.replaceChildren();
    return;
  }
  const retry = document.createElement('button');
  retry.type = 'button';
  retry.className = 'boot-btn boot-btn-quiet';
  retry.textContent = VAULT_RETRY_LABEL;
  retry.setAttribute('aria-describedby', body.id);
  retry.addEventListener('click', () => {
    retry.disabled = true;
    retry.setAttribute('aria-busy', 'true');
    window.location.reload();
  });
  act.replaceChildren(retry);
}
