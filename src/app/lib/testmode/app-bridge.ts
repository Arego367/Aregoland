/**
 * What the scenarios between devices need from the running app (3461g): the
 * shared P2P line and the own identity. App.tsx hands them over while it runs;
 * a scenario that finds no bridge fails with that as its reason instead of
 * reaching into the app.
 */

import type { P2PManager } from '@/app/lib/p2p-manager';
import type { UserIdentity } from '@/app/auth/identity';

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

export interface TestBridge {
  manager: P2PManager;
  identity: UserIdentity;
  /** 3461bn: the call paths of App.tsx / ChatScreen. */
  calls: TestCalls;
}

/** App fires it when a call comes in (detail: the caller's chat id and the line's room), for the partner half. */
export const TEST_INCOMING_CALL_EVENT = 'aregoland-testmode-incoming-call';
/** The chat screen hangs up on it. */
export const TEST_HANGUP_EVENT = 'aregoland-testmode-hangup';

let bridge: TestBridge | null = null;

export function setTestBridge(b: TestBridge | null): void {
  bridge = b;
}

export function getTestBridge(): TestBridge {
  if (!bridge) throw new Error('the app is not ready (no P2P line, no identity)');
  return bridge;
}
