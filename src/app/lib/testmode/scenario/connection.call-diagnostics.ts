import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { getCallDiagnosticsText, isCallDiagnosticsEnabled, logCallDiag, setCallDiagnosticsEnabled } from '@/app/lib/call-diagnostics';
import { hasTauriAndroidShell, invokeNativePlugin, isMissingNativeCommand } from '@/app/lib/native/bridge';
import { probeMark } from '@/app/lib/diagnostics';
import { newNonce } from '@/app/lib/testmode/peer';

/**
 * 4998 (card 4.54): the call diagnostics switch on this device. The switch
 * round-trips; a line logged while it is on stands in the text, one logged
 * while it is off does not; on an Android phone the shell's own call store
 * (CallDiagStore) is empty right after the switch went off. Before switching,
 * the shell's lines are fetched into the recording, so the device keeps what
 * it had (switching on again sets the cut-off „ab jetzt"). The switch is put
 * back as it was; the lines it leaves are marked `testlauf`.
 */
export default scenarioOf({
  id: 'connection.call-diagnostics',
  timeoutMs: 20_000,
  async run(ctx) {
    const before = isCallDiagnosticsEnabled();
    // The shell hands its whole store over on every drain (event callNativeDiag).
    const drainNative = async (): Promise<unknown> => {
      let got: unknown = undefined;
      const take = (e: Event) => { got = (e as CustomEvent<{ entries?: unknown }>).detail?.entries; };
      window.addEventListener('aregolandnative:call-native-diag', take);
      try {
        await invokeNativePlugin<void>('drain_pending_call_events');
        for (let i = 0; i < 20 && got === undefined; i++) await new Promise((r) => setTimeout(r, 50));
      } finally {
        window.removeEventListener('aregolandnative:call-native-diag', take);
      }
      return got;
    };
    const android = hasTauriAndroidShell();
    // Keep what the shell holds: it lands in the recording before the switch moves.
    if (android) await drainNative().catch(() => undefined);
    try {
      await ctx.step('switch', async () => {
        setCallDiagnosticsEnabled(!before);
        if (isCallDiagnosticsEnabled() !== !before) throw new Error(`switched to ${!before}, it reads ${isCallDiagnosticsEnabled()}`);
        setCallDiagnosticsEnabled(before);
        if (isCallDiagnosticsEnabled() !== before) throw new Error('the switch did not come back as it was');
      });
      const since = probeMark();
      const on = newNonce();
      await ctx.step('line', async () => {
        setCallDiagnosticsEnabled(true);
        logCallDiag('testlauf', `nonce=${on}`);
        if (!getCallDiagnosticsText(since).includes(on)) throw new Error('a line logged while on is not in the text');
      });
      const off = newNonce();
      await ctx.step('off', async () => {
        setCallDiagnosticsEnabled(false);
        logCallDiag('testlauf', `nonce=${off}`);
        if (getCallDiagnosticsText(since).includes(off)) throw new Error('a line logged while off stands in the text');
      });
      if (!android) {
        ctx.skip('native', 'no Android shell — only it has its own call store');
        return;
      }
      await ctx.step('native', async () => {
        // The switch is off here (step off); say it to the shell and wait for its answer.
        try {
          await invokeNativePlugin<void>('set_call_diag', { on: false });
        } catch (err) {
          if (isMissingNativeCommand(err)) { ctx.skip('native', 'this shell has no set_call_diag yet (older build)'); return; }
          throw err;
        }
        const raw = await drainNative();
        if (raw === undefined) throw new Error('the shell sent no call store on drain');
        const entries = typeof raw === 'string' ? JSON.parse(raw) : raw;
        if (!Array.isArray(entries)) throw new Error('the shell sent no list');
        if (entries.length > 0) throw new Error(`the call store still holds ${entries.length} line(s) after the switch went off`);
      });
    } finally {
      setCallDiagnosticsEnabled(before);
    }
  },
});
