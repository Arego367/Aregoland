/**
 * Test helper for `support-new-request.spec.ts` (3372e). Lives under tests/,
 * served and transformed by the Vite dev server; not in the build.
 *
 * Mounts the REAL „Neues Anliegen" screen on its own, with a session token for
 * this run; what it hands back (onSent, onOpenChapter) is recorded on window.
 */
import React from 'react';
import { createRoot } from 'react-dom/client';
import SupportNewRequestTab from '@/app/components/SupportNewRequestTab';
import { setSessionToken } from '@/app/auth/session-token';
import { loadSupportTickets } from '@/app/lib/support-tickets';
import i18n from '@/i18n/i18n';
import { whenCards } from '@/app/lib/core/app-core';

// 3642bz: reports and support live in the core's cards module (card 0.134.5);
// the app opens Hilfe only once it stands — these mounts wait for it the same way.
await whenCards();

export const HOST_ID = 'support-new-host';

export async function mountNewRequest(): Promise<void> {
  await i18n.changeLanguage('de');
  setSessionToken('support-new-test');
  const w = window as unknown as { __sent: string[]; __chapters: string[] };
  w.__sent = [];
  w.__chapters = [];
  document.getElementById(HOST_ID)?.remove();
  const root = document.getElementById('root');
  if (root) root.style.display = 'none';
  const host = document.createElement('div');
  host.id = HOST_ID;
  host.style.cssText = 'position:fixed;inset:0;z-index:10;overflow:auto;';
  document.body.appendChild(host);
  const noop = () => {};
  createRoot(host).render(React.createElement(SupportNewRequestTab, {
    onBack: noop, onOpenProfile: noop, onOpenQRCode: noop, onOpenSettings: noop,
    onSent: (ticket: string) => { w.__sent.push(ticket); },
    onOpenChapter: (file: string) => { w.__chapters.push(file); },
  }));
  await new Promise((r) => setTimeout(r, 300));
}

/** The requests stored on this device: ticket and title line. */
export function storedTickets(): Array<{ ticket: string; text: string }> {
  return loadSupportTickets().map((x) => ({ ticket: x.ticket, text: x.text }));
}
