/**
 * 7165 (card 0 0.1.8, 0.1.33): when a window of the app closes, the keyboard and
 * the screen reader stand again where they were before it opened, not at the top
 * of the page. The windows are the app's own, their words are made up; nothing is
 * stored or sent.
 */
import { createElement as h, Fragment, useState } from 'react';
import { flushSync } from 'react-dom';
import { probeRoot } from './probe-root';

const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const WORD = 'Testlauf';

export type FocusFrom = 'dialog' | 'page' | 'warning' | 'menu' | 'nested' | 'field' | 'many';

/** 7195: kept with repeats, the places to return to would double with each of these. */
const MANY = 40;

export async function checkFocusReturn(kind: FocusFrom, signal: AbortSignal): Promise<void> {
  const [{ CenteredDialog, ConfirmDialog, DialogTitle, FullScreenDialog }, { MenuSurface }] = await Promise.all([
    import('@/app/components/ui/AppDialog'), import('@/app/components/ui/menu'),
  ]);
  const { host, root, done } = probeRoot(signal, 'position:fixed;left:50%;top:60%;opacity:0.01');
  let setWindow: (name: string) => void = () => {};
  const Probe = () => {
    const [open, setOpen] = useState('');
    setWindow = setOpen;
    const [anchor, setAnchor] = useState<HTMLElement | null>(null);
    const [over, setOver] = useState(false);
    const start = kind === 'menu' ? 'menu' : kind === 'page' ? 'page' : kind === 'warning' ? 'warning' : 'dialog';
    const close = () => setOpen('');
    return h(Fragment, null,
      h('input', { 'data-probe': 'field', 'aria-label': WORD, defaultValue: '' }),
      // The field keeps the focus when this button is pressed, as beside a message being typed.
      h('button', { type: 'button', 'data-probe': 'start', ref: setAnchor, onClick: () => setOpen(start) }, WORD),
      h(CenteredDialog, { open: open === 'dialog', onClose: close, children: [
        h(DialogTitle, { key: 't', children: WORD }),
        h('button', { key: 'b', type: 'button', 'data-probe': 'inside', onClick: () => setOver(true) }, WORD),
      ] }),
      h(FullScreenDialog, { open: open === 'page', onClose: close, title: WORD, children: h('button', { type: 'button' }, WORD) }),
      h(ConfirmDialog, { open: open === 'warning', onOpenChange: close, onConfirm: close, title: WORD, description: WORD, confirmLabel: WORD }),
      h(ConfirmDialog, { layer: 'stacked', open: over, onOpenChange: () => setOver(false), onConfirm: () => setOver(false), title: WORD, description: WORD, confirmLabel: WORD }),
      h(MenuSurface, { open: open === 'menu', onClose: close, anchor, lockedItems: 'reachable', children:
        h('div', { role: 'menuitem', tabIndex: -1, 'data-probe': 'item', onClick: () => setOpen('dialog') }, WORD) }),
    );
  };
  const until = async (what: string, ok: () => boolean) => {
    const end = Date.now() + 8_000;
    while (!ok()) {
      if (Date.now() > end) throw new Error(what);
      await wait(50);
      signal.throwIfAborted();
    }
  };
  const windows = (state = '') => [...document.querySelectorAll<HTMLElement>(['dialog', 'alertdialog', 'menu'].map((role) => `[role="${role}"]${state}`).join())];
  const probe = (name: string) => document.querySelector<HTMLElement>(`[data-probe="${name}"]`);
  const before = windows().length;
  const opened = (count: number) => until('das Fenster geht nicht auf', () => windows('[data-state="open"]').length === before + count && !!windows('[data-state="open"]').at(-1)?.contains(document.activeElement));
  const press = (name: string) => {
    const el = probe(name);
    if (!el) throw new Error('der Knopf zum Öffnen fehlt');
    if (name !== 'start' || kind !== 'field') el.focus({ preventScroll: true });
    el.click();
  };
  /** Closes the top window with Esc and waits until it is gone, its fade included. */
  const escape = async (left: number) => {
    document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    await until('das Fenster geht mit Esc nicht zu', () => windows().length === before + left);
    await wait(100);
  };
  const expect = (name: string, where: string) => {
    const at = document.activeElement;
    if (at !== probe(name)) throw new Error(`nach dem Schließen steht die Tastatur ${!at || at === document.body ? 'am Anfang der Seite' : 'woanders'} statt ${where}`);
  };
  try {
    flushSync(() => root.render(h(Probe)));
    await until('die Probe wird nicht gezeichnet', () => !!probe('start') && host.isConnected);
    if (kind === 'many') {
      // All before the next picture: no window has given the focus back when the next one opens.
      for (let i = 0; i < MANY; i++) {
        flushSync(() => press('start'));
        flushSync(() => setWindow(''));
      }
      await until('die Fenster gehen nicht zu', () => windows().length === before);
      await wait(100);
      expect('start', 'auf dem Knopf, der sie geöffnet hat');
      return;
    }
    if (kind === 'field') probe('field')!.focus({ preventScroll: true });
    press('start');
    await opened(1);
    if (kind === 'menu') {
      press('item');
      await until('der Eintrag öffnet kein Fenster', () => !!windows('[data-state="open"]').at(-1)?.contains(probe('inside')) && probe('inside') === document.activeElement);
    }
    if (kind === 'nested') {
      press('inside');
      await opened(2);
      await escape(1);
      expect('inside', 'auf dem Knopf im Fenster darunter');
    }
    await escape(0);
    // On a touch screen the field would bring the keyboard up again: there the pressed button takes the focus.
    if (kind === 'field' && !window.matchMedia('(pointer: coarse)').matches) expect('field', 'im Textfeld');
    else expect('start', 'auf dem Knopf, der es geöffnet hat');
  } finally {
    done();
  }
}
