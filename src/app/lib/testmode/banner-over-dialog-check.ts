/**
 * 7136 (card 0 0.35, 0.1.79, 0.1.8): the banner row stands bright above every
 * open window of the app, so it works there with the first press, by finger,
 * keyboard and screen reader, and the window stays as it was. The row and the
 * windows are the app's own, the two states are made up; nothing is stored.
 */
import { createElement as h, Fragment, useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { probeRoot } from './probe-root';

const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const WORD = 'Testlauf';
const TYPED = 'getippt';

export type WindowOver = 'dialog' | 'stacked' | 'menu' | 'page' | 'away';

export async function checkBannerOver(kind: WindowOver, signal: AbortSignal): Promise<void> {
  const [{ default: BannerRow, BannerEntry }, { default: Button }, { CenteredDialog, DialogTitle, FullScreenDialog }, { MenuSurface }, { closeOpenLayers }] = await Promise.all([
    import('@/app/components/BannerRow'), import('@/app/components/Button'), import('@/app/components/ui/AppDialog'),
    import('@/app/components/ui/menu'), import('@/app/components/ui/overlay'),
  ]);
  const seen = { acted: 0, closed: 0 };
  // Drawn over the app's own row, in the same place, as high as the screen (the row's 40 % are of it).
  const { host, root, done } = probeRoot(signal, 'position:fixed;inset:0;z-index:45;display:flex;flex-direction:column;pointer-events:none;padding-top:env(safe-area-inset-top)');
  const anchor = document.createElement('button');
  anchor.style.cssText = 'position:fixed;left:50%;top:60%;opacity:0.01';
  host.before(anchor);
  const state = (id: 'listen-latch' | 'device-unlisted', act: () => void) => h(BannerEntry, {
    id, tone: 'warning', icon: null, title: WORD, actions: h(Button, { variant: 'secondary', size: 'sm', onClick: act }, WORD),
  });
  const inside = (): ReactNode[] => [h(DialogTitle, { key: 't', children: WORD }), h('input', { key: 'i', 'aria-label': WORD, defaultValue: '' })];
  const Probe = () => {
    const [open, setOpen] = useState(true);
    const onClose = () => { seen.closed++; setOpen(false); };
    const act = () => { seen.acted++; if (kind === 'away') closeOpenLayers(); };
    return h(Fragment, null,
      h(BannerRow, null, state('listen-latch', act), state('device-unlisted', act)),
      kind === 'page' ? h(FullScreenDialog, { open, onClose, title: WORD, children: inside()[1] }) : null,
      kind === 'dialog' || kind === 'stacked' || kind === 'away' ? h(CenteredDialog, { open, onClose, children: inside() }) : null,
      kind === 'stacked' ? h(CenteredDialog, { open, onClose, layer: 'stacked', children: inside() }) : null,
      kind === 'menu' ? h(MenuSurface, { open, onClose, anchor, lockedItems: 'reachable', children: h('div', { role: 'menuitem', tabIndex: -1 }, WORD) }) : null,
    );
  };
  const until = async (what: string, ok: () => boolean) => {
    const end = Date.now() + 8_000;
    while (!ok()) {
      if (Date.now() > end) throw new Error(what);
      await wait(100);
      signal.throwIfAborted();
    }
  };
  const windows = () => [...document.querySelectorAll<HTMLElement>('[role="dialog"][data-state="open"],[role="menu"][data-state="open"]')];
  const more = () => host.querySelector<HTMLElement>('[data-banner-more]');
  const action = () => host.querySelector<HTMLElement>('[data-banner-entry] button');
  /** What a finger does: the element at the button's middle gets the press. */
  const press = async (what: string, find: () => HTMLElement | null) => {
    let hit: Element | null = null;
    await until(`${what} ist über dem offenen Fenster nicht zu treffen`, () => {
      const b = find();
      if (!b) return false;
      const r = b.getBoundingClientRect();
      hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return !!hit && b.contains(hit);
    });
    if (find()!.closest('[aria-hidden="true"],[inert]')) throw new Error(`${what} ist für die Sprachausgabe ausgeblendet`);
    (hit as unknown as HTMLElement).click();
  };
  try {
    const count = kind === 'stacked' ? 2 : 1;
    const before = windows().length;
    flushSync(() => root.render(h(Probe)));
    await until('das Fenster geht nicht auf', () => windows().length === before + count && !!windows().at(-1)?.contains(document.activeElement));
    const top = windows().at(-1)!;
    const field = top.querySelector('input');
    if (field) field.value = TYPED;

    if (field) {
      // Tab leads from the row into the window, Shift+Tab from the window's first control to the row.
      const tab = (shiftKey: boolean) => document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey, bubbles: true, cancelable: true }));
      (top.querySelector<HTMLElement>('button') ?? field).focus({ preventScroll: true });
      tab(true);
      if (!document.activeElement?.closest('[data-banner-row]')) throw new Error('Tab führt aus dem Fenster nicht zur Hinweis-Zeile');
      const all = [...document.querySelectorAll<HTMLElement>('[data-above-dialogs] button')].filter((b) => !b.closest('[inert]') && b.getClientRects().length > 0);
      all[all.length - 1].focus({ preventScroll: true });
      tab(false);
      if (!top.contains(document.activeElement)) throw new Error('Tab führt von der Hinweis-Zeile nicht ins Fenster');
    }

    await press('Der Knopf der Hinweis-Zeile', action);
    if (seen.acted !== 1) throw new Error('der erste Tipp in der Hinweis-Zeile tut nichts');
    if (kind === 'away') {
      await until('das Fenster bleibt über dem neuen Bildschirm stehen', () => windows().length === before);
      return;
    }
    if (kind === 'menu') {
      await until('das Menü bleibt nach dem Tipp in die Hinweis-Zeile offen', () => windows().length === before);
    } else if (seen.closed) throw new Error('der Tipp in die Hinweis-Zeile schließt das Fenster');

    // „Noch 1 Hinweis" opens its list above everything and leads back to the same window.
    const under = windows().length;
    await press('„Noch 1 Hinweis“', more);
    await until('die Liste der Hinweise liegt nicht über dem offenen Fenster', () => {
      const list = windows().find((w) => w.querySelectorAll('[data-banner-entry]').length === 2);
      if (!list || windows().length !== under + 1) return false;
      const b = list.querySelector<HTMLElement>('[data-banner-entry] button')!;
      const r = b.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return !!hit && b.contains(hit) && list.contains(document.activeElement);
    });
    document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    await until('nach dem Schließen der Liste steht das Fenster nicht mehr da wie vorher', () => windows().length === under);
    await until('nach dem Schließen der Liste steht der Fokus nicht auf „Noch 1 Hinweis“', () => document.activeElement === more());
    if (field && (!field.isConnected || field.value !== TYPED)) throw new Error('was im Fenster getippt war, ist weg');
  } finally {
    done();
    anchor.remove();
    // The probe's row wrote the lower edge of the row; the app's own writes it again.
    window.dispatchEvent(new Event('resize'));
  }
}
