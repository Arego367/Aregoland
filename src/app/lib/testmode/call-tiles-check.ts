/**
 * 6755 — every button on a tile of the house and group call can be reached
 * whole, in any window. The real call screen is drawn with made-up people in a
 * frame of the asked size (its media rules read the frame), and each button is
 * scrolled into view the way a finger does it: by the grid alone. Part of
 * `calls.tile-buttons`; no call, no camera, nothing sent or stored.
 */

import { createElement, type ComponentProps } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { MotionConfig } from '@/app/components/ui/motion';
import { loadGroupCallSelfHidden } from '@/app/lib/group-call-self-view';
import { probeRoot } from '@/app/lib/testmode/probe-root';

const ME = 'testlauf-call-tiles-me';
const COUNTS = [3, 4, 5, 8, 12] as const;
/** The smallest a finger is given, in px, and what rounding may take of it. */
const TOUCH = 44;
const SLACK = 0.6;

/**
 * 6890: how many frames stand at once. Each holds a whole call screen with all
 * of the app's styles: with 42 of them together iOS ended the iPhone's page,
 * each time it came back to this check.
 */
const FRAMES_AT_ONCE = 6;

/**
 * 6892: Android's WebView fetches a default picture for a <video> without a
 * poster, once per document, through a pipe that two threads of its small pool
 * have to serve. Six frames with a video at the same moment took every thread
 * for the reading end: no request, cache or storage of the app answered again
 * until its process ended. The app itself draws its videos in one document.
 */
const NO_POSTER = 'data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==';

type OverlayProps = ComponentProps<typeof import('@/app/components/SpaceCallOverlay').default>;
type Size = readonly [width: number, height: number];
type Draw = (count: number, over?: Partial<OverlayProps>, fresh?: boolean) => void;

const CALLS: ReadonlyArray<readonly [name: string, over: Partial<OverlayProps>]> = [
  ['Haus, Video', { mediaType: 'video' }],
  ['Gruppe, Video', { mediaType: 'video', ownTile: true }],
  ['Haus, Sprache', { mediaType: 'audio' }],
  ['Gruppe, Sprache', { mediaType: 'audio', ownTile: true }],
];

const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * Until the circle stands: due after 5 s, but on a busy device the page draws
 * it later than a timer here runs out (6818o). Whoever calls judges what stands.
 */
async function circleDrawn(signal: AbortSignal, page: Document): Promise<void> {
  for (const end = Date.now() + 20_000; !page.querySelector('[data-line-circle]') && Date.now() < end && !signal.aborted;) await wait(100);
}

