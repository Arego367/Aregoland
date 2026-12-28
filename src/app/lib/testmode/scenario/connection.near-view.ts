import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { useNearView } from '@/app/hooks/use-near-view';
import { useTailWindow } from '@/app/hooks/use-tail-window';
import { createElement, useRef } from 'react';
import { flushSync } from 'react-dom';
import { probeRoot } from '@/app/lib/testmode/probe-root';

/**
 * 4433ab (cards 0.1.117, 0.1.118): long lists on this device read and draw
 * only what is near — the hooks the moment tiles and the chats stand on,
 * driven in a list of their own that lies over the page unseen (opacity 0,
 * no pointer). Steps: `near` — of 300 tiles of 100 px in a scroll box of
 * 400 px only those within one box height read (`useNearView`, observed
 * against its own box); `sticky` — scrolled to tile 150 its neighbours read,
 * the first ones stay read, the far end does not; `tail` — a chat of 300
 * messages draws its newest 100, scrolled to the top it draws 100 more and
 * the message at the top edge stays where it was, a jump draws down to
 * message 3 (`useTailWindow`). Pure: nothing stored, nothing sent.
 */
export default scenarioOf({
  id: 'connection.near-view',
  texts: {
    title: 'Lange Listen: nur was nah ist',
    steps: {
      near: 'Nur Kacheln nah am Blick lesen ihr Bild',
      sticky: 'Beim Scrollen lesen die nächsten, gelesene bleiben',
      tail: 'Ein langer Chat zeichnet die neuesten 100, oben mehr, ohne Sprung',
    },
  },
  timeoutMs: 20_000,
  async run(ctx) {
    const { host, root, done } = probeRoot(ctx.signal, 'position:fixed;left:0;top:0;width:320px;height:400px;overflow-y:auto;opacity:0;pointer-events:none;z-index:-1', { 'aria-hidden': 'true' });
    const frames = () => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 120))));
    // 4708: on a busy phone the observer's answer and the re-render it wakes
    // can come later than two frames — wait for what is asked, up to 4 s,
    // then one more settle so late neighbours are counted too.
    const until = async (ok: () => boolean) => {
      const end = Date.now() + 4_000;
      await frames();
      while (!ok() && Date.now() < end) await frames();
      await frames();
    };
    try {
      const read = new Set<number>();
      const Tile = ({ i }: { i: number }) => {
        const [ref, near] = useNearView<HTMLDivElement>();
        if (near) read.add(i);
        return createElement('div', { ref, style: { height: 100 } });
      };
      const Tiles = () => createElement('div', null, Array.from({ length: 300 }, (_, i) => createElement(Tile, { key: i, i })));
      await ctx.step('near', async () => {
        flushSync(() => root.render(createElement(Tiles)));
        await until(() => read.has(0));
        const got = [...read].sort((a, b) => a - b);
        if (!got.includes(0)) throw new Error('die erste Kachel im Blick liest nicht');
        // 400 px in view and 400 px ahead: tiles 0–8; only the 4–5 in view would mean the margin is lost.
        if (got.length < 7 || got.length > 12) throw new Error(`${got.length} von 300 Kacheln lesen (erwartet: die im Blick und eine Kastenhöhe darunter, 7–12)`);
        if (got.includes(100)) throw new Error('eine weit entfernte Kachel liest schon');
      });
      await ctx.step('sticky', async () => {
        host.scrollTop = 150 * 100;
        await until(() => read.has(150));
        if (!read.has(150)) throw new Error('die Kachel im Blick liest nach dem Scrollen nicht');
        if (!read.has(0)) throw new Error('eine gelesene Kachel liest nicht mehr');
        if (read.has(250)) throw new Error('das ferne Ende liest schon');
      });
      await ctx.step('tail', async () => {
        flushSync(() => root.render(createElement('div')));
        host.scrollTop = 0;
        const items = Array.from({ length: 300 }, (_, i) => ({ id: `m${i}` }));
        let api: ReturnType<typeof useTailWindow<{ id: string }>> | null = null;
        const Chat = () => {
          const ref = useRef<HTMLDivElement | null>(host as HTMLDivElement);
          const t = useTailWindow(items, 'probe', ref);
          api = t;
          return createElement('div', null,
            t.hiddenCount > 0 ? createElement('div', { ref: t.sentinelRef, style: { height: 1 } }) : null,
            t.shown.map((m) => createElement('div', { key: m.id, 'data-probe-msg': m.id, style: { height: 40 } })));
        };
        flushSync(() => root.render(createElement(Chat)));
        host.scrollTop = host.scrollHeight;
        await frames();
        const drawn = () => host.querySelectorAll('[data-probe-msg]').length;
        if (drawn() !== 100) throw new Error(`ein Chat mit 300 Nachrichten zeichnet ${drawn()} statt der neuesten 100`);
        host.scrollTop = 200;
        await new Promise((r) => requestAnimationFrame(r));
        const top = () => {
          const edge = host.getBoundingClientRect().top;
          for (const el of host.querySelectorAll<HTMLElement>('[data-probe-msg]')) {
            const r = el.getBoundingClientRect();
            if (r.bottom > edge + 1) return `${el.dataset.probeMsg}@${Math.round(r.top - edge)}`;
          }
          return '';
        };
        const before = top();
        await frames();
        if (drawn() < 200) throw new Error(`hochgescrollt zeichnet der Chat ${drawn()} statt 200`);
        if (top() !== before) throw new Error(`die Nachricht oben am Rand ist gesprungen (${before} → ${top()})`);
        if (!(api as unknown as { reveal: (id: string) => boolean }).reveal('m3')) throw new Error('Nachricht 3 galt nicht als verborgen');
        await frames();
        if (!host.querySelector('[data-probe-msg="m3"]')) throw new Error('der Sprung zu Nachricht 3 hat sie nicht gezeichnet');
      });
    } finally {
      done();
    }
  },
});
