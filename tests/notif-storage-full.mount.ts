/**
 * Test helper for `notif-storage-full.spec.ts` (P100, card 0.134.4, 3722):
 * the real notifications page, mounted on its own in a page that uses the
 * browser's real store (not the demo, which keeps nothing in it). Served and
 * transformed by the Vite dev server only; never in the production build.
 */
import React from 'react';
import { createRoot } from 'react-dom/client';
import NotificationsTab from '@/app/components/settings/NotificationsTab';
import i18n from '@/i18n/i18n';
export async function mountNotif(): Promise<void> {
  await i18n.changeLanguage('de');
  await (await import('@/app/lib/core/app-core')).whenCards();
  for (const id of ['root', 'boot-splash']) { const el = document.getElementById(id); if (el) el.style.display = 'none'; }
  const host = document.createElement('div'); host.id = 'notif-storage-host'; host.style.cssText = 'position:fixed;inset:0;display:flex;flex-direction:column;background:white;z-index:99999';
  document.body.appendChild(host);
  const noop = () => {};
  createRoot(host).render(React.createElement(NotificationsTab as never, { onBack: noop, t: i18n.t.bind(i18n), onOpenProfile: noop, onOpenQRCode: noop, onOpenSettings: noop, onOpenHelp: noop, onOpenSearch: noop }));
  await new Promise((r) => setTimeout(r, 300));
}