/** A frame of the given size with the app's styles, the call screen in it. */
async function inFrame(signal: AbortSignal, [width, height]: Size, motion: 'always' | 'never', run: (page: Document, draw: Draw) => void | Promise<void>): Promise<void> {
  const { default: SpaceCallOverlay } = await import('@/app/components/SpaceCallOverlay');
  const { host, root, done } = probeRoot(
    signal,
    `position:fixed;left:0;top:0;width:${width}px;height:${height}px;opacity:0.01;pointer-events:none;overflow:hidden;transform:translateZ(0)`,
    { 'aria-hidden': 'true', inert: '' },
  );
  const frame = document.createElement('iframe');
  frame.style.cssText = `border:0;display:block;width:${width}px;height:${height}px;max-width:none`;
  // Outside the root's own box: React empties that one at its first draw.
  const shell = document.createElement('div');
  try {
    host.before(shell);
    shell.style.cssText = host.style.cssText;
    shell.setAttribute('aria-hidden', 'true');
    shell.inert = true;
    shell.append(frame);
    signal.addEventListener('abort', () => shell.remove(), { once: true });
    const page = frame.contentDocument;
    if (!page) throw new Error('der Rahmen kam nicht');
    page.open();
    page.write('<!doctype html><html><head></head><body></body></html>');
    page.close();
    const make = page.createElement.bind(page);
    page.createElement = (tag: string, options?: ElementCreationOptions) => {
      const el = make(tag, options);
      if (tag === 'video') (el as HTMLVideoElement).poster = NO_POSTER;
      return el;
    };
    page.documentElement.className = document.documentElement.className;
    await Promise.all([...document.querySelectorAll<HTMLElement>('style,link[rel="stylesheet"]')].map((sheet) => new Promise<void>((ok, no) => {
      const copy = page.importNode(sheet, true);
      if (copy.tagName === 'LINK') {
        copy.addEventListener('load', () => ok(), { once: true });
        copy.addEventListener('error', () => no(new Error('die Gestaltung kam nicht in den Rahmen')), { once: true });
      }
      page.head.append(copy);
      if (copy.tagName !== 'LINK') ok();
    })));
    const nothing = () => {};
    let n = 0;
    await run(page, (count, over, fresh = true) => {
      if (fresh) n++;
      const props: OverlayProps = {
        callState: 'active', activeSince: Date.now(), mediaType: 'video', spaceName: 'Testlauf',
        participants: Array.from({ length: count - 1 }, (_, i) => ({ deviceId: `testlauf-call-tiles-${i}`, stream: null, screenStream: null })),
        localStream: null, localScreenStream: null, moderatorIds: [ME], myDeviceId: ME, isScreenSharing: false,
        getDisplayName: (id: string) => `Maximiliane Beispiel ${id.split('-').pop()}`, readAudioLevels: async () => new Map<string, number>(),
        onLeave: nothing, onToggleMic: () => false, onToggleCamera: () => false, onSetCamera: async () => false, onSwitchCamera: nothing,
        onToggleScreenShare: nothing, onMuteRemote: nothing, onKick: nothing, onAddParticipant: nothing,
        ...over,
      };
      flushSync(() => root.render(createPortal(
        createElement(MotionConfig, { reducedMotion: motion, children: createElement(SpaceCallOverlay, { ...props, key: n }) }),
        page.body,
      )));
    });
  } finally {
    done();
    shell.remove();
  }
}

const boxOf = (el: Element) => el.getBoundingClientRect();
const inside = (a: DOMRect, b: DOMRect) => a.left >= b.left - SLACK && a.right <= b.right + SLACK && a.top >= b.top - SLACK && a.bottom <= b.bottom + SLACK;
const over = (a: DOMRect, b: DOMRect) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > SLACK && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > SLACK;
const sizeOf = (r: DOMRect) => `${Math.round(r.width)}×${Math.round(r.height)}`;

function gridOf(page: Document): { grid: HTMLElement; tiles: HTMLElement[] } {
  const grid = page.querySelector<HTMLElement>('[data-call-tiles]');
  if (!grid) throw new Error('das Raster steht nicht da');
  return { grid, tiles: [...grid.querySelectorAll<HTMLElement>('[data-call-tile],[data-own-tile]')] };
}

/** The ring of whoever speaks lies 2 px around the tile: nothing around it may cut there. */
function ringUncut(at: string, page: Document, tile: HTMLElement): void {
  const t = boxOf(tile);
  const view = page.defaultView!;
  for (let up = tile.parentElement; up && up !== page.body; up = up.parentElement) {
    if (view.getComputedStyle(up).overflowX === 'visible') continue;
    const u = boxOf(up);
    const room = Math.min(t.left - u.left, u.right - t.right, t.top - u.top, u.bottom - t.bottom);
    if (room < 2 - SLACK) throw new Error(`${at}: der Ring um das Feld ist abgeschnitten (${room.toFixed(1)} statt 2 Platz)`);
  }
}

/**
 * 6818: the turning circle of whoever there is no line to (`calls.unreachable`).
 * In each window size all of them are missing: nothing for the first seconds,
 * then on every tile one circle, whole, off the name and off the buttons. Under
 * a shared screen the tile of the missing one stands first, and where a low
 * window folds the row away the circle lies on the screen. 6885: also over the
 * last picture, and in sizes whose small tiles have no room beside the buttons;
 * there a guest, a moderator and one who is both still have a name to read.
 */
