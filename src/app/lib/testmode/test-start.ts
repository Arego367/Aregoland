/**
 * The test mode's start (3653c, card 0.130), reached only through
 * `startTestApp` (lib/test-app.ts) — so only in the test app's bundle.
 *
 * Before the first paint: a test app's shell says its world (`get_world`), so
 * Band 0 knows the test mode at once; a browser member's arrival mark
 * `#testwelt=1` marks it in the test world's own storage, at start and when it
 * is typed into a tab that already shows dev's page (3564: no reload, no
 * start). The test mode gives the app its answers first (lib/test-app.ts).
 */

import { setTestHooks } from '@/app/lib/test-app';
import { initTestWorld, isTestWorld } from '@/app/lib/testmode/test-world';
import { isTestMode, noteArrival, testCallsSilent, TEST_MODE_EVENT } from '@/app/lib/testmode/test-mode-state';
import { startSetupDrive, wishFromHash } from '@/app/lib/testmode/setup-drive';
import { isMadeUpHouse, isServerlessTestHouse, isTestHouseName } from '@/app/lib/testmode/test-text';
import { hasChosenLanguage, setLanguage } from '@/i18n/i18n';
import { loadTestCoreRetrying } from '@/app/lib/testmode/testmode-core';
import { noteRenewal } from '@/app/lib/testmode/metrics';
import { installAwaySwitch } from '@/app/lib/testmode/away';

export async function startTestMode(): Promise<void> {
  // 6525f: before the app opens its first socket — the member-away check steps a device off (away.ts).
  installAwaySwitch();
  // 5272: a browser member opened again by its daily renewal says so in the fragment — read before it goes.
  noteRenewal(location.hash);
  // 3642bl: the test mode's rules run in the core's test module (only this
  // bundle carries it) — loaded before anything of the test mode asks them.
  // A failed load does not hold the start: the first question tries again and
  // a run that cannot ask says so (TestCoreNotReady in its start watch).
  // 4442: a lost first fetch is tried again before the first paint, and the
  // host shows nothing of the test mode until the module stands (TestModeHost).
  await loadTestCoreRetrying();
  setTestHooks({
    isTestMode,
    onTestModeChange: (fn) => {
      window.addEventListener(TEST_MODE_EVENT, fn);
      return () => window.removeEventListener(TEST_MODE_EVENT, fn);
    },
    callsSilent: testCallsSilent,
    houseStaysOpen: (spaceId, name) => {
      try { return !isServerlessTestHouse(spaceId) && (isMadeUpHouse(spaceId) || isTestHouseName(name)); } catch { return false; } // the test core is not loaded yet
    },
    isPartnerDevice: async (deviceId) => (await import('@/app/lib/testmode/peer')).isPartnerDevice(deviceId),
  });
  if (!isTestWorld()) return;
  // 3653ar: a test app started as `--einrichten <role>` sets itself up (setup-drive.ts) — read before the mark goes.
  startSetupDrive();
  const clearMark = () => {
    const wish = wishFromHash(location.hash) !== null;
    if (noteArrival(location.hash) || wish) history.replaceState(history.state, '', location.pathname + location.search);
  };
  window.addEventListener('hashchange', clearMark);
  await initTestWorld();
  clearMark();
  // 3653aw: a test device starts in German — its step files and its own setup
  // drive read German texts, and a fresh device in English stood at the
  // language choice (the list's own scroll box held „Deutsch" out of adb's
  // reach). Only in the test mode and only before any choice; a person on dev's
  // playground still chooses.
  if (isTestMode() && !hasChosenLanguage()) await setLanguage('de').catch(() => {});
}
