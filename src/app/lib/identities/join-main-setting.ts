/**
 * 3301 (U1): „Häusern immer mit meinem Hauptprofil beitreten".
 *
 * The person's own choice, so it travels to all their devices in a value pot
 * (`setting_join_always_main`, registered in `settings-sync.ts`) and is set on
 * the profile page (Mein Profil → „Deine Profile"). The join dialog reads it
 * (3301 U3): on, it asks nothing and joins as the main profile; off, it offers
 * „Hauptprofil verwenden" and the choice of a profile. Never set = off.
 */

import { localKey, readLocal, writeLocal } from '@/app/lib/local-store';

const JOIN_ALWAYS_MAIN_KEY = localKey('aregoland_join_always_main', { travels: 'pot', pot: 'setting_join_always_main' });

export const JOIN_ALWAYS_MAIN_CHANGED_EVENT = 'aregoland-join-always-main-changed';

/** Change stamp of the value pot. */
export const JOIN_ALWAYS_MAIN_SYNC_AT_KEY = localKey('aregoland_app_setting_at_join_always_main', {
  stays: 'transport',
  why: 'Änderungs-Stempel dieses Wert-Topfs; der Wert reist, der Stempel ist Buchhaltung des Verteilers auf diesem Gerät.',
});

/** The choice as it lies here — `null`: never set on this device. */
export function readJoinAlwaysMainSetting(): boolean | null {
  const raw = readLocal(JOIN_ALWAYS_MAIN_KEY);
  return raw === '1' ? true : raw === '0' ? false : null;
}

/** On = every Haus is joined as the main profile without asking. */
export function loadJoinAlwaysMain(): boolean {
  return readJoinAlwaysMainSetting() === true;
}

/** `false` when the store did not take it. */
export function setJoinAlwaysMain(on: boolean): boolean {
  if (!writeLocal(JOIN_ALWAYS_MAIN_KEY, on ? '1' : '0')) return false;
  try { window.dispatchEvent(new Event(JOIN_ALWAYS_MAIN_CHANGED_EVENT)); } catch { /* no window */ }
  return true;
}

/** Receiving side of the pot: the last one set wins (a plain preference, no safer side). */
export function internalApplyJoinAlwaysMain(value: unknown): void {
  if (typeof value !== 'boolean') return;
  if (readJoinAlwaysMainSetting() !== value) setJoinAlwaysMain(value);
}