export async function checkMissingCircle(signal: AbortSignal): Promise<void> {
  const people = (count: number, line: (i: number) => 'connecting' | 'unreachable' | 'connected', screen?: MediaStream, picture: MediaStream | null = null) => Array.from({ length: count - 1 }, (_, i) => ({
    deviceId: `testlauf-call-tiles-${i}`, stream: picture, screenStream: i === 0 ? screen ?? null : null, line: line(i),
  }));
  const shown = (page: Document) => page.querySelectorAll('[data-line-circle]').length;
  const canvas = document.createElement('canvas');
  const screen = canvas.captureStream();
  const cases = ([[390, 844], [844, 390], [320, 568], [568, 320], [1280, 800]] as Size[]).flatMap((size) => [2, 3, 6].flatMap((count) => [true, false].map((mod) => ({ size, count, mod, picture: false, roles: false }))))
    .concat(([[360, 640], [500, 320], [568, 320], [400, 560], [400, 510]] as Size[]).flatMap((size) => [true, false].map((picture) => ({ size, count: 6, mod: true, picture, roles: true }))));
  try {
    const looks = [
      ...cases.map(({ size, count, mod, picture, roles }) => () => inFrame(signal, size, 'always', async (page, draw) => {
        const at = `${size.join('×')}, ${count} Personen${mod ? ', mit Knöpfen' : ''}${picture ? ', mit Bild' : ''}`;
        draw(count, { participants: people(count, (i) => (i % 2 ? 'unreachable' : 'connecting'), undefined, picture ? screen : null), ...(mod ? {} : { moderatorIds: [] }),
          ...(roles ? { guestIds: [1, 3].map((i) => `testlauf-call-tiles-${i}`), moderatorIds: [ME, ...[2, 3].map((i) => `testlauf-call-tiles-${i}`)] } : {}) });
        await wait(3_000);
        if (shown(page)) throw new Error(`${at}: der Kreis steht schon nach 3 Sekunden da`);
        await circleDrawn(signal, page);
        for (const tile of gridOf(page).tiles.filter((x) => x.hasAttribute('data-call-tile'))) {
          const circle = tile.querySelector('[data-line-circle]');
          if (!circle) throw new Error(`${at}: ein Feld ohne Kreis`);
          const c = boxOf(circle);
          if (c.width < 24 - SLACK || !inside(c, boxOf(tile))) throw new Error(`${at}: der Kreis (${sizeOf(c)}) liegt nicht ganz im Feld (${sizeOf(boxOf(tile))})`);
          const text = tile.querySelector('span.truncate');
          const name = text?.parentElement;
          if (!text || !name || [name, ...name.querySelectorAll('*')].some((el) => over(c, boxOf(el)))) throw new Error(`${at}: der Kreis liegt über dem Namen`);
          const sameRow = c.bottom > boxOf(name).top && c.top < boxOf(name).bottom;
          if (roles && sameRow && boxOf(text).width < 40 - SLACK) throw new Error(`${at}: vom Namen sind nur ${Math.round(boxOf(text).width)} px zu sehen`);
          if ([...tile.querySelectorAll('button')].some((b) => over(c, boxOf(b)))) throw new Error(`${at}: der Kreis liegt über einem Knopf`);
        }
        draw(count, { participants: people(count, () => 'connected', undefined, picture ? screen : null) }, false);
        await wait(50);
        if (shown(page)) throw new Error(`${at}: der Kreis bleibt, obwohl alle verbunden sind`);
      })),
      ...([[390, 844], [844, 390]] as Size[]).map((size) => () => inFrame(signal, size, 'always', async (page, draw) => {
        const at = `${size.join('×')}, geteilter Bildschirm`;
        draw(6, { participants: people(6, (i) => (i === 4 ? 'unreachable' : 'connected'), screen) });
        await circleDrawn(signal, page);
        const first = gridOf(page).tiles.find((x) => x.hasAttribute('data-call-tile'));
        if (!first?.querySelector('[data-line-circle]')) throw new Error(`${at}: wer nicht verbunden ist, steht nicht vorn`);
        const low = page.querySelector('[data-line-missing-low]');
        const seen = !!low && boxOf(low).height > 0;
        if (seen !== size[1] <= 500) throw new Error(`${at}: der Kreis auf dem Bildschirm ${seen ? 'steht da, obwohl die Felder zu sehen sind' : 'fehlt'}`);
        if (seen && !low.textContent?.includes('Beispiel 4')) throw new Error(`${at}: der Name neben dem Kreis fehlt`);
      })),
    ];
    for (let i = 0; i < looks.length && !signal.aborted; i += FRAMES_AT_ONCE) {
      await Promise.all(looks.slice(i, i + FRAMES_AT_ONCE).map((look) => look()));
    }
  } finally {
    screen.getTracks().forEach((track) => track.stop());
  }
}

