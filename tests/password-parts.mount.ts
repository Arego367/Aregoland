/**
 * Test helper for `password-parts.spec.ts` (3372b). Lives under tests/, served
 * and transformed by the Vite dev server; not in the build.
 *
 * Mounts the REAL small parts of the vault side by side — LongValue (0.1.98)
 * in its three forms, LetterTile, OneTimeCode in both sizes (one with a key,
 * one without) and GeneratorSheet — with a clipboard that records or refuses.
 */
import React from 'react';
import { createRoot } from 'react-dom/client';
import LongValue from '@/app/components/LongValue';
import OneTimeCode from '@/app/components/OneTimeCode';
import LetterTile from '@/app/components/passwords/LetterTile';
import GeneratorSheet from '@/app/components/passwords/GeneratorSheet';
import AppToastHost from '@/app/components/AppToast';
import { totp } from '@/app/lib/passwords/totp';
import { base32Decode } from '@/app/lib/passwords/base32';
import i18n from '@/i18n/i18n';
import { whenCards } from '@/app/lib/core/app-core';

export const HOST_ID = 'password-parts-host';
const ACCOUNT = { secret: 'JBSWY3DPEHPK3PXP', issuer: 'GitHub', account: 'mia', algorithm: 'SHA1', digits: 6, period: 30 } as const;

declare global {
  interface Window { __copied: string[]; __taken: string[] }
}

/** `generator`: the sheet is modal — open it only when it is what is measured. */
export async function mountParts(clipboard: 'ok' | 'reject', generator = false): Promise<void> {
  // 3642z: the running code comes from the core's cards module (card 0.134.5).
  await whenCards();
  await i18n.changeLanguage('de');
  window.__copied = [];
  window.__taken = [];
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: {
      writeText: (text: string) => {
        if (clipboard === 'reject') return Promise.reject(new DOMException('denied', 'NotAllowedError'));
        window.__copied.push(text);
        return Promise.resolve();
      },
    },
  });
  document.getElementById(HOST_ID)?.remove();
  const root = document.getElementById('root');
  if (root) root.style.display = 'none';
  const host = document.createElement('div');
  host.id = HOST_ID;
  host.style.cssText = 'position:fixed;inset:0;z-index:10;overflow:auto;';
  document.body.appendChild(host);
  const e = React.createElement;
  const withKey = () => ACCOUNT as never;
  const noKey = () => null;
  createRoot(host).render(e(React.Fragment, null,
    e('section', { id: 'grouped' }, e(LongValue, { form: 'grouped', label: 'Schlüssel', value: 'ABCDEFGHIJ', copy: true })),
    e('section', { id: 'list' }, e(LongValue, { form: 'list', ariaLabel: 'Notfall-Codes', value: ['1111', '2222', '3333'], used: [1] })),
    e('section', { id: 'tiles' },
      e(LetterTile, { name: '  github', tone: 'violet' }),
      e(LetterTile, { name: 'Ölbank', tone: 'green' }),
      e(LetterTile, { name: '🙂 Smile', tone: 'blue' }),
      e(LetterTile, { name: '   ', tone: 'blue' })),
    e('section', { id: 'code-row' }, e(OneTimeCode, { size: 'row', label: 'GitHub', secretRef: withKey })),
    e('section', { id: 'code-none' }, e(OneTimeCode, { size: 'row', label: 'Kaputt', secretRef: noKey })),
    e('section', { id: 'code-large' }, e(OneTimeCode, { size: 'large', label: 'GitHub', secretRef: withKey })),
    generator && e(GeneratorSheet, { open: true, onClose: () => {}, onTake: (pw: string) => { window.__taken.push(pw); } }),
    e(AppToastHost),
  ));
  await new Promise((r) => setTimeout(r, 300));
}

/** The code the key makes right now. */
export async function codeNow(): Promise<string> {
  return totp(base32Decode(ACCOUNT.secret)!, Date.now(), ACCOUNT as never);
}
