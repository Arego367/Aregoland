import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { isCallDiagnosticsEnabled, setCallDiagnosticsEnabled } from '@/app/lib/call-diagnostics';
import { nativeCallSourcesActive, hasTauriAndroidShell, invokeNativePlugin, isMissingNativeCommand } from '@/app/lib/native/bridge';

/**
 * 6216g (card 2 2.4.11, checklist P321): one call rings once. Aras heard calls
 * ring as if they came twice: over the lock screen the shell's call
 * notification rang with its channel sound while the opened app's banner
 * started the in-app ringtone — the same tone twice, a moment apart. The fix
 * sits in the shell (one source of sound): the in-app ringtone silences a
 * standing call notification, and a notification posted while it runs comes
 * silent. A device cannot call itself and a test device cannot lock its own
 * screen, so the shell's probe (`call_ring_probe`, CallRingProbe.kt) drives
 * exactly these two pieces for a made-up room, in both orders, and answers the
 * channel the notification stands on. `trail`: the hand-over wrote
 * `ring:one-source` (and the probe's `probe:notif-show`) into the call trail.
 * Whether it really SOUNDS once stays a person's ear (6216h). Android shell
 * only; a real ringing call is never touched (the probe answers busy). The
 * device stays quiet: its ring volume is held at 0 by the device script.
 */
type RingProbe = { foreignEnds?: boolean; busy?: boolean; ringing?: boolean; notice?: boolean; channel?: string | null; room?: string | null; error?: string; ringError?: string | null; ringtone?: boolean };

const ONE_RING_SILENT_CHANNEL = 'aregoland_calls_silent';