/** Every count and kind of call in one window size. */
export function checkTileButtons(signal: AbortSignal, size: Size): Promise<void> {
  return inFrame(signal, size, 'always', (page, draw) => {
    const view = page.defaultView!;
    if (view.innerWidth !== size[0] || view.innerHeight !== size[1]) throw new Error(`der Rahmen ist ${view.innerWidth}×${view.innerHeight} statt ${size.join('×')}`);
    const wholeWindow = new DOMRect(0, 0, size[0], size[1]);
    for (const [call, props] of CALLS) {
      draw(2, props);
      ringUncut(`${size.join('×')}, ${call}, 2 Personen`, page, gridOf(page).tiles[0]!);
    }
    for (const [call, props] of CALLS) for (const count of COUNTS) {
      const at = `${size.join('×')}, ${call}, ${count} Personen`;
      draw(count, props);
      const { grid, tiles } = gridOf(page);
      const own = tiles.filter((tile) => tile.hasAttribute('data-own-tile')).length;
      const wantOwn = !loadGroupCallSelfHidden() && (props.mediaType === 'video' || (!!props.ownTile && count <= 4)) ? 1 : 0;
      if (tiles.length !== count - 1 + wantOwn || own !== wantOwn) throw new Error(`${at}: ${tiles.length} Felder, davon ${own} eigenes`);

      const area = boxOf(grid.parentElement!);
      ringUncut(at, page, tiles[0]!);
      for (const [i, tile] of tiles.entries()) {
        const buttons = [...tile.querySelectorAll('button')];
        const wantButtons = tile.hasAttribute('data-own-tile') ? 1 : 2;
        if (buttons.length !== wantButtons) throw new Error(`${at}, Feld ${i + 1}: ${buttons.length} statt ${wantButtons} Knöpfe`);
        const name = tile.querySelector('span.truncate')?.parentElement;
        if (!name) throw new Error(`${at}, Feld ${i + 1}: kein Name`);
        for (const button of buttons) {
          const where = `${at}, Feld ${i + 1}, „${button.getAttribute('aria-label')}“`;
          const before = boxOf(button);
          if (before.bottom > area.bottom) grid.scrollTop += before.bottom - area.bottom + 8;
          else if (before.top < area.top) grid.scrollTop -= area.top - before.top + 8;
          const b = boxOf(button);
          if (b.width < TOUCH - SLACK || b.height < TOUCH - SLACK) throw new Error(`${where}: nur ${sizeOf(b)}`);
          if (!inside(b, boxOf(tile))) throw new Error(`${where}: vom Feld (${sizeOf(boxOf(tile))}) abgeschnitten`);
          if (!inside(b, area) || !inside(b, wholeWindow)) throw new Error(`${where}: lässt sich nicht ganz ins Bild schieben`);
          if (over(b, boxOf(name))) throw new Error(`${where}: liegt über dem Namen`);
        }
      }

      const scrolls = grid.scrollHeight > grid.clientHeight + 1;
      if (scrolls !== (grid.tabIndex === 0)) throw new Error(`${at}: das Raster ${scrolls ? 'schiebt sich, ist aber mit der Tastatur nicht erreichbar' : 'schiebt sich nicht, hält aber die Tastatur auf'}`);
      const big = grid.querySelector('[data-call-tile="big"]');
      if (!!big !== count > 4) throw new Error(`${at}: ${big ? 'ein' : 'kein'} großes Bild`);
      if (big && size[1] <= 500) {
        grid.scrollTop = 0;
        const top = boxOf(big);
        grid.scrollTop = grid.scrollHeight;
        const end = boxOf(big);
        if (top.top !== end.top) throw new Error(`${at}: das große Bild schiebt sich mit`);
        if (!inside(end, area) || end.height < area.height - 5 || Math.abs(end.width - area.width / 2) > 8) throw new Error(`${at}: das große Bild ist ${sizeOf(end)} in ${sizeOf(area)}`);
        if (tiles.some((tile) => tile !== big && over(boxOf(tile), end))) throw new Error(`${at}: ein Feld liegt unter dem großen Bild`);
      }
    }
  });
}

