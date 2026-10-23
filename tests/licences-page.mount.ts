/**
 * Mount for the „Lizenzen" page (3640m, card 2.3.11): renders `LicencesTab`
 * on its own, served by the dev server, which answers `/licences.json` from
 * the service worker's packages and the direct dependencies (vite.config.ts,
 * `licencesPlugin`). Driven by `tests/licences-page.spec.ts`.
 */
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';

import LicencesTab from '@/app/components/LicencesTab';

export const HOST_ID = 'licences-page-host';

let root: Root | null = null;
export let backs = 0;

export async function zeigen(): Promise<void> {
  let el = document.getElementById(HOST_ID);
  if (!el) {
    el = document.createElement('div');
    el.id = HOST_ID;
    el.style.cssText = 'position:fixed;inset:0;overflow:auto;background:var(--bg,#fff);z-index:99999';
    document.body.appendChild(el);
  }
  root = createRoot(el);
  const noop = () => {};
  root.render(React.createElement(LicencesTab, { onBack: () => { backs++; }, onOpenProfile: noop, onOpenQRCode: noop, onOpenSettings: noop }));
}

export async function abraeumen(): Promise<void> {
  root?.unmount();
  root = null;
  document.getElementById(HOST_ID)?.remove();
}
