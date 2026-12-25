/**
 * 4477vq — the small chat at the foot of a shared list (card 5 5.51), run by
 * `calendar.list-chat`: the real strip over a made-up conversation. Its way out is
 * caught at `window.dispatchEvent`, before the sending side hears of it (4477zn: a
 * listener cannot do that — on `window` Chromium calls listeners in the order they
 * were added, `capture` or not, and the app's sender stood first) and the own devices' mirror is held for
 * the one click, so nothing leaves this device; the conversation is cleared at the end.
 */

import { createElement } from 'react';
import { flushSync } from 'react-dom';
import i18n from '@/i18n/i18n';
import { ListsSection } from '@/app/components/DayView';
import MiniChat, { dispatchHistoryChanged } from '@/app/components/MiniChat';
import { deriveRoomId } from '@/app/auth/share';
import { clearHistory, loadHistory, saveHistory, setHistoryMirror, type StoredMessage } from '@/app/lib/chats';
import { probeRoot } from '@/app/lib/testmode/probe-root';

const ME = 'tm-listchat-me';
const PEER = 'tm-listchat-peer';
const LIST = 'tm-listchat-list';
const TITLE = 'Testlauf: Einkauf';
const SEND = 'aregoland-send-task-discussion';
const t = (k: string, o?: Record<string, unknown>) => i18n.t(k, o) as string;

export interface ListChatRun {
  empty(): void;
  shown(): void;
  older(): Promise<void>;
  folded(): Promise<void>;
  send(): void;
  several(): void;
  done(): void;
}

