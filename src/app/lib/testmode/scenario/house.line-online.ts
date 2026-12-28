import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { keepSocketOpen, SERVER_BACK_EVENT, wakeOnEvents } from '@/app/lib/persistent-socket';
import { erzeugeWiederverbindePlan } from '@/app/lib/reconnect-plan';

/**
 * 6580 (card 6.129/6.130): a house line that waited out a long pause while the
 * network was gone is built again at once when the network comes back. Played
 * on `keepSocketOpen` itself with made-up lines (an EventTarget that only knows
 * `close`), a virtual clock and the beat pinned (random 1), so nothing is sent:
 *  - `grow`: six lines that die at once (offline) — the pending pause is 96 s;
 *  - `online`: „online" with that pause pending → built at once, and a line
 *    dying again waits the base 3 s (the beat starts over);
 *  - `refused`: lines the join gate refuses after that keep doubling;
 *  - `visible`: the page turning visible with a pause pending → built at once,
 *    the beat kept (6 s after 3 s);
 *  - `standing`: a standing line is not touched by „online";
 *  - `window`: the default hook's wiring (`wakeOnEvents` on a private pair of
 *    targets, so the page's other lines are not woken): `online` and
 *    `visibilitychange` to visible and the main line's „server back" (6832)
 *    pull a pending pause forward, hidden does not, and after `close()` nothing does.
 * The real offline on a device (the house warning gone ~15 s after the network
 * is back) is the checklist's point on card 6.129.
 */
