import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { hasTauriAndroidShell, invokeNativePlugin } from '@/app/lib/native/bridge';
import { lastWakeDelivery } from '@/app/lib/wake-marks';

/** Over the minute after which the WebView freezes a hidden page. */
const HIDDEN_MS = 66_000;
/** How long after the opening a request may take to be answered. */
const RUNS_WITHIN_MS = 7_000;

interface Tick { at: number; seen: string }
interface Probe { openAt: number; endAt: number; opened: boolean }

/**
 * 7285 (card 4 4.132): the wake window of the Android app. The shell tells the
 * WebView it is hidden, waits until the page is frozen, then opens the window
 * as a wake-up push does and hands in a message wake-up. `hides`: the WebView
 * follows the shell at all. `runs`: in the window timers run, a request begun in
 * it is answered and the wake handler ran. `unseen`: the page heard „hidden" the
 * whole time — no chat can be marked read. `back`: afterwards the app is visible
 * and heard so once. The app stays in front, nothing is sent. The whole way with
 * a real push and a Nest is the tester's check (P120).
 */
export default scenarioOf({
  id: 'connection.wake-window',
  texts: {
    title: 'Im Hintergrund holen, was wartet',
    steps: {
      hides: 'Die App gilt als verborgen',
      runs: 'Nach über einer Minute läuft die Seite für einen Weckruf wieder',
      unseen: 'Dabei gilt die App weiter als verborgen',
      back: 'Danach ist alles wie vorher',
    },
  },
  timeoutMs: 110_000,
  async run(ctx) {
    const all = ['hides', 'runs', 'unseen', 'back'];
    if (!hasTauriAndroidShell()) {
      for (const s of all) ctx.skip(s, 'only the Android app has a wake window');
      return;
    }
    const w = window as unknown as { __aregoWakeProbe?: Probe };
    delete w.__aregoWakeProbe;
    const probed = (): Probe | undefined => w.__aregoWakeProbe;
    const ticks: Tick[] = [];
    const heard: Tick[] = [];
    const answered: Array<{ from: number; to: number }> = [];
    let asking = false;
    const onChange = () => { heard.push({ at: Date.now(), seen: document.visibilityState }); };
    document.addEventListener('visibilitychange', onChange);
    const timer = setInterval(() => {
      const from = Date.now();
      ticks.push({ at: from, seen: document.visibilityState });
      if (asking) return;
      asking = true;
      void fetch('/favicon.ico', { cache: 'no-store' }).then(() => { answered.push({ from, to: Date.now() }); }, () => {}).finally(() => { asking = false; });
    }, 500);
    try {
      const began = Date.now();
      try {
        await invokeNativePlugin<void>('wake_window_probe', { hiddenMs: HIDDEN_MS });
      } catch {
        for (const s of all) ctx.skip(s, 'this Android app is older than the wake window');
        return;
      }
      await ctx.step('hides', async () => {
        const until = Date.now() + 5_000;
        while (document.visibilityState !== 'hidden' && Date.now() < until) await new Promise((r) => setTimeout(r, 100));
        if (document.visibilityState !== 'hidden') throw new Error('die WebView folgt der Hülle nicht: die Seite gilt weiter als sichtbar');
      });
      const until = began + HIDDEN_MS + 25_000;
      while (!probed() && Date.now() < until && !ctx.signal.aborted) await new Promise((r) => setTimeout(r, 250));
      const probe = probed();
      const inWindow = (t: number) => !!probe && t >= probe.openAt && t < probe.endAt;
      await ctx.step('runs', async () => {
        if (!probe) throw new Error('die Hülle meldete kein Ende des Weck-Fensters');
        if (!probe.opened) throw new Error('das Weck-Fenster ging nicht auf');
        if (!ticks.some((t) => inWindow(t.at))) throw new Error('im Weck-Fenster stand die Seite still');
        if (!answered.some((a) => inWindow(a.from) && a.to < probe.endAt && a.to - probe.openAt <= RUNS_WITHIN_MS)) throw new Error('im Weck-Fenster kam keine Antwort aus dem Netz an');
        const wake = lastWakeDelivery();
        if (!wake || !inWindow(wake.at)) throw new Error('der Weckruf erreichte die Seite nicht im Weck-Fenster');
      });
      await ctx.step('unseen', async () => {
        if (!probe) throw new Error('kein Weck-Fenster');
        const bad = [...ticks, ...heard].filter((t) => inWindow(t.at) && t.seen !== 'hidden');
        if (bad.length) throw new Error(`im Weck-Fenster galt die App ${bad.length} Mal als sichtbar`);
      });
      await ctx.step('back', async () => {
        await new Promise((r) => setTimeout(r, 1_000));
        if (document.visibilityState !== 'visible' || document.hidden) throw new Error('die App gilt danach weiter als verborgen');
        const seen = heard.filter((t) => t.seen === 'visible').length;
        if (seen !== 1) throw new Error(`„sichtbar" kam ${seen} Mal statt einmal an`);
      });
    } finally {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onChange);
    }
  },
});
