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
