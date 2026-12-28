import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { getCallDiagnosticsText, isCallDiagnosticsEnabled, setCallDiagnosticsEnabled } from '@/app/lib/call-diagnostics';
import { nativeCallSourcesActive, hasTauriAndroidShell, invokeNativePlugin, isMissingNativeCommand } from '@/app/lib/native/bridge';
import { probeMark } from '@/app/lib/diagnostics';

/**
 * 5406p (card 4.138): the shell's call trail reaches the open page at once.
 * The 4.138 lines (`fcm:push` age/prio, `fcm:call-stale`, `fcm:cancel-other`)
 * are written by the FCM service and went to the page only on a drain (start,
 * back to visible) — with the app in front they never stood in „Anruf-Diagnose"
 * (5406i). Here the shell writes one line of its own (`notify_call_ended` →
 * `webview:call-ended`, outside a call it ends nothing) and the page must get
 * it handed over WITHOUT a drain, then show it in the trail as a native line.
 * The ttl and the stale drop need Google's push service and a phone kept
 * offline — that stays the live check of 5406c. Android shell only; skipped
 * while a call of this page runs. The switch is put back as it was.
 */
export default scenarioOf({
  id: 'calls.native-trail',
  texts: {
    title: 'Native Anruf-Diagnose erreicht die offene App',
    steps: {
      live: 'Zeile der Hülle kommt ohne Neustart an',
      trail: 'Zeile steht in der Anruf-Diagnose',
    },
  },
  timeoutMs: 20_000,
  async run(ctx) {
    const skipAll = (why: string) => { ctx.skip('live', why); ctx.skip('trail', why); };
    if (!hasTauriAndroidShell()) { skipAll('no Android shell — only it has its own call store'); return; }
    if (nativeCallSourcesActive()) { skipAll('a call runs on this device — its call state is not touched'); return; }
    const before = isCallDiagnosticsEnabled();
    let since = 0;
    let handed = false;
    const take = (e: Event) => {
      const raw = (e as CustomEvent<{ entries?: unknown }>).detail?.entries;
      try {
        const list = typeof raw === 'string' ? JSON.parse(raw) : raw;
        if (Array.isArray(list) && list.some((x) => x && x.ev === 'webview:call-ended' && typeof x.t === 'number' && x.t >= since)) handed = true;
      } catch { /* not a list — not ours */ }
    };
    try {
      setCallDiagnosticsEnabled(true);
      try {
        await invokeNativePlugin<void>('set_call_diag', { on: true });
      } catch (err) {
        if (isMissingNativeCommand(err)) { skipAll('this shell has no set_call_diag yet (older build)'); return; }
        throw err;
      }
      // The page counts as listening once its own drain ran (callJsReady).
      await invokeNativePlugin<void>('drain_pending_call_events');
      await new Promise((r) => setTimeout(r, 400));
      window.addEventListener('aregolandnative:call-native-diag', take);
      since = probeMark();
      await ctx.step('live', async () => {
        await invokeNativePlugin<void>('notify_call_ended');
        for (let i = 0; i < 30 && !handed; i++) await new Promise((r) => setTimeout(r, 100));
        if (!handed) throw new Error('the shell wrote webview:call-ended but handed nothing to the page within 3 s (without a drain) — an Android build before 5406j?');
      });
      await ctx.step('trail', async () => {
        const text = getCallDiagnosticsText(since);
        if (!text.includes('webview:call-ended')) throw new Error('the handed-over native line does not stand in the call trail');
      });
    } finally {
      window.removeEventListener('aregolandnative:call-native-diag', take);
      setCallDiagnosticsEnabled(before);
    }
  },
});
