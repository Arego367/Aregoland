/**
 * The test world: Aregoland on dev, beside the real one (3461v; Aras 3461l:
 * the switch only changes the server, and nothing done there ever touches the
 * real world).
 *
 * In the browser the test world IS dev.aregoland.<tld> — its own origin, so
 * its own storage by construction: the real account and everything in it stay
 * where they are, and coming back finds them unchanged. The app shells
 * (Android, iOS, desktop) get the same separation from their own steps
 * (3461w/x/y); until then the switch is not offered there (`canSwitchHere`).
 *
 * dev.aregoland.com is not a way in: nginx sends its API to live's signaling
 * (deploy/nginx/aregoland.conf), so the test world from .com is dev.aregoland.eu.
 */

import { isPlaygroundHost } from '@/app/lib/playground-host';
import { isEmbeddedShell } from '@/app/lib/server-base';

export function isTestWorld(host: string = location.hostname): boolean {
  return isPlaygroundHost(host);
}

/** The other world's origin for this host: real → test, test → real. */
export function otherWorldOrigin(host: string): string {
  const tld = /\.aregoland\.(eu|de|com)$/.exec(host)?.[1] ?? 'eu';
  if (isPlaygroundHost(host)) return `https://app.aregoland.${tld === 'com' ? 'eu' : tld}`;
  return `https://dev.aregoland.${tld === 'de' ? 'de' : 'eu'}`;
}

/** Only where the worlds really are apart — today the browser and the PWA. */
export function canSwitchHere(): boolean {
  return !isEmbeddedShell();
}

function go(origin: string): void {
  location.assign(`${origin}/`);
}

/** Into the test world. The real data stay untouched on this device. */
export function enterTestWorld(): void {
  if (!canSwitchHere() || isTestWorld()) return;
  go(otherWorldOrigin(location.hostname));
}

/** Back to the real world, as it was left. */
export function leaveTestWorld(): void {
  if (!isTestWorld()) return;
  go(otherWorldOrigin(location.hostname));
}
