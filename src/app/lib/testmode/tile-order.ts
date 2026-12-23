/**
 * 6752 — a child of `AnimatePresence` that kept its key moves when the caller
 * gives a new order. The call screen needs it: „Du" stands last in the grid
 * and first in the row as soon as somebody shares the screen. Until 6752h it
 * stayed at its old place and off screen, and `groupCallSplit` alone could not
 * see that. Part of `calls.group-split`; no call, no camera.
 */

import { createElement } from 'react';
import { flushSync } from 'react-dom';
import { AnimatePresence, motion } from '@/app/components/ui/motion';
import { probeRoot } from '@/app/lib/testmode/probe-root';

const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * Throws when a tile does not follow the given order or a moved picture stops.
 * Answers whether the moved picture was seen running: `null` when it never
 * started here (a hidden window), so nothing was measured.
 */
export async function checkTileOrder(signal: AbortSignal): Promise<boolean | null> {
  // On screen and see-through: a browser may hold a picture back that is out of view.
  const { host, root, done } = probeRoot(signal, 'position:fixed;left:0;top:0;width:200px;height:40px;opacity:0.01;pointer-events:none;overflow:hidden', { 'aria-hidden': 'true' });
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 16;
  const pen = canvas.getContext('2d');
  let n = 0;
  const paint = () => { if (pen) { pen.fillStyle = n++ % 2 ? '#000' : '#fff'; pen.fillRect(0, 0, 16, 16); } };
  paint();
  const timer = setInterval(paint, 50);
  const stream = typeof canvas.captureStream === 'function' ? canvas.captureStream(20) : null;
  try {
    const draw = (keys: readonly string[]) => flushSync(() => root.render(
      createElement(AnimatePresence, { mode: 'popLayout' }, keys.map((key) => createElement(
        motion.div,
        { key, layout: true, exit: { opacity: 0 }, transition: { duration: 0.1 }, 'data-order-tile': key } as Parameters<typeof motion.div>[0],
        createElement('video', { muted: true, playsInline: true, width: 16, height: 16 }),
      ))),
    ));
    const order = () => [...host.querySelectorAll<HTMLElement>('[data-order-tile]')].map((el) => el.dataset.orderTile);
    const want = (name: string, keys: readonly string[], leaving?: string) => {
      draw(keys);
      const got = order();
      const staying = got.filter((key) => key !== leaving);
      if (staying.join(' ') !== keys.join(' ')) throw new Error(`${name}: ${got.join(' ')} statt ${keys.join(' ')}`);
      if (leaving && !got.includes(leaving)) throw new Error(`${name}: ${leaving} ging ohne auszublenden`);
    };

    want('im Raster', ['a', 'b', 'du']);
    const videos = [...host.querySelectorAll('video')];
    for (const video of videos) {
      video.muted = true;
      video.srcObject = stream;
      void video.play().catch(() => {});
    }
    const running = () => videos.every((video) => !video.paused && video.readyState >= 2);
    for (let i = 0; stream && i < 20 && !running(); i++) await wait(100);
    const ran = stream !== null && running();

    want('geteilter Bildschirm', ['du', 'a', 'b']);
    await wait(300);
    const stopped = ran && videos.some((video) => video.paused);
    want('nicht mehr geteilt', ['a', 'b', 'du']);
    want('geteilt, einer geht', ['du', 'a', 'c'], 'b');
    if (stopped) throw new Error('ein verschobenes Bild blieb stehen');
    // The fade ends with a browser animation, which a hidden window may hold: asked only where pictures ran.
    for (let i = 0; ran && i < 30 && order().includes('b'); i++) await wait(100);
    if (ran && order().join(' ') !== 'du a c') throw new Error(`nach dem Ausblenden: ${order().join(' ')} statt du a c`);
    return ran ? true : null;
  } finally {
    clearInterval(timer);
    stream?.getTracks().forEach((track) => track.stop());
    done();
  }
}
