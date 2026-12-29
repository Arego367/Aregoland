/**
 * 7204 — a key pressed on a control inside a row acts there alone (card 0
 * 0.1.33), run by `connection.row-menu-keys` on the real screens, off the page:
 * the own cloud with a made-up folder, and the allowed contacts of a time block
 * with a made-up person. Nothing is renamed, saved or sent.
 *
 * A made-up key press does not click a button by itself, as a real one would.
 * Where the browser does the click, the check asks that nobody took the key away.
 */

import { createElement as h, useState } from 'react';
import { flushSync } from 'react-dom';
import i18n from '@/i18n/i18n';
import { button, lookFor, OWN_FOLDER, SCREEN } from '@/app/lib/testmode/cloud-trash-check';
import { probeRoot } from '@/app/lib/testmode/probe-root';

const t = (k: string, o?: Record<string, unknown>) => i18n.t(k, o) as string;

/** Presses a key on the element; false when somebody took it. */
function press(el: HTMLElement, key: string): boolean {
  el.focus({ preventScroll: true });
  return el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
}

/** Enter on the folder's ⋮ opens the menu, Enter on „Umbenennen" the dialog; the folder stays shut both times. */
export async function checkCloudRowMenu(
  signal: AbortSignal,
  step: (name: 'button' | 'item', fn: () => Promise<void>) => Promise<void>,
): Promise<void> {
  const until = lookFor(signal);
  const { default: CloudScreen } = await import('@/app/components/CloudScreen');
  const nothing = () => {};
  const { host, root, done } = probeRoot(signal, SCREEN);
  const folder = () => button(host, t('cloud.openFolder', { name: OWN_FOLDER }));
  const dots = () => [...(folder()?.closest('li')?.querySelectorAll<HTMLElement>('button') ?? [])].find((b) => b.getAttribute('aria-haspopup') === 'menu');
  const item = () => [...document.querySelectorAll<HTMLElement>('[role="menu"] [role="menuitem"]')].find((i) => i.textContent?.trim() === t('cloud.rename'));
  const dialog = () => [...document.querySelectorAll<HTMLElement>('[role="dialog"][data-state="open"]')].find((d) => d.querySelector('input')?.value === OWN_FOLDER);
  /** The folder opens within a picture or two; its row is gone then. */
  const stillShut = async (after: string) => {
    await new Promise((r) => setTimeout(r, 400));
    signal.throwIfAborted();
    if (!folder()) throw new Error(`${after} geht auch der Ordner auf`);
  };
  try {
    flushSync(() => root.render(h(CloudScreen, {
      onBack: nothing, onOpenProfile: nothing, onOpenQRCode: nothing, onOpenSettings: nothing, onOpenCloudSettings: nothing,
    })));
    await step('button', async () => {
      // Once chosen, the row is the one Enter on the list would open.
      const list = await until('der Ordner steht nicht in der Wolke', () => folder()?.closest<HTMLElement>('[role="listbox"]'));
      const row = folder()!.closest('li')!;
      for (let i = list.querySelectorAll('[role="option"]').length; i > 0 && row.getAttribute('aria-selected') !== 'true'; i--) flushSync(() => { press(list, 'ArrowDown'); });
      if (row.getAttribute('aria-selected') !== 'true') throw new Error('mit den Pfeiltasten lässt sich der Ordner nicht wählen');
      flushSync(() => { press(dots()!, 'Enter'); });
      await until('Enter auf dem Menü-Knopf öffnet das Menü nicht', item);
      await stillShut('mit Enter auf dem Menü-Knopf');
    });
    await step('item', async () => {
      flushSync(() => { press(item()!, 'Enter'); });
      const open = await until('Enter auf „Umbenennen" öffnet das Fenster nicht', dialog);
      await stillShut('mit Enter auf „Umbenennen"');
      press(open.querySelector('input')!, 'Escape');
      await until('das Fenster geht mit Esc nicht zu', () => !dialog());
    });
  } finally {
    done();
  }
}

/** Enter and Space on a chosen person's cross stay the cross's own; on the field itself they open the list. */
export async function checkRemoveInField(signal: AbortSignal): Promise<void> {
  const until = lookFor(signal);
  const { DndSettingsForm } = await import('@/app/components/TimeBlockEditor');
  type Dnd = Parameters<typeof DndSettingsForm>[0]['dnd'];
  const Probe = () => {
    const [dnd, setDnd] = useState<Dnd>({ enabled: true, notificationMode: 'silent', allowedContacts: ['testlauf-person'] } as Dnd);
    return h(DndSettingsForm, { dnd, onChange: setDnd });
  };
  const { host, root, done } = probeRoot(signal, SCREEN);
  try {
    flushSync(() => root.render(h(Probe)));
    const field = await until('das Feld der erlaubten Kontakte fehlt', () => host.querySelector<HTMLElement>('[role="button"][aria-expanded]'));
    const isOpen = () => field.getAttribute('aria-expanded') === 'true';
    const cross = field.querySelector<HTMLElement>('button');
    if (!cross) throw new Error('das Kreuz am gewählten Kontakt fehlt');
    for (const [key, name] of [['Enter', 'Enter'], [' ', 'Leertaste']] as const) {
      let kept = false;
      flushSync(() => { kept = press(cross, key); });
      if (isOpen()) throw new Error(`${name} auf dem Kreuz öffnet die Liste`);
      if (!kept) throw new Error(`${name} kommt beim Kreuz nicht an`);
    }
    flushSync(() => { press(field, 'Enter'); });
    if (!isOpen()) throw new Error('Enter auf dem Feld öffnet die Liste nicht');
  } finally {
    done();
  }
}
