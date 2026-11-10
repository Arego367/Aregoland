/**
 * Test helper for `chat-jump-latest.spec.ts` (4220u). Served and transformed by
 * the Vite dev server like the other *.mount.ts helpers; never part of a build.
 */
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import ChatScreen from '@/app/components/ChatScreen';
import type { StoredMessage } from '@/app/lib/chats';
import i18n from '@/i18n/i18n';
import { whenCards } from '@/app/lib/core/app-core';

await whenCards();

let root: Root | null = null;

/** 4433e: how often the chat said the deep link was consumed. */
export let deepLinkConsumed = 0;

/**
 * A 1:1 chat with sixty kept messages, the last one „Neueste“. With `count`
 * longer (4433e: more than the window draws) and `deepLinkMessageId`, opened
 * the way the Menschen search opens it.
 */
export async function mountLongChat(count = 60, deepLinkMessageId?: string): Promise<void> {
  deepLinkConsumed = 0;
  await i18n.changeLanguage('de');
  root?.unmount();
  const { saveHistory } = await import('@/app/lib/chats');
  const t0 = Date.UTC(2026, 9, 17, 18, 0, 0);
  const history: StoredMessage[] = [];
  for (let i = 1; i <= count; i++) {
    history.push({
      id: `m${i}`, text: i === count ? 'Neueste' : `Nachricht ${i}`, sender: i % 2 ? 'them' : 'me',
      timestamp: new Date(t0 + i * 60_000).toISOString().slice(11, 16), at: t0 + i * 60_000, status: 'read', type: 'text',
    } as StoredMessage);
  }
  saveHistory('AC-TEST-1:AC-TEST-2', history);
  document.getElementById('jump-host')?.remove();
  const el = document.createElement('div');
  el.id = 'jump-host';
  el.style.cssText = 'position:fixed;inset:0;z-index:9999;display:flex;flex-direction:column;';
  document.body.appendChild(el);
  const noop = () => {};
  const asyncNoop = async () => false as const;
  root = createRoot(el);
  root.render(React.createElement(ChatScreen as never, {
    chatId: 'AC-TEST-1', chatName: 'Testkontakt', chatAvatar: '', isGroup: false,
    roomId: 'AC-TEST-1:AC-TEST-2', onBack: noop,
    p2pStatus: 'connected', p2pError: null,
    sendP2PMessage: asyncNoop, sendP2PFile: asyncNoop, sendP2PEdit: asyncNoop,
    sendP2PDelete: asyncNoop, sendP2PChatClear: asyncNoop,
    registerMessageHandler: noop, unregisterMessageHandler: noop,
    registerStatusHandler: noop, unregisterStatusHandler: noop,
    registerEditHandler: noop, unregisterEditHandler: noop,
    registerDeleteHandler: noop, unregisterDeleteHandler: noop,
    registerClearHandler: noop, unregisterClearHandler: noop,
    sendCallSignal: asyncNoop, connectCallRoom: asyncNoop,
    registerCallSignalHandler: noop, unregisterCallSignalHandler: noop,
    setActiveCallRooms: noop, getCallChannelSecurity: () => null,
    showToast: noop,
    ...(deepLinkMessageId ? { deepLinkMessageId, onDeepLinkConsumed: () => { deepLinkConsumed++; } } : {}),
  } as never));
  await new Promise((r) => setTimeout(r, 2000));
}

/** The message list (the scroll area that holds the bubbles). */
function area(): HTMLElement {
  const bubble = document.querySelector('#jump-host [data-msg-id="m1"]') as HTMLElement;
  let n: HTMLElement | null = bubble;
  while (n && !(n.scrollHeight > n.clientHeight + 10 && getComputedStyle(n).overflowY === 'auto')) n = n.parentElement;
  return n!;
}

/** How far the view stands above the bottom, in px. */
export function distanceFromBottom(): number {
  const a = area();
  return a.scrollHeight - a.scrollTop - a.clientHeight;
}

/** A scroll the browser makes by itself (anchoring, a layout shift) — no input of the person. */
export function browserScrollToTop(): void {
  area().scrollTop = 0;
}

/** The person scrolls up: their input first, then the scroll. */
export function personScrollsUp(): void {
  const a = area();
  a.dispatchEvent(new WheelEvent('wheel', { deltaY: -3000, bubbles: true }));
  a.scrollTop = 0;
}
