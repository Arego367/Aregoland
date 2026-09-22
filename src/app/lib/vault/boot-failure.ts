/**
 * What the start screen says when the device vault does not open
 * (`0 App Module.md` 0.88; the screen itself is 0.1.76). The app does not start
 * on such a store: it would create a new account over data it cannot read
 * (P16). So the start screen stops and says why, and who can resolve it (P14).
 *
 * Runs before any language file is loaded; the text is German only, like every
 * new interface text (the maintenance loop translates).
 */

import { showBootReason } from '@/app/lib/boot-splash';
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
 * Put the start screen into its failure state. The shape — alert region, way
 * out beside it, spinner gone — is {@link showBootReason}; here stand only the
 * words and the one case that has no way out.
 */
export function showVaultFailure(reason: VaultOpenFailure): void {
  const text = VAULT_FAILURE_TEXT[reason];
  showBootReason({
    title: text.title,
    body: text.body,
    // `no_crypto` gets no retry: the same browser fails the same way again.
    action:
      reason === 'no_crypto'
        ? undefined
        : { label: VAULT_RETRY_LABEL, onAction: () => window.location.reload() },
  });
}
