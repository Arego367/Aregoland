/**
 * The test app's hand on its own screens (4433t, card 0.130 / 0.136).
 *
 * `connection.load-times` opens Menschen, Kreis, a chat and Spaces the way a
 * tap does, so the probe „Ladezeiten" measures what a person waits for. The
 * app's screens live in App.tsx; App hands its two ways in through
 * TestModeHost (`setTestNavigator`), and only while test mode runs. Nothing
 * here is reachable outside the test world.
 */

import { loadContacts } from '@/app/auth/contacts';
import { isPlaygroundHost } from '@/app/lib/playground-host';
import { TEST_APP } from '@/app/lib/test-app';

export type TestScreen = 'dashboard' | 'menschen' | 'kreis' | 'spaces';

export interface TestNavigator {
  /** Opens a screen as its tile does. */
  open(screen: TestScreen): void;
  /** Opens a chat of the chat list as a tap on its row does; false when there is no such chat. */
  openChat(chatId: string): boolean;
}

let current: TestNavigator | null = null;

export function setTestNavigator(nav: TestNavigator | null): void {
  current = nav;
  layReadoutHand(nav);
}

/**
 * 6304: the tester's readout of a browser member (devices/browser-roles.ps1
 * `read <role> [minutes] <AL-ID>`, through the laptop's loopback debug port)
 * opens the conversation with one contact first, so the screen text it reads
 * shows whether a sent text stands there. On dev only, in the test app's
 * bundle only, and only while test mode runs (the navigator stands) — beside
 * `__aregolandProbeText` (diagnostics.ts). It answers a short line; it names
 * no content, only whether the chat opened.
 */
function layReadoutHand(nav: TestNavigator | null): void {
  if (typeof window === 'undefined' || !TEST_APP || !isPlaygroundHost()) return;
  const w = window as unknown as { __aregolandOpenChat?: (alId: string) => string };
  if (!nav) { delete w.__aregolandOpenChat; return; }
  w.__aregolandOpenChat = (alId) => {
    const want = String(alId ?? '').trim().toUpperCase();
    if (!want) return 'no AL-ID given';
    const contact = loadContacts().find((c) => (c.alId ?? '').trim().toUpperCase() === want);
    if (!contact) return `no contact with ${want}`;
    // A 1:1 conversation of the page's own identity carries the contact's device id.
    return nav.openChat(contact.deviceId) ? `opened the chat with ${want}` : `no chat with ${want} yet`;
  };
}

/** The app's hand, or null when no test host stands (a scenario run by itself in a spec). */
export function testNavigator(): TestNavigator | null {
  return current;
}
