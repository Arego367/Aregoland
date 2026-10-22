/**
 * Is THIS start the test mode — the device switched into the test world
 * through „Testumgebung starten" — and which role does it hold (3461ac,
 * card 0.1.79 „Band 0 on a test device")? The test mode decides, not the host:
 * a plain visit to dev.aregoland.eu is the playground, a device that came
 * through the switch is the test mode.
 *
 *   browser — the arrival fragment `testwelt=1` (test-world.ts) sets the mark
 *             once, in the test world's own storage;
 *   shell   — the shell's own world word (`get_world` = `test`).
 */

import { dropLocal, localKey, readLocal, writeLocal } from '@/app/lib/local-store';
import { isTestWorld, shellWorldNow, ARRIVAL_MARK, TEST_MODE_EVENT } from '@/app/lib/testmode/test-world';

const MODE_KEY = localKey('aregoland_testmodus', {
  stays: 'device',
  why: 'Ob dieses Gerät über den Schalter in die Testwelt kam (3461ac) — eine Eigenschaft dieses Geräts in seiner Testwelt, kein Datum eines Menschen.',
});
const ROLE_KEY = localKey('aregoland_testrolle', {
  stays: 'device',
  why: 'Die feste Testrolle dieses Geräts (3461a Punkt 3). Sie gehört zum Gerät; der Server hält sie ebenfalls, dieses Gerät kennt seine nur zum Anzeigen.',
});

export { TEST_MODE_EVENT };

function changed(): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(TEST_MODE_EVENT));
}

/**
 * At start, before the first paint: an arrival through the switch marks the
 * test mode. Also on a later `hashchange` (3564): the fragment typed into a tab
 * that already shows dev's page loads nothing, so the start never sees it.
 * True when this call marked it.
 */
export function noteArrival(hash: string = typeof location !== 'undefined' ? location.hash : ''): boolean {
  if (!isTestWorld()) return false;
  if (!new RegExp(`(?:^#?|&)${ARRIVAL_MARK}(?:&|$)`).test(hash)) return false;
  const first = readLocal(MODE_KEY) !== '1';
  writeLocal(MODE_KEY, '1');
  if (first) changed();
  return true;
}

export function isTestMode(): boolean {
  if (!isTestWorld()) return false;
  return shellWorldNow() === 'test' || readLocal(MODE_KEY) === '1';
}

export function heldRole(): string | null {
  return isTestMode() ? readLocal(ROLE_KEY) : null;
}

/**
 * 3489fg (Aras): a test device's calls run silent — microphone muted, the other
 * side not played. The scenarios check that a call connects, is taken or
 * declined and ends, never that something is heard; a test phone's speaker
 * fed back through the partner's microphone into a loud howl. Ringing stays.
 */
export function testCallsSilent(): boolean {
  return heldRole() !== null;
}

export function rememberRole(role: string): void {
  writeLocal(ROLE_KEY, role);
  changed();
}

/** 3461dz: the role the server no longer gave this device at start (for the role pick's notice). */
let lostRole: string | null = null;

export function roleLostAtStart(): string | null {
  return lostRole;
}

/** The server freed this device's role: forget it here, so the role pick comes again. */
export function forgetLostRole(role: string): void {
  lostRole = role;
  dropLocal(ROLE_KEY);
  changed();
}

/** Is the screen „Testlauf" open (Band 0 hides its „Testlauf ansehen" there)? */
let runScreenOpen = false;

export function isRunScreenOpen(): boolean {
  return runScreenOpen;
}

export function setRunScreenOpen(open: boolean): void {
  if (runScreenOpen === open) return;
  runScreenOpen = open;
  changed();
}

/** 3461ck: what the test data of this device came from — the copy of the real app, or a saved profile. */
export interface LoadedProfile {
  /** null = „Eigene Daten“, the copy from the real app. */
  name: string | null;
  at: number;
}

const LOADED_KEY = localKey('aregoland_testprofil_geladen', {
  stays: 'device',
  why: 'Welches Testprofil gerade auf diesem Testgerät liegt und seit wann (3461ck) — nur die Anzeige auf dem Testlauf-Bildschirm, nichts davon reist.',
});

export function loadedProfile(): LoadedProfile | null {
  try {
    const v = JSON.parse(readLocal(LOADED_KEY) ?? 'null') as LoadedProfile | null;
    return v && typeof v.at === 'number' ? v : null;
  } catch {
    return null;
  }
}

export function rememberLoaded(p: LoadedProfile): void {
  writeLocal(LOADED_KEY, JSON.stringify(p));
  changed();
}
