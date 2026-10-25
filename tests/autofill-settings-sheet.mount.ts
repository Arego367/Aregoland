/**
 * Test helper for `autofill-settings-sheet.spec.ts` (3372c). Lives under
 * tests/, served and transformed by the Vite dev server; not in the build.
 *
 * Mounts the REAL „Tresor-Einstellungen" sheet. Android's answer comes from
 * the stand-in shell the spec installs before the page loads
 * (`window.__TAURI_INTERNALS__`, answered from `window.__fakeAutofill`).
 */
import React from 'react';
import { createRoot } from 'react-dom/client';
import AutofillSettingsSheet from '@/app/components/passwords/AutofillSettingsSheet';
import { isChromeAutofillTicked, setChromeAutofillTicked } from '@/app/lib/passwords/autofill-prefs';
import i18n from '@/i18n/i18n';
import { whenCards } from '@/app/lib/core/app-core';

export const HOST_ID = 'autofill-host';

export async function mountSheet(withEntry: boolean, chromeTicked = false): Promise<void> {
  // 3828d: the markers and the filters run in the core's cards module (card
  // 0.134.5), as the vault's chunk loader awaits it in the app.
  await whenCards();
  await i18n.changeLanguage('de');
  setChromeAutofillTicked(chromeTicked);
  document.getElementById(HOST_ID)?.remove();
  const host = document.createElement('div');
  host.id = HOST_ID;
  document.body.appendChild(host);
  const entries = withEntry
    ? [{ id: 'e1', name: 'Sparkasse', username: 'mia', password: 'x', url: 'sparkasse.de', tone: 'green' }]
    : [];
  createRoot(host).render(React.createElement(AutofillSettingsSheet, { entries: entries as never, onClose: () => {} }));
  await new Promise((r) => setTimeout(r, 300));
}

export function chromeTicked(): boolean {
  return isChromeAutofillTicked();
}
