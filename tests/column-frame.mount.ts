/**
 * Test helper for `column-frame.spec.ts` (4873, card 0.1.120): the real
 * SettingsScreen on the column frame, in a host that stands like the app's
 * screen area (`data-screen-host`). Served and transformed by the Vite dev
 * server only; never in the production build.
 */
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import SettingsScreen from '@/app/components/SettingsScreen';
import i18n from '@/i18n/i18n';

export const HOST_ID = 'column-frame-host';
let root: Root | null = null;

export async function mountColumnFrame(opts: { clearMemory?: boolean } = {}): Promise<void> {
  if (opts.clearMemory) localStorage.removeItem('aregoland_column_frame');
  await i18n.changeLanguage('de');
  // Layout is measured: render only once the app's style is in (mount-layout race).
  await import('@/styles/index.css');
  await document.fonts.ready;
  for (const id of ['root', 'boot-splash']) {
    const el = document.getElementById(id);
    if (el) el.style.display = 'none';
  }
  document.documentElement.dataset.screen = 'settings';
  root?.unmount();
  document.getElementById(HOST_ID)?.remove();
  const host = document.createElement('div');
  host.id = HOST_ID;
  host.setAttribute('data-screen-host', '');
  host.style.cssText = 'position:fixed;inset:0;display:flex;flex-direction:column;';
  document.body.appendChild(host);
  root = createRoot(host);
  const noop = () => {};
  root.render(React.createElement(SettingsScreen, { onBack: noop, onOpenProfile: noop, onOpenQRCode: noop }));
  await new Promise((r) => requestAnimationFrame(() => r(null)));
}
