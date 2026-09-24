/**
 * Test helper for `closing-space-row.spec.ts` (2096, card 0.1.90). Lies under
 * tests/, is served and transformed by the Vite dev server, so bare import
 * names (react, @/…) resolve as in the app. Never part of the production build.
 */
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { ClosingSpaceRow } from '@/app/components/ClosingSpaceRow';
import i18n from '@/i18n/i18n';

let root: Root | null = null;

/**
 * Mounts one row. `touch` is the owed teardown on a touch account; `teardownOk`
 * decides whether the tap succeeds (the row itself does not know, the death book
 * does, so a success is shown by re-rendering without `touch`).
 */
export async function mountClosingRow(opts: { touch: boolean; name: string | null }): Promise<void> {
  await i18n.changeLanguage('de');
  const w = window as unknown as { __closingHide?: number; __closingTeardown?: number };
  w.__closingHide = 0;
  w.__closingTeardown = 0;
  let host = document.getElementById('closing-row-host');
  if (!host) {
    host = document.createElement('div');
    host.id = 'closing-row-host';
    host.style.cssText = 'position:fixed;inset:0;overflow:auto;padding:16px;background:var(--bg,#fff);z-index:1';
    const appRoot = document.getElementById('root');
    if (appRoot) appRoot.style.display = 'none';
    document.body.appendChild(host);
  }
  root?.unmount();
  root = createRoot(host);
  root.render(
    React.createElement(ClosingSpaceRow, {
      space: {
        spaceId: 'space-2096-row',
        name: opts.name,
        listIndex: 0,
        delivering: true,
        teardownOwed: opts.touch,
      },
      touchTeardown: opts.touch,
      onTeardown: async () => { w.__closingTeardown = (w.__closingTeardown ?? 0) + 1; },
      onHide: () => { w.__closingHide = (w.__closingHide ?? 0) + 1; },
    }),
  );
  await new Promise((r) => setTimeout(r, 150));
}
