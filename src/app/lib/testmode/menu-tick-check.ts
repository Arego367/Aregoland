/**
 * 7383 — a menu entry whose words flip to the opposite act carries no tick
 * (card 0 0.1.33), run by `connection.menu-tick` on the real own cloud, off the
 * page, with a made-up folder. The view mode in the same menu keeps its tick:
 * it proves that the check sees one where one stands.
 */

import { createElement as h } from 'react';
import { flushSync } from 'react-dom';
import i18n from '@/i18n/i18n';
import { button, lookFor, OWN_FOLDER, SCREEN } from '@/app/lib/testmode/cloud-trash-check';
import { probeRoot } from '@/app/lib/testmode/probe-root';

const t = (k: string, o?: Record<string, unknown>) => i18n.t(k, o) as string;

const entry = (words: string) => [...document.querySelectorAll<HTMLElement>('[role="menu"] [role="menuitem"]')].find((i) => i.textContent?.trim() === words);
const ticked = (item: HTMLElement) => !!item.querySelector('svg.lucide-check');

export async function checkMenuTicks(
  signal: AbortSignal,
  step: (name: 'bookmark' | 'filter' | 'view', fn: () => Promise<void>) => Promise<void>,
): Promise<void> {
  const until = lookFor(signal);
  const { default: CloudScreen } = await import('@/app/components/CloudScreen');
  const nothing = () => {};
  const { host, root, done } = probeRoot(signal, SCREEN);
  const folder = () => button(host, t('cloud.openFolder', { name: OWN_FOLDER }));
  const dots = () => button(host, t('cloud.entryMenu', { name: OWN_FOLDER }));
  // The list's rows have menus too; the head's is the first on the page.
  const head = () => host.querySelector<HTMLElement>('button[aria-haspopup="menu"]');

  /** Opens the menu behind `at` and gives its entry with these words. */
  const open = async (at: () => HTMLElement | null | undefined, words: string) => {
    await until('das vorige Menü bleibt offen', () => !document.querySelector('[role="menu"]'));
    const opener = await until('der Menü-Knopf fehlt', at);
    opener.focus({ preventScroll: true });
    opener.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    return until(`„${words}" fehlt im Menü`, () => entry(words));
  };
  /** Presses the entry that switches on, then wants the one that switches off, without a tick. */
  const flips = async (at: () => HTMLElement | null | undefined, on: string, off: string) => {
    const before = await open(at, on);
    if (ticked(before)) throw new Error(`„${on}" trägt ein Häkchen, obwohl es aus ist`);
    before.click();
    const after = await open(at, off);
    if (ticked(after)) throw new Error(`„${off}" trägt ein Häkchen`);
    after.click();
  };

  try {
    flushSync(() => root.render(h(CloudScreen, {
      onBack: nothing, onOpenProfile: nothing, onOpenQRCode: nothing, onOpenSettings: nothing, onOpenCloudSettings: nothing,
    })));
    await until('der Ordner steht nicht in der Wolke', folder);
    await step('bookmark', () => flips(dots, t('cloud.bookmarkModeEnable'), t('cloud.bookmarkModeDisable')));
    await until('das vorige Menü bleibt offen', () => !document.querySelector('[role="menu"]'));
    (await until('der Ordner steht nicht mehr in der Wolke', folder)).click();
    await until('der Ordner geht nicht auf', () => !folder());
    await step('filter', () => flips(head, t('cloud.filterDeletableReady'), t('cloud.filterDeletableReadyOff')));
    await step('view', async () => {
      const list = await open(head, t('cloud.gallery.modeList'));
      if (!ticked(list)) throw new Error('die gewählte Ansicht trägt kein Häkchen mehr');
    });
  } finally {
    done();
  }
}
