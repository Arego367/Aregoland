import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { isTauri } from '@/app/lib/tauri-bridge';
import { mirrorStartStats } from '@/app/lib/native/storage-mirror';

/**
 * 3461cq: in an app shell, the test world's page reaches the shell's own app
 * store (the IPC through the test-world capability). Reports the boot
 * restore's failure text and the command's own error, so a refusal is read
 * in the KZ, not guessed. In the browser there is no shell store: green.
 */
export default scenarioOf({
  id: 'connection.native-store',
  texts: {
    title: 'Gerätespeicher der App',
    steps: {
      boot: 'Start ohne Rückholungs-Fehler',
      list: 'Speicher auflisten',
      write: 'Probe schreiben',
      read: 'Probe lesen',
    },
  },
  timeoutMs: 30_000,
  async run(ctx) {
    if (!isTauri()) return;
    await ctx.step('boot', async () => {
      const w = window as unknown as { __aregolandRestoreFailed?: boolean; __aregolandRestoreError?: string };
      if (w.__aregolandRestoreFailed) throw new Error(`Rückholung beim Start: ${w.__aregolandRestoreError ?? 'ohne Text'}`);
    });
    const { invoke } = await import('@tauri-apps/api/core');
    await ctx.step('list', () => invoke('app_storage_list', { prefix: '' }));
    const probe = `testlauf/probe-${Date.now()}`;
    await ctx.step('write', () => invoke('app_storage_write', { storageKey: probe, dataB64: btoa('ok'), append: false }));
    await ctx.step('read', async () => {
      const got = await invoke<string | null>('app_storage_read', { storageKey: probe, offset: 0, maxLen: 16 });
      await invoke('app_storage_delete', { storageKey: probe }).catch(() => {});
      if (got !== btoa('ok')) throw new Error(`gelesen: ${String(got)}`);
    });
    // 6437d: the mirror's start sweep writes only what is missing or changed.
    // Its counters go out as figures, green or red, so the device report shows them.
    const m = mirrorStartStats();
    if (!m.sweepDone) {
      ctx.skip('sweep', m.ledgerAtLoad < 0 ? 'mirror not running in this page' : 'start sweep not finished yet');
      return;
    }
    ctx.figures?.({
      ledgerAtLoad: m.ledgerAtLoad,
      sweepLive: m.sweepLive,
      sweepWritten: m.sweepWritten,
      ledgerWrites: m.ledgerWrites,
      ledgerAhead: m.ledgerAhead,
      ledgerQuiet: m.ledgerQuiet,
      restless: m.restless,
      pageMin: m.pageMin,
      ledgerHeldMs: m.ledgerHeldMs,
      sweepHeldMs: m.sweepHeldMs,
      ledgerNow: m.ledgerNow,
    });
    await ctx.step('sweep', async () => {
      // With a list read at start, the sweep rewrites what changed since — never most keys.
      if (m.ledgerAtLoad > 0 && m.sweepWritten * 2 > m.sweepLive) {
        throw new Error(`Start-Abgleich schrieb ${m.sweepWritten} von ${m.sweepLive} Schlüsseln, obwohl die Spiegel-Liste ${m.ledgerAtLoad} kannte`);
      }
      if (m.ledgerWrites === 0) throw new Error(`Spiegel-Liste nach dem Start-Abgleich nicht geschrieben (${m.sweepWritten} von ${m.sweepLive} geschrieben)`);
    });
  },
});
