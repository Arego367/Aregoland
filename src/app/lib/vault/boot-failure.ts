/**
 * What the start screen says when the device vault does not open
 * (`0 App Module.md` 0.88; the screen itself is 0.1.76). The app does not start
 * on such a store: it would create a new account over data it cannot read
 * (P16). So the start screen stops and says why, and who can resolve it (P14).
 *
 * Runs before any language file is loaded; the words come from `boot-notice.ts`.
 */

import { bootNotice, type BootNoticeTexts } from '@/app/lib/boot-notice';
import { showBootReason } from '@/app/lib/boot-splash';
import type { VaultOpenFailure } from './local-vault';

/** Title and body per reason; where the key is the trouble, the body ends with the way out. */
const WORDS: Readonly<Record<VaultOpenFailure, (t: BootNoticeTexts) => readonly [title: string, body: string]>> = {
  header_unreadable: (t) => [t.vaultTitle, `${t.vaultDamaged} ${t.vaultReset}`],
  header_missing: (t) => [t.vaultTitle, `${t.vaultMissing} ${t.vaultReset}`],
  header_tampered: (t) => [t.vaultTitle, `${t.vaultChanged} ${t.vaultReset}`],
  locked: (t) => [t.vaultTitle, `${t.vaultNoFit} ${t.vaultReset}`],
  storage_full: (t) => [t.fullTitle, t.fullBody],
  no_crypto: (t) => [t.noCryptoTitle, t.noCryptoBody],
};

/**
 * Put the start screen into its failure state. The shape — alert region, way
 * out beside it, spinner gone — is {@link showBootReason}; here stand only the
 * words and the one case that has no way out.
 */
export function showVaultFailure(reason: VaultOpenFailure): void {
  const { language, texts } = bootNotice();
  const [title, body] = WORDS[reason](texts);
  showBootReason({
    language,
    title,
    body,
    // `no_crypto` gets no retry: the same browser fails the same way again.
    action:
      reason === 'no_crypto'
        ? undefined
        : { label: texts.retry, onAction: () => window.location.reload() },
  });
}
