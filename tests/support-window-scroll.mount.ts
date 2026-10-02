/**
 * Test helper for `support-window-scroll.spec.ts` (2729ax, 2789). Mounts the
 * REAL support window with a thread longer than the screen — the newest card
 * then lies below the first screen, which is what the tester saw cut off.
 * Served and transformed by the Vite dev server like the other `*.mount.ts`;
 * it never goes into the production build.
 *
 * No session token is stored, so the window's own answer fetch returns at once
 * and nothing leaves the browser.
 */
import React from 'react';
import { createRoot } from 'react-dom/client';
import SupportWindowTab from '@/app/components/SupportWindowTab';
import { SUPPORT_TICKETS_EVENT, type SupportTicket } from '@/app/lib/support-tickets';
import i18n from '@/i18n/i18n';

export const HOST_ID = 'support-window-scroll-host';
const TICKETS = 'aregoland_support_tickets';

function ticketId(i: number): string {
  return i.toString(16).padStart(32, '0');
}

function ticket(i: number): SupportTicket {
  return { ticket: ticketId(i), text: `Frage ${i}\n${'Etwas länger erklärt. '.repeat(8)}`, sentAt: 1_790_000_000_000 + i };
}

function write(list: SupportTicket[]): void {
  localStorage.setItem(TICKETS, JSON.stringify(list));
  window.dispatchEvent(new CustomEvent(SUPPORT_TICKETS_EVENT));
}

export async function mountSupportWindow(count: number): Promise<void> {
  localStorage.removeItem('aregoland_session_token');
  localStorage.setItem(TICKETS, JSON.stringify(Array.from({ length: count }, (_, i) => ticket(i + 1))));
  await i18n.changeLanguage('de');
  // In the app the window opens long after the styles and fonts are in; here
  // the page has only just loaded and its stylesheet may still be on the way.
  // A late stylesheet or font re-wraps every card and moves the end the window
  // already scrolled to — that would measure the page's loading, not the
  // window. The same module the app imports; Vite injects it once.
  await import('@/styles/index.css');
  await document.fonts.ready;
  await new Promise(resolve => requestAnimationFrame(() => resolve(null)));

  for (const id of ['root', 'boot-splash']) {
    const el = document.getElementById(id);
    if (el) el.style.display = 'none';
  }
  document.getElementById(HOST_ID)?.remove();
  const host = document.createElement('div');
  host.id = HOST_ID;
  host.style.cssText = 'position:fixed;inset:0;display:flex;flex-direction:column;';
  document.body.appendChild(host);
  const nothing = () => {};
  createRoot(host).render(React.createElement(SupportWindowTab, {
    onBack: nothing, onOpenProfile: nothing, onOpenQRCode: nothing, onOpenSettings: nothing,
  }));
}

/** The answer to the newest question arrives (as `fetchSupportAnswers` stores it). */
export function answerArrives(text: string): void {
  const list = JSON.parse(localStorage.getItem(TICKETS) ?? '[]') as SupportTicket[];
  list[list.length - 1].answer = { text, video: null, section: null, answeredAt: Date.now() };
  write(list);
}

/** A new question went out and has its ticket (as `recordSupportTicket` stores it). */
export function questionSent(text: string): void {
  const list = JSON.parse(localStorage.getItem(TICKETS) ?? '[]') as SupportTicket[];
  write([...list, { ticket: ticketId(list.length + 1), text, sentAt: Date.now() }]);
}
