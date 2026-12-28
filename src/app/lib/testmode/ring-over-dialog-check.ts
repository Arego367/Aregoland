/**
 * 7134 (card 4 4.61, card 0 0.1.8): a call that rings while a window of the app
 * is open can be accepted and declined at once. The strip and the windows are
 * the app's own, the caller is made up; nothing rings, nothing is sent.
 */
import { createElement, useState } from 'react';
import { flushSync } from 'react-dom';
import i18n from '@/i18n/i18n';
import type { IncomingCallInfo } from '@/app/components/IncomingCallBanner';
import { BANNER_ROW_BOTTOM_VAR, bannerRowBottom, writeBannerRowBottom } from '@/app/lib/banner-row-inset';
import { probeRoot } from './probe-root';

const CALL: IncomingCallInfo = {
  roomId: 'testlauf-ring', chatId: 'testlauf-ring', chatName: 'Testlauf', chatAvatar: '', callType: 'audio',
  soundEnabled: false, vibrationEnabled: false,
};
const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export type OpenWindow = 'dialog' | 'warning' | 'menu';

/**
 * 7172: what lies above a lock starts at the top of the screen, also while a banner
 * stands under the lock; without a lock it starts below the banner. The lock is an
 * empty surface of the locks' own form, drawn and measured in one go: never seen.
 */
function checkTopUnderLock(signal: AbortSignal): void {
  const page = document.documentElement;
  const before = bannerRowBottom();
  const ownRow = page.style.getPropertyValue(BANNER_ROW_BOTTOM_VAR) !== '';
  const { host, done } = probeRoot(signal, 'visibility:hidden;pointer-events:none');
  const call = document.createElement('div');
  call.className = 'inset-visible';
  host.append(call);
  // A lock of the app itself already stands: then only the locked half can be read.
  const locked = !!document.querySelector('.inset-gate');
  try {
    if (!ownRow) writeBannerRowBottom(120);
    const pushed = Number.parseFloat(getComputedStyle(page).getPropertyValue('--vv-top')) || 0;
    const top = () => Math.round(call.getBoundingClientRect().top - pushed);
    if (!locked && top() <= 0) throw new Error('das Anruf-Fenster liegt über dem Hinweis oben');
    const lock = document.createElement('div');
    lock.className = 'inset-gate';
    host.append(lock);
    if (top() !== 0) throw new Error(`das Anruf-Fenster beginnt über der Sperre ${top()} px zu tief`);
    if (bannerRowBottom() !== 0) throw new Error('Menüs halten über der Sperre Platz für den verdeckten Hinweis frei');
  } finally {
    if (!ownRow) writeBannerRowBottom(before);
    done();
  }
}

/** Opens `kind`, lets the made-up call ring over it, and tries every button of the strip. */
export async function checkRingOver(kind: OpenWindow, signal: AbortSignal): Promise<void> {
  const [{ default: IncomingCallBanner }, { CenteredDialog, ConfirmDialog, DialogTitle }, { MenuSurface }] = await Promise.all([
    import('@/app/components/IncomingCallBanner'), import('@/app/components/ui/AppDialog'), import('@/app/components/ui/menu'),
  ]);
  if (kind === 'dialog') checkTopUnderLock(signal);
  const seen = { accepted: 0, rejected: 0, closed: 0 };
  let ring: (on: boolean) => void = () => {};
  const { host, root, done } = probeRoot(signal);
  const anchor = document.createElement('button');
  anchor.style.cssText = 'position:fixed;left:50%;top:60%;opacity:0.01';
  host.before(anchor);
  const close = () => { seen.closed++; };
  const Probe = () => {
    const [on, setOn] = useState(false);
    ring = setOn;
    return createElement('div', null,
      createElement(IncomingCallBanner, {
        incomingCall: on ? CALL : null, onAccept: () => { seen.accepted++; }, onReject: () => { seen.rejected++; }, onRejectWithMessage: () => {},
      }),
      kind === 'dialog' ? createElement(CenteredDialog, { open: true, onClose: close, children: [
        createElement(DialogTitle, { key: 't', children: 'Testlauf' }), createElement('button', { key: 'b', type: 'button' }, 'Testlauf'),
      ] }) : null,
      kind === 'warning' ? createElement(ConfirmDialog, { open: true, onOpenChange: close, onConfirm: () => {}, title: 'Testlauf', description: 'Testlauf', confirmLabel: 'Testlauf' }) : null,
      kind === 'menu' ? createElement(MenuSurface, { open: true, onClose: close, anchor, lockedItems: 'reachable', children: createElement('div', { role: 'menuitem', tabIndex: -1 }, 'Testlauf') }) : null,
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
  try {
    flushSync(() => root.render(createElement(Probe)));
    const open = () => document.querySelector<HTMLElement>('[role="dialog"][data-state="open"],[role="alertdialog"][data-state="open"],[role="menu"][data-state="open"]');
    await until('das Fenster geht nicht auf', () => !!open()?.contains(document.activeElement));
    flushSync(() => ring(true));
    const words = [i18n.t('call.rejectWithMessage'), i18n.t('common.reject'), i18n.t('common.accept')];
    const strip = (word: string) => [...document.querySelectorAll<HTMLElement>('[data-above-dialogs] button')].find((el) => el.getAttribute('aria-label') === word);
    for (const word of words) {
      // The strip slides in; then its button is what a finger hits.
      await until(`„${word}“ ist über dem offenen Fenster nicht zu treffen`, () => {
        const b = strip(word);
        if (!b) return false;
        const r = b.getBoundingClientRect();
        const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        return !!top && b.contains(top);
      });
      const b = strip(word)!;
      if (b.closest('[aria-hidden="true"],[inert]')) throw new Error(`„${word}“ ist für die Sprachausgabe ausgeblendet`);
      b.focus({ preventScroll: true });
      if (document.activeElement !== b) throw new Error(`die Tastatur erreicht „${word}“ nicht`);
    }
    if (kind !== 'menu') {
      // Tab leaves the strip into the window, and Shift+Tab leads from there back.
      const tab = (shiftKey: boolean) => document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey, bubbles: true, cancelable: true }));
      const buttons = [...document.querySelectorAll<HTMLElement>('[data-above-dialogs] button')];
      buttons[buttons.length - 1].focus({ preventScroll: true });
      tab(false);
      if (!open()?.contains(document.activeElement)) throw new Error('Tab führt vom Anruf-Streifen nicht ins Fenster');
      open()!.querySelector<HTMLElement>('button')!.focus({ preventScroll: true });
      tab(true);
      if (!document.activeElement?.closest('[data-above-dialogs]')) throw new Error('Tab führt aus dem Fenster nicht zum Anruf-Streifen');
    }
    strip(words[1])!.click();
    strip(words[2])!.click();
    if (seen.rejected !== 1 || seen.accepted !== 1) throw new Error('„Annehmen“ oder „Ablehnen“ tut über dem offenen Fenster nichts');
    if (seen.closed) throw new Error('der Tipp auf den Anruf-Streifen schließt das Fenster');
  } finally {
    done();
    anchor.remove();
  }
}
