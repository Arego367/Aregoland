/**
 * What the scenarios between devices need from the running app (3461g): the
 * shared P2P line and the own identity. App.tsx hands them over while it runs;
 * a scenario that finds no bridge fails with that as its reason instead of
 * reaching into the app.
 */

import type { P2PManager } from '@/app/lib/p2p-manager';
import type { UserIdentity } from '@/app/auth/identity';

export interface TestBridge {
  manager: P2PManager;
  identity: UserIdentity;
}

let bridge: TestBridge | null = null;

export function setTestBridge(b: TestBridge | null): void {
  bridge = b;
}

export function getTestBridge(): TestBridge {
  if (!bridge) throw new Error('the app is not ready (no P2P line, no identity)');
  return bridge;
}