export default scenarioOf({
  id: 'calls.one-ring',
  texts: {
    title: 'Ein Anruf klingelt nur einmal',
    steps: {
      'notice-first': 'Anrufmeldung zuerst, dann App-Klingelton: Meldung wird still',
      'ring-first': 'App-Klingelton zuerst, dann Anrufmeldung: Meldung kommt still',
      trail: 'Übergabe steht in der Anruf-Diagnose',
    },
  },
  timeoutMs: 30_000,
  async run(ctx) {
    const steps = ['notice-first', 'cancel-foreign', 'ring-first', 'trail'] as const;
    const skipAll = (why: string) => { for (const s of steps) ctx.skip(s, why); };
    if (!hasTauriAndroidShell()) { skipAll('no Android shell — the call notification and the device ringtone are the shell’s'); return; }
    if (nativeCallSourcesActive()) { skipAll('a call runs on this device — its ring is not touched'); return; }
    const probe = async (step: string): Promise<RingProbe> => {
      const raw = await invokeNativePlugin<string>('call_ring_probe', { step });
      return (typeof raw === 'string' ? JSON.parse(raw) : raw) as RingProbe;
    };
    const settle = (ms: number) => new Promise((r) => setTimeout(r, ms));
    const before = isCallDiagnosticsEnabled();
    const lines: string[] = [];
    let since = 0;
    const take = (e: Event) => {
      const raw = (e as CustomEvent<{ entries?: unknown }>).detail?.entries;
      try {
        const list = typeof raw === 'string' ? JSON.parse(raw) : raw;
        if (Array.isArray(list)) for (const x of list) if (x && typeof x.ev === 'string' && typeof x.t === 'number' && x.t >= since) lines.push(`${x.ev} ${x.d ?? ''}`);
      } catch { /* not a list — not ours */ }
    };
    try {
      try {
        const first = await probe('state');
        if (first.busy) { skipAll('a call rings on this device — the probe leaves it alone'); return; }
        // 6478: a phone whose ringtone is „None" rings no call — the person's
        // choice, the same for the call notification and the app; no sound to hand over.
        if (first.ringtone === false) { skipAll('this phone has no ringtone chosen („None") — calls stay silent by the person’s choice, there is no sound to hand over'); return; }
      } catch (err) {
        if (isMissingNativeCommand(err)) { skipAll('this shell has no call_ring_probe yet (build before 6216g)'); return; }
        throw err;
      }
      setCallDiagnosticsEnabled(true);
      await invokeNativePlugin<void>('set_call_diag', { on: true });
      await invokeNativePlugin<void>('drain_pending_call_events');
      await settle(400);
      window.addEventListener('aregolandnative:call-native-diag', take);
      since = Date.now();
      const said = (s: RingProbe) => `notice=${s.notice} channel=${s.channel} ringing=${s.ringing}${s.ringError ? ` ringError=${s.ringError}` : ''}${s.error ? ` error=${s.error}` : ''}`;

      await ctx.step('notice-first', async () => {
        const shown = await probe('notice');
        if (shown.busy) throw new Error('a real call began ringing — probe stopped');
        await settle(300);
        const posted = await probe('state');
        if (!posted.notice) throw new Error(`the call notification did not stand (${said(posted)}) — notifications off for the app?`);
        if (posted.channel === ONE_RING_SILENT_CHANNEL) throw new Error(`the call notification came silent before any in-app ring (${said(posted)}) — quiet hours on?`);
        const rang = await probe('ring');
        await settle(500);
        const now = await probe('state');
        if (!rang.ringing && !now.ringing) throw new Error(`the in-app ringtone did not start (${said(now)})`);
        if (!now.notice) throw new Error(`the call notification went away when the in-app ringtone started (${said(now)}) — it must stay, only silent`);
        if (now.channel !== ONE_RING_SILENT_CHANNEL) throw new Error(`two rings: the call notification still sounds on ${now.channel} while the in-app ringtone rings (${said(now)})`);
        await probe('end');
      });

      // 6751 (card 4.138, P462): a cancel of another call, or one without a
      // room, leaves the ring; a ring without a room does not replace it.
      await settle(300);
      await probe('notice');
      const foreign = await probe('cancel-foreign');
      if (foreign.error) {
        ctx.skip('cancel-foreign', `this shell cannot ask it yet (build before 6751): ${foreign.error}`);
      } else {
        await ctx.step('cancel-foreign', async () => {
          if (foreign.busy) throw new Error('a real call began ringing — probe stopped');
          await settle(300);
          const now = await probe('state');
          if (foreign.foreignEnds !== false) throw new Error('a cancel of another call would end this ring');
          if (now.room !== 'testlauf-one-ring') throw new Error(`a ring without a room replaced the ringing call (room=${now.room})`);
          if (!now.notice) throw new Error(`the call notification went away (${said(now)})`);
        });
      }
      await probe('end');

      await ctx.step('ring-first', async () => {
        await settle(300);
        const rang = await probe('ring');
        if (!rang.ringing) throw new Error(`the in-app ringtone did not start (${said(rang)})`);
        await probe('notice');
        await settle(300);
        const now = await probe('state');
        if (!now.notice) throw new Error(`the call notification did not stand (${said(now)})`);
        if (now.channel !== ONE_RING_SILENT_CHANNEL) throw new Error(`two rings: a call notification posted while the in-app ringtone rings sounds on ${now.channel} (${said(now)})`);
        await probe('end');
      });

      await ctx.step('trail', async () => {
        for (let i = 0; i < 30 && !lines.some((l) => l.startsWith('ring:one-source')); i++) await settle(100);
        const text = lines.join(' | ');
        if (!lines.some((l) => l.startsWith('probe:notif-show'))) throw new Error(`no probe:notif-show line reached the page (${text || 'nothing'})`);
        if (!lines.some((l) => l.startsWith('ring:one-source'))) throw new Error(`no ring:one-source line — the hand-over to the in-app ringtone was not written (${text || 'nothing'})`);
        ctx.figures?.({ trailLines: lines.length });
      });
    } finally {
      window.removeEventListener('aregolandnative:call-native-diag', take);
      await probe('end').catch(() => undefined);
      setCallDiagnosticsEnabled(before);
      await invokeNativePlugin<void>('set_call_diag', { on: before }).catch(() => undefined);
    }
  },
});
