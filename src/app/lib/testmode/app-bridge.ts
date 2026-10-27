/**
 * What the scenarios between devices need from the running app (3461g): the
 * shared P2P line and the own identity. App.tsx hands them over while it runs;
 * a scenario that finds no bridge fails with that as its reason instead of
 * reaching into the app.
 */

import type { P2PManager } from '@/app/lib/p2p-manager';
import type { UserIdentity } from '@/app/auth/identity';
import { offerTestBridge, offeredTestBridge, type TestHouseCallNow } from '@/app/lib/test-app';

export interface TestCalls {
  /** Opens the chat with a contact and calls it. False when it is no contact. */
  start(peerId: string, type: 'audio' | 'video'): boolean;
  /** The incoming call's banner answer — what the person's tap does. */
  accept(): void;
  reject(): void;
  /** Hangs up the running call (the chat's own hang-up). */
  hangup(): void;
  /** 3483: does a call run on this device (ringing, being set up or talking)? */
  inCall(): boolean;
  /** 3489: is that call talking — its line stands, not just ringing or being set up? */
  talking(): boolean;
  /**
   * Leaves the chat again — a call to a peer whose chat is open runs inside the
   * chat screen without the banner, and the partner's half answers the banner.
   */
  leave(): void;
  /** 3489: the peer whose chat is open on this device, or null. */
  openChat(): string | null;
}

/** 3964: the house call of the house screen (SpacesScreen) — the one a person sees and works. */
export interface TestHouseCall {
  /** Opens the house on the house screen and joins its call (audio), as the call button does. */
  open(spaceId: string): void;
  /** The house screen's call: its house, state and error line; null when none is there. */
  now(): TestHouseCallNow | null;
  /** Hangs the house screen's call up. */
  leave(): void;
}

export interface TestBridge {
  manager: P2PManager;
  identity: UserIdentity;
  /** 3461bn: the call paths of App.tsx / ChatScreen. */
  calls: TestCalls;
  /** 3964: the house screen's call (house-partner.ts holds it for P152). */
  houseCall?: TestHouseCall;
}

export { TEST_HANGUP_EVENT, TEST_INCOMING_CALL_EVENT } from '@/app/lib/test-app';

/** 3658: the bridge lives in test-app.ts — App sets it there without loading this piece. */
export function setTestBridge(b: TestBridge | null): void {
  offerTestBridge(b);
}

export function getTestBridge(): TestBridge {
  const bridge = offeredTestBridge() as TestBridge | null;
  if (!bridge) throw new Error('the app is not ready (no P2P line, no identity)');
  return bridge;
}
