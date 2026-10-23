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

export async function startTestMode(): Promise<void> {
  setTestHooks({
    isTestMode,
    onTestModeChange: (fn) => {
      window.addEventListener(TEST_MODE_EVENT, fn);
      return () => window.removeEventListener(TEST_MODE_EVENT, fn);
    },
    callsSilent: testCallsSilent,
    isPartnerDevice: async (deviceId) => (await import('@/app/lib/testmode/peer')).isPartnerDevice(deviceId),
  });
  if (!isTestWorld()) return;
  const clearMark = () => {
    if (noteArrival(location.hash)) history.replaceState(history.state, '', location.pathname + location.search);
  };
  window.addEventListener('hashchange', clearMark);
  await initTestWorld();
  clearMark();
}
