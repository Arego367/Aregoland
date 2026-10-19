/**
 * The test world: Aregoland on dev, beside the real one (3461v; Aras 3461l:
 * the switch only changes the server, and nothing done there ever touches the
 * real world).
 *
 * In the browser the test world IS dev.aregoland.<tld> — its own origin, so
 * its own storage by construction: the real account and everything in it stay
 * where they are, and coming back finds them unchanged. An app shell keeps the
 * worlds apart itself (Android 3461w, iOS 3461x, desktop 3461y): it answers
 * `get_world`, and `set_world` takes it into the other world — the page never
 * navigates there. A shell without the pair is not offered the switch
 * (`canSwitchHere`, after `initTestWorld`).
 *
 * dev.aregoland.com is not a way in: nginx sends its API to live's signaling
 * (deploy/nginx/aregoland.conf), so the test world from .com is dev.aregoland.eu.
 */

import { isPlaygroundHost } from '@/app/lib/playground-host';
import { isTauri } from '@/app/lib/tauri-bridge';

export function isTestWorld(host: string = location.hostname): boolean {
  return isPlaygroundHost(host);
}

/** The other world's origin for this host: real → test, test → real. */
export function otherWorldOrigin(host: string): string {
  const tld = /\.aregoland\.(eu|de|com)$/.exec(host)?.[1] ?? 'eu';
  if (isPlaygroundHost(host)) return `https://app.aregoland.${tld === 'com' ? 'eu' : tld}`;
  return `https://dev.aregoland.${tld === 'de' ? 'de' : 'eu'}`;
}

/** The shell's answer to `get_world`; null = no shell, or one without worlds. */
let shellWorld: 'live' | 'test' | null = null;

/** Once before the switch is offered: asks a shell whether it keeps worlds apart. */
export async function initTestWorld(): Promise<void> {
  if (!isTauri()) return;
  try {
    const { invoke } = await import('@tauri-apps/api/core');
    const w = await invoke<string>('get_world');
    shellWorld = w === 'live' || w === 'test' ? w : null;
  } catch {
    shellWorld = null; // an older shell: `command get_world not found`
  }
}

/** Only where the worlds really are apart: the browser, or a shell that keeps them apart. */
export function canSwitchHere(): boolean {
  if (!isTauri()) return true;
  return shellWorld !== null;
}

function go(origin: string): void {
  location.assign(`${origin}/`);
}

async function shellSetWorld(world: 'live' | 'test'): Promise<void> {
  const { invoke } = await import('@tauri-apps/api/core');
  await invoke('set_world', { world });
}

/** Into the test world. The real data stay untouched on this device. */
export async function enterTestWorld(): Promise<void> {
  if (!canSwitchHere() || isTestWorld()) return;
  if (isTauri()) return shellSetWorld('test');
  go(otherWorldOrigin(location.hostname));
}

/** Back to the real world, as it was left. */
export async function leaveTestWorld(): Promise<void> {
  if (!isTestWorld()) return;
  if (isTauri()) return shellSetWorld('live');
  go(otherWorldOrigin(location.hostname));
}