const slides = (tile: HTMLElement) => tile.getAnimations().some((a) => (a.effect as KeyframeEffect | null)?.getKeyframes().some((k) => String(k.transform).includes('translate')));

/**
 * The tiles stay where they were scrolled to when the screen draws again (it
 * does each second). Answers whether a tile was seen sliding to a really new
 * place, `null` when this window held the motion back: then nothing was measured.
 */
export async function checkTilesStayScrolled(signal: AbortSignal): Promise<boolean | null> {
  let measured: boolean | null = null;
  await inFrame(signal, [844, 390], 'never', async (page, draw) => {
    draw(12);
    await wait(600);
    const { grid, tiles } = gridOf(page);
    grid.scrollTop = 100;
    if (grid.scrollTop < 90) throw new Error(`das Raster ließ sich nur ${grid.scrollTop} schieben`);
    draw(12, { spaceName: 'Testlauf 2' }, false);
    const moved = tiles.filter(slides).length;
    if (moved) throw new Error(`nach dem Schieben rutschten ${moved} Felder von selbst`);
    // The other way round: somebody new in front moves the others, and that is seen sliding.
    const more = Array.from({ length: 11 }, (_, i) => ({ deviceId: `testlauf-call-tiles-${(i + 10) % 11}`, stream: null, screenStream: null }));
    draw(12, { participants: more }, false);
    measured = tiles.some(slides) ? true : null;
  });
  return measured;
}

/**
 * 6818: the call window of one side of a running call, fed by its engine.
 * `says` = what a screen reader finds on the tile of a person there is no line
 * to, null while there is no circle.
 */
export async function watchCallWindow(signal: AbortSignal, me: string, people: () => OverlayProps['participants']): Promise<{ says: () => string | null; done: () => void }> {
  const { default: SpaceCallOverlay } = await import('@/app/components/SpaceCallOverlay');
  const { host, root, done } = probeRoot(signal, 'position:fixed;left:0;top:0;width:390px;height:844px;opacity:0.01;pointer-events:none;overflow:hidden;transform:translateZ(0)', { 'aria-hidden': 'true', inert: '' });
  const nothing = () => {};
  const since = Date.now();
  return {
    says: () => {
      flushSync(() => root.render(createElement(SpaceCallOverlay, {
        callState: 'active', activeSince: since, mediaType: 'audio', spaceName: 'Testlauf', participants: people(),
        localStream: null, localScreenStream: null, moderatorIds: [], myDeviceId: me, isScreenSharing: false,
        getDisplayName: (id: string) => id, readAudioLevels: async () => new Map<string, number>(),
        onLeave: nothing, onToggleMic: () => false, onToggleCamera: () => false, onMuteRemote: nothing, onKick: nothing,
        onSwitchCamera: nothing, onToggleScreenShare: nothing,
      })));
      return host.querySelector('[data-call-tile] [data-line-missing]')?.textContent?.trim() ?? null;
    },
    done,
  };
}
