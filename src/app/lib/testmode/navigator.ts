/**
 * The test app's hand on its own screens (4433t, card 0.130 / 0.136).
 *
 * `connection.load-times` opens Menschen, Kreis, a chat and Spaces the way a
 * tap does, so the probe „Ladezeiten" measures what a person waits for. The
 * app's screens live in App.tsx; App hands its two ways in through
 * TestModeHost (`setTestNavigator`), and only while test mode runs. Nothing
 * here is reachable outside the test world.
 */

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
}

/** The app's hand, or null when no test host stands (a scenario run by itself in a spec). */
export function testNavigator(): TestNavigator | null {
  return current;
}