export default scenarioOf({
  id: 'house.line-online',
  texts: {
    title: 'Eine Hausleitung baut sich sofort neu, wenn das Netz zurück ist',
    steps: {
      grow: 'Ohne Netz wächst die Pause bis 96 Sekunden',
      online: 'Mit dem Netz zurück baut sie sofort, die Pause fängt wieder bei 3 Sekunden an',
      refused: 'Eine abgewiesene Leitung wartet danach wieder länger',
      visible: 'Kommt die Seite nach vorn, baut sie sofort, die Pause läuft weiter',
      standing: 'Eine stehende Leitung bleibt unberührt',
      window: 'Die Ereignisse „online“ und „sichtbar“ wecken sie, nach dem Schließen nichts mehr',
    },
  },
  timeoutMs: 10_000,
  async run(ctx) {
    type Fake = { sock: EventTarget & { close(): void } };
    const fakeLine = (): Fake => {
      const t = new EventTarget() as EventTarget & { close(): void };
      t.close = () => { t.dispatchEvent(new Event('close')); };
      return { sock: t };
    };
    const win = new EventTarget();
    const doc = Object.assign(new EventTarget(), { visibilityState: 'hidden' });
    const rig = (useWindow = false) => {
      let clock = 0;
      let nextId = 1;
      const timers = new Map<number, { at: number; fn: () => void }>();
      const waits: number[] = [];
      const lines: Fake[] = [];
      let wake: { online: () => void; visible: () => void } | null = null;
      const keep = keepSocketOpen<Fake>({
        open: () => { const l = fakeLine(); lines.push(l); return l; },
        socketOf: (l) => l.sock as unknown as WebSocket,
        plan: erzeugeWiederverbindePlan({ zufall: () => 1 }),
        onAttempt: (_n, waited) => { waits.push(waited); },
        setTimer: (fn, ms) => { const id = nextId++; timers.set(id, { at: clock + ms, fn }); return id; },
        clearTimer: (h) => { timers.delete(h as number); },
        now: () => clock,
        wakeOn: useWindow
          ? (online: () => void, visible: () => void) => wakeOnEvents(win, doc, online, visible)
          : (online: () => void, visible: () => void) => { wake = { online, visible }; return () => { wake = null; }; },
      });
      const pending = () => [...timers.values()].map((t) => t.at - clock);
      const fire = () => {
        const [id, t] = [...timers.entries()].sort((a, b) => a[1].at - b[1].at)[0] ?? [];
        if (id === undefined || !t) throw new Error('no pause is pending');
        timers.delete(id); clock = t.at; t.fn();
      };
      const dieNow = () => { const l = keep.current(); if (!l) throw new Error('no line stands'); l.sock.close(); };
      return { keep, waits, lines, pending, fire, dieNow, wake: () => wake };
    };
    const grow = (r: ReturnType<typeof rig>) => {
      r.dieNow();
      for (let i = 0; i < 5; i++) { r.fire(); r.dieNow(); }
    };
    await ctx.step('grow', async () => {
      const r = rig();
      grow(r);
      const p = r.pending();
      if (p.length !== 1 || p[0] !== 96_000) throw new Error(`after six lines dying offline the pending pause is ${JSON.stringify(p)} instead of 96 s`);
      r.keep.close();
    });
    const r = rig();
    await ctx.step('online', async () => {
      grow(r);
      const before = r.lines.length;
      r.wake()?.online();
      if (r.lines.length !== before + 1) throw new Error('„online" with a pause pending built no line at once');
      if (r.waits[r.waits.length - 1] !== 0) throw new Error(`the line after „online" counts ${r.waits[r.waits.length - 1]} ms waited instead of 0`);
      if (r.pending().length !== 0) throw new Error('the old pause still stands beside the new line');
      r.dieNow();
      if (r.pending()[0] !== 3_000) throw new Error(`a line dying after „online" waits ${r.pending()[0]} ms instead of the base 3 s`);
    });
    await ctx.step('refused', async () => {
      r.fire(); r.dieNow();
      if (r.pending()[0] !== 6_000) throw new Error(`a refused line after that waits ${r.pending()[0]} ms instead of 6 s — the beat no longer backs off`);
    });
    await ctx.step('visible', async () => {
      const before = r.lines.length;
      r.wake()?.visible();
      if (r.lines.length !== before + 1) throw new Error('the page turning visible with a pause pending built no line at once');
      r.dieNow();
      if (r.pending()[0] !== 12_000) throw new Error(`after „visible" the beat restarted (${r.pending()[0]} ms instead of 12 s) — only „online" may reset it`);
    });
    await ctx.step('standing', async () => {
      r.fire();
      const before = r.lines.length;
      r.wake()?.online();
      if (r.lines.length !== before) throw new Error('„online" built a second line beside a standing one');
      r.keep.close();
      if (r.wake() !== null) throw new Error('close() left the network hook hanging');
    });
    await ctx.step('window', async () => {
      const w = rig(true);
      w.dieNow();
      let before = w.lines.length;
      win.dispatchEvent(new Event('online'));
      if (w.lines.length !== before + 1) throw new Error('an „online" event did not pull the pending pause forward');
      w.dieNow();
      before = w.lines.length;
      doc.dispatchEvent(new Event('visibilitychange'));
      if (w.lines.length !== before) throw new Error('the page turning hidden built a line');
      doc.visibilityState = 'visible';
      doc.dispatchEvent(new Event('visibilitychange'));
      if (w.lines.length !== before + 1) throw new Error('the page turning visible did not pull the pending pause forward');
      w.dieNow();
      before = w.lines.length;
      win.dispatchEvent(new Event(SERVER_BACK_EVENT));
      if (w.lines.length !== before + 1) throw new Error('the server being back did not pull the pending pause forward');
      w.dieNow();
      if (!(w.pending()[0] > 3_000)) throw new Error('„server back" restarted the beat — only „online" may reset it');
      w.keep.close();
      before = w.lines.length;
      win.dispatchEvent(new Event('online'));
      win.dispatchEvent(new Event(SERVER_BACK_EVENT));
      doc.dispatchEvent(new Event('visibilitychange'));
      if (w.lines.length !== before) throw new Error('after close() an event still builds a line');
    });
  },
});
