import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { rewriteForBackend } from '@/app/lib/server-base';
import { loadLicences } from '@/app/lib/licences';
import { httpProbe } from '@/app/lib/testmode/virtual-accounts';
import { VIRTUAL_SERVER } from '@/app/lib/testmode/scenario-shared';

/**
 * 3640m (card 2.3.11): the „Lizenzen" page's list. The device loads the
 * `licences.json` of its own bundle — in a shell from the embedded bundle,
 * never the server (`rewriteForBackend` leaves the path local) — and it is
 * whole: Aregoland's Apache-2.0 under this bundle's commit, the core's crates
 * (vodozemac among them), the web packages (react among them), and every
 * licence text a row names is in it.
 */
declare const __BUILD_COMMIT__: string;

/**
 * 3671: a page the server serves (dev's test devices) fetches `/licences.json`
 * from the server too. When dev was deployed between the page's load and this
 * fetch, the list is the new build's — whole, only newer than the page; the
 * round's reload for new code (new-code.ts) runs it again on that build.
 */
async function serverMovedOn(listCommit: string, bundleCommit: string): Promise<boolean> {
  try {
    const r = await fetch('/version', { cache: 'no-store' });
    if (!r.ok) return false;
    const known = ((await r.json()) as { knownCommits?: unknown }).knownCommits;
    if (!Array.isArray(known)) return false;
    // knownCommits runs newest first: the list's build came after the page's.
    const listAt = known.indexOf(listCommit);
    const pageAt = known.indexOf(bundleCommit);
    // 3970: a page the server no longer remembers (more builds deployed since
    // than it keeps — the Linux test app's page stood 5 h on one commit) is
    // older than every one of them; the server never serves an older list.
    if (pageAt < 0) return known.length > 0;
    return listAt >= 0 && pageAt > listAt;
  } catch {
    return false;
  }
}

/**
 * 3918: a load that hung (the iPhone's whole web view stood still for one ask
 * on 26.10, the same minutes the privacy page and the root reads hung, and was
 * green on the next loop) is asked once more; a second hang names itself
 * together with a plain health GET, so a red tells a list fault from a device
 * whose whole HTTP line stood still.
 */
async function loadLicencesTwice(): Promise<Awaited<ReturnType<typeof loadLicences>>> {
  const hung = (e: unknown) => e instanceof Error && e.message.includes('blieb ohne Antwort');
  try {
    return await loadLicences();
  } catch (e: unknown) {
    if (!hung(e)) throw e;
  }
  try {
    return await loadLicences();
  } catch (e: unknown) {
    if (!hung(e)) throw e;
    throw new Error(`${(e as Error).message}, zweimal; ${await httpProbe(VIRTUAL_SERVER, 3_000)}`);
  }
}

export default scenarioOf({
  id: 'connection.licences',
  // 3918: two asks of LICENCES_WAIT_MS each and the stall probe.
  timeoutMs: 50_000,
  async run(ctx) {
    await ctx.step('local', async () => {
      const target = rewriteForBackend('/licences.json');
      if (target !== '/licences.json') throw new Error(`the list would come from ${target}, not from this bundle`);
    });
    const list = await ctx.step('list', async () => loadLicencesTwice());
    await ctx.step('whole', async () => {
      const commit = typeof __BUILD_COMMIT__ === 'string' ? __BUILD_COMMIT__ : '';
      if (/^[0-9a-f]{40}$/.test(commit) && list.commit !== commit && !(await serverMovedOn(list.commit, commit))) {
        throw new Error(`the list is of ${list.commit}, the bundle is ${commit}`);
      }
      if (list.own.license !== 'Apache-2.0' || !list.texts[list.own.text]) throw new Error('Aregoland\'s own licence is missing');
      if (!list.core.some((r) => r.name === 'vodozemac')) throw new Error('the core list lacks vodozemac');
      if (!list.web.some((r) => r.name === 'react')) throw new Error('the web list lacks react');
      const gaps = [...list.core, ...list.web].filter((r) => !r.files.length || r.files.some((f) => typeof list.texts[f.text] !== 'string'));
      if (gaps.length) throw new Error(`no licence text for ${gaps.slice(0, 5).map((r) => r.name).join(', ')}`);
    });
  },
});