export function listChatRun(signal: AbortSignal): ListChatRun {
  const room = deriveRoomId(ME, PEER);
  const probe = probeRoot(signal, 'position:fixed;left:-10000px;top:0;width:360px');
  const { host } = probe;
  const sent: Array<Record<string, unknown>> = [];
  const dispatch = window.dispatchEvent;
  const catching = function (this: Window, e: Event): boolean {
    const detail = e.type === SEND ? (e as CustomEvent<Record<string, unknown>>).detail : null;
    if (detail?.peerDeviceId !== PEER) return dispatch.call(window, e);
    sent.push(detail);
    return true;
  };
  window.dispatchEvent = catching;
  let over = false;
  const done = () => {
    if (over) return;
    over = true;
    signal.removeEventListener('abort', done);
    probe.done();
    if (window.dispatchEvent === catching) window.dispatchEvent = dispatch;
    clearHistory(room);
  };
  signal.addEventListener('abort', done, { once: true });

  let drawn = 0;
  // `jump`: the way from a pill in the chat, drawn over the strip that stands.
  const draw = (several = false, jump?: { to: string | null; from: string; over?: () => void }) => flushSync(() => probe.root.render(createElement(MiniChat, {
    key: jump ? 'jump' : drawn++, containerId: LIST, containerTitle: TITLE, roomId: several ? null : room, peerDeviceId: several ? null : PEER,
    peerName: several ? null : 'Testlauf Gegenüber', myDeviceId: ME, myName: '', multiMemberReadOnly: several, onOpenChat: () => {},
    highlightMessageId: jump?.to ?? null, onHighlightConsumed: jump?.over, showFrom: jump?.from ?? null,
  })));
  const rows = () => [...host.querySelectorAll<HTMLElement>('[data-mini-chat-msg]')].map((el) => el.dataset.miniChatMsg).join();
  const says = (text: string) => (host.textContent ?? '').includes(text);
  const opens = () => [...host.querySelectorAll('button')].some((b) => (b.textContent ?? '').trim() === t('day.miniChatOpen'));
  const message = (id: string, list?: string): StoredMessage => ({
    id, text: `Testlauf ${id}`, sender: 'them', timestamp: '08:00', status: 'delivered',
    ...(list ? { type: 'task_discussion_marker', relatedTaskId: list, relatedTaskTitle: TITLE } : { type: 'text' }),
  });

  return {
    done,
    empty() {
      clearHistory(room);
      draw();
      if (!says(t('day.miniChatEmpty')) || rows()) throw new Error(`without a comment the strip shows: ${host.textContent}`);
      if (opens()) throw new Error('„Im Chat öffnen" stands without a comment');
    },
    shown() {
      const stored = [message('a', LIST), message('b', LIST), message('plain'), message('c', LIST), message('other', 'tm-listchat-other'), message('d', LIST)];
      if (!saveHistory(room, stored, { mirror: false }).holds('d')) throw new Error('the made-up conversation was not stored');
      draw();
      if (rows() !== 'b,c,d') throw new Error(`the strip shows ${rows() || 'nothing'} instead of b,c,d`);
      if (!says(t('day.miniChatHeader', { count: 4 }))) throw new Error(`it does not count four: ${host.textContent}`);
      if (!opens()) throw new Error('„Im Chat öffnen" is missing');
    },
    async older() {
      let scrolls = 0;
      const real = Element.prototype.scrollIntoView;
      Element.prototype.scrollIntoView = function (this: Element, ...a: Parameters<Element['scrollIntoView']>) {
        if (host.contains(this)) scrolls += 1; else real.apply(this, a);
      };
      const lit = () => [...host.querySelectorAll<HTMLElement>('[data-mini-chat-msg]')].filter((el) => el.classList.contains('bg-icon-cyan-soft')).map((el) => el.dataset.miniChatMsg).join();
      try {
        await new Promise<void>((resolve, reject) => {
          const late = setTimeout(() => reject(new Error('the tint does not end')), 6_000);
          draw(false, { to: 'a', from: 'a', over: () => { clearTimeout(late); resolve(); } });
          if (rows() !== 'a,b,c,d') reject(new Error(`the way to the first comment shows ${rows() || 'nothing'}`));
        });
        draw(false, { to: null, from: 'a' });
        // The tint goes with React's next drawing, not in the same moment.
        await new Promise((resolve) => setTimeout(resolve, 200));
        if (rows() !== 'a,b,c,d') throw new Error(`after the tint the strip shows ${rows()} — the comment one came for is gone`);
        if (lit()) throw new Error(`the tint stays on ${lit()}`);
        const before = scrolls;
        if (!saveHistory(room, [...loadHistory(room), message('e', LIST)], { mirror: false }).holds('e')) throw new Error('the new comment was not stored');
        flushSync(() => dispatchHistoryChanged(room));
        await new Promise((resolve) => setTimeout(resolve, 200));
        if (rows() !== 'a,b,c,d,e') throw new Error(`with a new comment the strip shows ${rows()}`);
        if (lit() || scrolls !== before) throw new Error('a new comment brings the tint or the scrolling back');
      } finally {
        Element.prototype.scrollIntoView = real;
      }
      draw();
      if (rows() !== 'c,d,e') throw new Error(`without a pill the strip shows ${rows()} instead of c,d,e`);
    },
    // 4477zo: „Listen" folded by the setting — the way from a pill opens it, and it stays open.
    async folded() {
      // The card opens with React's next drawing, not in the same moment.
      const section = async (openFor: string | null, key: string) => {
        flushSync(() => probe.root.render(createElement(ListsSection, {
          key, count: 1, defaultOpen: false, openFor, children: createElement('p', { 'data-list-chat-inside': '' }, TITLE),
        })));
        await new Promise((resolve) => setTimeout(resolve, 200));
      };
      const open = () => host.querySelector('button')?.getAttribute('aria-expanded') === 'true' && !!host.querySelector('[data-list-chat-inside]');
      try {
        await section(null, 'stands');
        if (open()) throw new Error('„Listen" stands open though the setting says closed');
        await section('a', 'stands');
        if (!open()) throw new Error('„Listen" stays folded on the way to a comment');
        await section(null, 'stands');
        if (!open()) throw new Error('„Listen" folds again when the tint is over');
        await section('a', 'fresh');
        if (!open()) throw new Error('a page opened by a pill shows „Listen" folded');
      } finally {
        draw();
      }
    },
    send() {
      const field = host.querySelector<HTMLInputElement>('input');
      const button = [...host.querySelectorAll('button')].find((b) => b.getAttribute('aria-label') === t('day.miniChatSend'));
      if (!field || !button) throw new Error('field or send button is missing');
      if (!button.disabled) throw new Error('an empty comment can be sent');
      flushSync(() => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, '  Testlauf Hallo ');
        field.dispatchEvent(new Event('input', { bubbles: true }));
      });
      const mirror = setHistoryMirror(null);
      try {
        flushSync(() => button.click());
      } finally {
        setHistoryMirror(mirror);
      }
      const last = loadHistory(room).at(-1);
      if (last?.text !== 'Testlauf Hallo' || last.sender !== 'me' || last.type !== 'task_discussion_marker' || last.relatedTaskId !== LIST || last.relatedTaskTitle !== TITLE) {
        throw new Error(`in the 1:1 chat stands ${JSON.stringify(last)}`);
      }
      if (last.status !== 'pending') throw new Error(`it says „${last.status}" before anything went out`);
      const out = sent[0];
      if (sent.length !== 1 || out.msgId !== last.id || out.relatedTaskId !== LIST || out.text !== last.text) throw new Error(`handed over: ${JSON.stringify(sent)}`);
      if (field.value) throw new Error('the field keeps the sent text');
      if (!rows().endsWith(last.id)) throw new Error('the comment does not stand in the strip');
    },
    several() {
      draw(true);
      if (!says(t('day.miniChatGroupPending'))) throw new Error('the hint for several members is missing');
      if (host.querySelector('input, button')) throw new Error('with several members it still takes a comment');
    },
  };
}
