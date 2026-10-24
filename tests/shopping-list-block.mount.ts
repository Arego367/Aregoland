/**
 * Test helper for `shopping-list-block.spec.ts` (3372f). Lives under tests/,
 * served and transformed by the Vite dev server; not in the build.
 *
 * Mounts the REAL shopping list block of „Listen" (ShoppingListBlock.tsx) on
 * items laid into the real store key.
 */
import React from 'react';
import { createRoot } from 'react-dom/client';
import ShoppingListBlock from '@/app/components/ShoppingListBlock';
import { loadShoppingItems } from '@/app/lib/shopping-list';
import i18n from '@/i18n/i18n';
import { whenCards } from '@/app/lib/core/app-core';

// 3642aa: card 14 lives in the core's cards module (card 0.134.5); the app
// opens its screens only once it stands — these mounts wait for it the same way.
await whenCards();

export const HOST_ID = 'shopping-block-host';

export async function mountShoppingBlock(items: unknown[]): Promise<void> {
  await i18n.changeLanguage('de');
  localStorage.setItem('aregoland_shopping_items', JSON.stringify(items));
  document.getElementById(HOST_ID)?.remove();
  const root = document.getElementById('root');
  if (root) root.style.display = 'none';
  const host = document.createElement('div');
  host.id = HOST_ID;
  host.style.cssText = 'position:fixed;inset:0;z-index:10;overflow:auto;';
  document.body.appendChild(host);
  createRoot(host).render(React.createElement(ShoppingListBlock, { myDeviceId: 'AC-SH-OP-00-01' }));
  await new Promise((r) => setTimeout(r, 300));
}

export function storedNames(): Array<{ name: string; store: string | null; removed: boolean }> {
  return loadShoppingItems().map((i) => ({ name: i.name, store: i.store ?? null, removed: !!i.removed }));
}
