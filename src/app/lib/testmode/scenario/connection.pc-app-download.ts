import { desktopDownloadUrl, type DesktopPlatform } from '@/app/lib/desktop-download';
import { serverHttpBase } from '@/app/lib/server-base';
import { fetchUntilAnswered } from '@/app/lib/testmode/scenario-shared';
import { scenarioOf } from '@/app/lib/testmode/scenarios';

/**
 * 7208 (10.4): „Aregoland für Windows/Linux" in the storage wizard leads to a
 * file. The two addresses answered 404 — nothing stood behind them. Asked at
 * this device's own server world, without following: the file lies at another
 * origin and weighs up to 100 MB. A browser shows such an answer as
 * `opaqueredirect`, status 0; a 404 page or the app's own page is neither.
 */
async function leadsToFile(platform: DesktopPlatform, signal: AbortSignal): Promise<void> {
  const url = desktopDownloadUrl(platform, serverHttpBase());
  const res = await fetchUntilAnswered(url, new URL(url).pathname, { cache: 'no-store', redirect: 'manual' }, signal);
  const redirects = res.type === 'opaqueredirect' || res.status === 302;
  if (!redirects) throw new Error(`HTTP ${res.status} instead of a redirect to the file`);
}

export default scenarioOf({
  id: 'connection.pc-app-download',
  texts: {
    title: 'PC-App herunterladen',
    steps: {
      windows: 'Adresse für Windows führt zur Datei',
      linux: 'Adresse für Linux führt zur Datei',
    },
  },
  // Two reads, each with its three asks and the stall probe.
  timeoutMs: 60_000,
  async run(ctx) {
    await ctx.step('windows', () => leadsToFile('windows', ctx.signal));
    await ctx.step('linux', () => leadsToFile('linux', ctx.signal));
  },
});
