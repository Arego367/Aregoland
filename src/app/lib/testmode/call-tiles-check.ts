/**
 * 6755 — every button on a tile of the house and group call can be reached
 * whole, in any window. The real call screen is drawn with made-up people in a
 * frame of the asked size (its media rules read the frame), and each button is
 * scrolled into view the way a finger does it: by the grid alone. Part of
 * `calls.tile-buttons`; no call, no camera, nothing sent or stored.
 *
 * 6864: in a low window the bar has one row of whole buttons, and what it cannot
 * hold is in its menu.
 */

import { createElement, Fragment, useState, type ComponentProps } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { MotionConfig } from '@/app/components/ui/motion';
import i18n from '@/i18n/i18n';
import { loadGroupCallSelfHidden } from '@/app/lib/group-call-self-view';
import { breathe, probeRoot } from '@/app/lib/testmode/probe-root';

const ME = 'testlauf-call-tiles-me';
const COUNTS = [3, 4, 5, 8, 12] as const;
/** The smallest a finger is given, in px, and what rounding may take of it. */
const TOUCH = 44;
const SLACK = 0.6;

/**
 * 6890: how many frames `checkMissingCircle` has, each used again for the next
 * window size. A frame holds a document with all of the app's styles, about
 * 30 MB in WebKit, and one taken away is given back only seconds later: 42 at
 * once came to 1.4 GB, 42 in groups of six still to 0.7 GB, and iOS ended the
 * iPhone's page.
 */
const FRAMES_AT_ONCE = 4;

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

/**
 * Until the frame's own window has the asked size: WebKitGTK gives it late, and
 * the Linux app read 0×0 right after the styles had come (6957).
 */
async function frameStands(frame: HTMLIFrameElement, [w, h]: Size): Promise<void> {
  const view = () => frame.contentWindow!;
  for (const end = Date.now() + 5_000; view().innerWidth !== w || view().innerHeight !== h; await wait(20)) {
    if (Date.now() > end) throw new Error(`der Rahmen ist ${view().innerWidth}×${view().innerHeight} statt ${w}×${h} (sein Kasten ${sizeOf(boxOf(frame))}, Fenster ${innerWidth}×${innerHeight}, ${document.visibilityState})`);
  }
}

/** A frame of the given size with the app's styles, the call screen in it. */
async function inFrame(signal: AbortSignal, [width, height]: Size, motion: 'always' | 'never', run: (page: Document, draw: Draw, resize: (size: Size) => Promise<void>) => void | Promise<void>): Promise<void> {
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
    await frameStands(frame, [width, height]);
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
    }, async ([w, h]) => {
      flushSync(() => root.render(null));
      for (const { style } of [host, shell, frame]) { style.width = `${w}px`; style.height = `${h}px`; }
      await frameStands(frame, [w, h]);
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
  const sizes: Size[] = [[390, 844], [844, 390], [320, 568], [568, 320], [1280, 800]];
  // The sizes take turns, so the largest, which costs the most memory, never stands beside itself (6890).
  const cases = [2, 3, 6].flatMap((count) => [true, false].flatMap((mod) => sizes.map((size) => ({ size, count, mod, picture: false, roles: false }))))
    .concat(([[360, 640], [500, 320], [568, 320], [400, 560], [400, 510]] as Size[]).flatMap((size) => [true, false].map((picture) => ({ size, count: 6, mod: true, picture, roles: true }))));
  try {
    const looks: { size: Size; look: (page: Document, draw: Draw) => Promise<void> }[] = [
      ...cases.map(({ size, count, mod, picture, roles }) => ({ size, look: async (page: Document, draw: Draw) => {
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
      } })),
      ...([[390, 844], [844, 390]] as Size[]).map((size) => ({ size, look: async (page: Document, draw: Draw) => {
        const at = `${size.join('×')}, geteilter Bildschirm`;
        draw(6, { participants: people(6, (i) => (i === 4 ? 'unreachable' : 'connected'), screen) });
        await circleDrawn(signal, page);
        const first = gridOf(page).tiles.find((x) => x.hasAttribute('data-call-tile'));
        if (!first?.querySelector('[data-line-circle]')) throw new Error(`${at}: wer nicht verbunden ist, steht nicht vorn`);
        const low = page.querySelector('[data-line-missing-low]');
        const seen = !!low && boxOf(low).height > 0;
        if (seen !== size[1] <= 500) throw new Error(`${at}: der Kreis auf dem Bildschirm ${seen ? 'steht da, obwohl die Felder zu sehen sind' : 'fehlt'}`);
        if (seen && !low.textContent?.includes('Beispiel 4')) throw new Error(`${at}: der Name neben dem Kreis fehlt`);
      } })),
    ];
    await Promise.all(Array.from({ length: FRAMES_AT_ONCE }, () => inFrame(signal, looks[0]!.size, 'always', async (page, draw, resize) => {
      try {
        for (let next = looks.shift(); next && !signal.aborted; next = looks.shift()) {
          await resize(next.size);
          await next.look(page, draw);
        }
      } catch (e) {
        looks.length = 0; // red: the other frames stop too
        throw e;
      }
    })));
  } finally {
    screen.getTracks().forEach((track) => track.stop());
  }
}

/** 6864: the windows with the slim header and the one-row bar (`use-slim-call-window`). */
const isSlim = ([width, height]: Size) => (width <= 580 && height <= 500) || height <= 360;

/** All eight buttons of the bar, on any device: a drawn camera, a silent microphone track, the rest given in. */
function wholeBar(signal: AbortSignal): { props: Partial<OverlayProps>; done: () => void } {
  const canvas = document.createElement('canvas');
  // Firefox gives no stream from a canvas that was never asked for a context.
  canvas.getContext('2d');
  const camera = canvas.captureStream();
  const line = new RTCPeerConnection();
  const stream = new MediaStream([...camera.getVideoTracks(), line.addTransceiver('audio').receiver.track]);
  const nothing = () => {};
  const done = () => { stream.getTracks().forEach((track) => track.stop()); line.close(); };
  signal.addEventListener('abort', done, { once: true });
  return {
    done,
    props: {
      localStream: stream,
      testBar: { sound: { active: true, current: 'speaker', routes: [{ id: 'earpiece' }, { id: 'speaker' }] } },
      questions: {
        view: { approval: false, refused: null, questions: [{ id: 'testlauf', text: 'Testlauf', by: 'testlauf-call-tiles-0', anon: false, mine: false, status: 'open', now: false, votes: 0, voted: false, at: Date.now() }] },
        votesBlocked: false, onAsk: async () => false, onVote: nothing, onModerate: nothing, onSetApproval: nothing,
      },
    },
  };
}

/** The bar's places in the order they leave the row, by the word of their button. */
const BAR_ORDER = ['call.addParticipant', 'spaceCall.questions.buttonCount', 'call.screenShare', 'spaceCall.switchCamera'] as const;

/**
 * 6864: one row, each button whole; what is missing in the row is in the menu,
 * in the decided order, and each entry can be reached. `video` = the call with
 * the running camera, so all eight buttons.
 */
async function checkBar(at: string, page: Document, size: Size, video: boolean): Promise<void> {
  const bar = page.querySelector<HTMLElement>('[data-call-bar]');
  if (!bar) throw new Error(`${at}: die Knopfleiste steht nicht da`);
  const nameOf = (button: Element) => (button.getAttribute('aria-label') ?? button.textContent ?? '').trim();
  const buttons = [...bar.querySelectorAll('button')];
  const wholeWindow = new DOMRect(0, 0, size[0], size[1]);
  for (const button of buttons) {
    const b = boxOf(button);
    if (b.width < TOUCH - SLACK || b.height < TOUCH - SLACK) throw new Error(`${at}, „${nameOf(button)}“: nur ${sizeOf(b)}`);
    if (!inside(b, wholeWindow)) throw new Error(`${at}, „${nameOf(button)}“: ragt aus dem Fenster`);
    if (Math.abs(b.top - boxOf(buttons[0]!).top) > SLACK) throw new Error(`${at}: die Knopfleiste hat mehr als eine Reihe`);
    if (buttons.some((other) => other !== button && over(b, boxOf(other)))) throw new Error(`${at}, „${nameOf(button)}“: liegt über einem anderen Knopf`);
  }
  const words = BAR_ORDER.filter((key) => video || key !== 'spaceCall.switchCamera').map((key) => i18n.t(key, { count: 1 }));
  const away = words.filter((word) => !buttons.some((button) => nameOf(button) === word));
  const menuButton = bar.querySelector<HTMLElement>('[aria-haspopup="menu"]');
  const total = 4 + words.length;
  if (buttons.length !== total - away.length + (menuButton ? 1 : 0)) throw new Error(`${at}: ${buttons.length} Knöpfe in der Leiste, ${away.length} fehlen darin`);
  if (away.some((word, i) => word !== words[i])) throw new Error(`${at}: im Menü steht ${away.join(', ')} statt der ersten aus ${words.join(', ')}`);
  if (!!menuButton !== away.length > 0) throw new Error(`${at}: ${menuButton ? 'ein Menü, obwohl alle Knöpfe dastehen' : `${away.join(', ')} fehlt, und es gibt kein Menü`}`);
  // One button fewer in the menu, and the row would still have held them all.
  const one = boxOf(buttons[0]!).width + parseFloat(page.defaultView!.getComputedStyle(bar).columnGap);
  if (menuButton && (buttons.length + 1) * one - (one - boxOf(buttons[0]!).width) <= boxOf(bar).width) throw new Error(`${at}: ein Knopf steht im Menü, für den Platz in der Reihe ist`);
  if (!menuButton) return;
  // The menu opens in the frame too, so the banner and the size of the page around it change nothing.
  const { KeyboardEvent: Key } = page.defaultView!;
  menuButton.dispatchEvent(new Key('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
  const menu = () => page.querySelector<HTMLElement>(`[role="menu"][aria-labelledby="${CSS.escape(menuButton.id)}"]`);
  try {
    for (const end = Date.now() + 3_000; !menu()?.querySelector('[role="menuitem"]') && Date.now() < end;) await wait(20);
    const entries = [...menu()?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? []];
    const missing = away.filter((word) => !entries.some((entry) => entry.textContent?.trim() === word));
    if (missing.length || entries.length !== away.length) throw new Error(`${at}: im Menü fehlt ${missing.join(', ') || 'nichts'}, es hat ${entries.length} Einträge`);
    for (const entry of entries) {
      const list = menu()!;
      list.scrollTop += Math.max(0, boxOf(entry).bottom - boxOf(list).bottom + 4) - Math.max(0, boxOf(list).top - boxOf(entry).top + 4);
      const b = boxOf(entry);
      if (b.height < TOUCH - SLACK) throw new Error(`${at}, Menü „${entry.textContent}“: nur ${sizeOf(b)}`);
      if (!inside(b, wholeWindow) || !inside(b, boxOf(menu()!))) throw new Error(`${at}, Menü „${entry.textContent}“: lässt sich nicht ganz ins Bild schieben`);
    }
  } finally {
    menu()?.dispatchEvent(new Key('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
    for (const end = Date.now() + 3_000; menu() && Date.now() < end;) await wait(20);
  }
}

/**
 * 6864: the lost microphone's sentence stays, so it has room of its own under
 * the slim header: over no button and not over the header, and every button on
 * a tile can still be scrolled into view whole.
 */
function checkSentence(at: string, page: Document): void {
  const box = page.querySelector<HTMLElement>('[data-mic-problem]');
  const header = page.querySelector('[data-call-duration]')?.parentElement;
  if (!box || !header || boxOf(box).height < 16) throw new Error(`${at}: der Satz zum Mikrofon steht nicht da`);
  const said = boxOf(box);
  if (said.top < boxOf(header).bottom - SLACK) throw new Error(`${at}: der Satz zum Mikrofon liegt über der Kopfzeile`);
  const { grid, tiles } = gridOf(page);
  const area = boxOf(grid.parentElement!);
  for (const button of [...tiles.flatMap((tile) => [...tile.querySelectorAll('button')]), ...page.querySelectorAll('[data-call-bar] button')]) {
    if (grid.contains(button)) {
      const before = boxOf(button);
      if (before.bottom > area.bottom) grid.scrollTop += before.bottom - area.bottom + 2;
      else if (before.top < area.top) grid.scrollTop -= area.top - before.top + 2;
      if (!inside(boxOf(button), area)) throw new Error(`${at}, „${button.getAttribute('aria-label')}“: lässt sich nicht ganz ins Bild schieben`);
    }
    if (over(boxOf(button), said)) throw new Error(`${at}, „${button.getAttribute('aria-label')}“: der Satz zum Mikrofon liegt darüber`);
  }
}

/** The least height of the card „Bild und Ton sind abgebrochen“ (`min-h-21`, slim `min-h-16`), at the app's usual text size. */
const cardLeast = (size: Size) => (isSlim(size) ? 64 : 84);

/** 6945: the windows `checkNotices` draws, one of each kind: upright with one row of buttons and with two, sideways, slim. */
const NOTICE_SIZES: readonly Size[] = [[390, 844], [320, 568], [844, 390], [360, 320], [360, 240]];

/** The system bars' room above and below, as the page in the frame is told it. */
function insetsOf(page: Document): number {
  const probe = page.createElement('div');
  probe.style.cssText = 'position:fixed;padding-top:env(safe-area-inset-top,0px);padding-bottom:env(safe-area-inset-bottom,0px)';
  page.body.append(probe);
  const { height } = boxOf(probe);
  probe.remove();
  return Math.ceil(height);
}

/**
 * 6945: every notice of the call can be read. Alone and in every combination
 * they stand in one column: each whole, in the decided order, none on another,
 * on the header's name and time or on the button bar. „Neu beitreten“ stays in
 * sight, whatever the card has to give way to. Only where the card already
 * stands at its smallest may the column's end cut the passing reason. Under a
 * big shared screen they leave the line that says who shares free as well; the
 * lowest windows have no room for that. There the card also takes the place of
 * the microphone's sentence, which stays for the screen reader until the card
 * goes; in the smallest one the passing reason may be cut whole.
 *
 * In the phone shells a frame is told the insets of the whole screen (Galaxy and
 * iPad), which a window this small never has above and below at once. So the
 * frame is higher by them, and the sizes are the room between the system bars.
 */
async function checkNotices(signal: AbortSignal, size: Size): Promise<void> {
  const bar = wholeBar(signal);
  // From the head of the column to its end.
  const NOTICES = [
    { name: 'der Satz zum Mikrofon', find: '[data-mic-problem]', props: { micLoss: 'refused' } },
    { name: '„Verbindung wird wiederhergestellt“', find: '[data-reconnecting]', props: { reconnecting: true } },
    { name: 'die Karte „Bild und Ton sind abgebrochen“', find: '[data-sfu-lost]', props: { sfuStranded: true } },
    { name: 'der Grund zur Kamera', find: '[data-camera-problem]', props: { cameraProblem: 'refused' } },
  ] as const satisfies readonly { name: string; find: string; props: Partial<OverlayProps> }[];
  const sharing = (count: number) => Array.from({ length: count - 1 }, (_, i) => ({
    deviceId: `testlauf-call-tiles-${i}`, stream: null, screenStream: i === 0 ? bar.props.localStream ?? null : null,
  }));
  try {
    await inFrame(signal, size, 'always', async (page, draw, resize) => {
      const height = size[1] + insetsOf(page);
      if (height !== size[1]) await resize([size[0], height]);
      const wholeWindow = new DOMRect(0, 0, size[0], height);
      const looks = [{ count: 2, share: false }, { count: 5, share: false }, ...(isSlim(size) ? [] : [{ count: 5, share: true }])];
      for (const { count, share } of looks) for (let mask = 1; mask < 1 << NOTICES.length; mask++) {
        const wanted = NOTICES.filter((_, i) => mask & (1 << i));
        const at = `${size.join('×')}, ${count} Personen${share ? ', geteilter Bildschirm' : ''}, ${wanted.map((notice) => notice.name).join(' + ')}`;
        await breathe(signal);
        let rejoined = 0;
        const props: Partial<OverlayProps> = { ...bar.props, onRejoin: () => { rejoined++; }, ...(share ? { participants: sharing(count) } : {}), ...Object.assign({}, ...wanted.map((notice) => notice.props)) };
        draw(count, props);
        const micUnseen = isSlim(size) && !!props.sfuStranded && !!props.micLoss;
        const boxes = () => wanted.filter((notice) => !(micUnseen && notice === NOTICES[0])).map(({ name, find }) => ({ name, box: page.querySelector(find) }));
        for (const end = Date.now() + 3_000; boxes().some(({ box }) => !box || boxOf(box).height < 16) && Date.now() < end && !signal.aborted;) await wait(20);
        const column = page.querySelector('[data-call-notices]');
        const buttons = [...page.querySelectorAll('[data-call-bar] button')];
        const time = page.querySelector('[data-call-duration]')?.parentElement;
        const title = [...page.querySelectorAll('span')].find((el) => el.textContent === 'Testlauf')?.parentElement;
        const label = page.querySelector('[data-share-label]');
        if (!!label !== share) throw new Error(`${at}: die Zeile, wer den Bildschirm teilt, ${share ? 'fehlt' : 'steht da'}`);
        if (!column || !buttons.length || !time || !title) throw new Error(`${at}: Kopfzeile, Hinweise oder Knopfleiste fehlen`);
        let above: { name: string; b: DOMRect } | null = null;
        for (const { name, box } of boxes()) {
          if (!box || boxOf(box).height < 16) throw new Error(`${at}: ${name} steht nicht da`);
          let b = boxOf(box);
          const card = page.querySelector('[data-sfu-lost]');
          if (box.matches('[data-camera-problem]') && size[1] <= 240) continue;
          if (box.matches('[data-camera-problem]') && card && boxOf(card).height <= cardLeast(size) + SLACK) {
            b = new DOMRect(b.left, b.top, b.width, Math.min(b.bottom, boxOf(column).bottom) - b.top);
          }
          if (!inside(b, wholeWindow) || (column.contains(box) && !inside(b, boxOf(column)))) throw new Error(`${at}: ${name} ist nicht ganz zu sehen (${Math.round(b.top)} bis ${Math.round(b.bottom)}, Platz ${Math.round(boxOf(column).top)} bis ${Math.round(boxOf(column).bottom)}, Systemleisten ${height - size[1]})`);
          if (above && b.top < above.b.bottom - SLACK) throw new Error(`${at}: ${name} liegt auf oder über: ${above.name}`);
          if (buttons.some((button) => over(b, boxOf(button)))) throw new Error(`${at}: ${name} liegt auf der Knopfleiste`);
          if (label && over(b, boxOf(label))) throw new Error(`${at}: ${name} liegt auf der Zeile, wer den Bildschirm teilt`);
          if ([time, title].some((el) => over(b, boxOf(el)))) throw new Error(`${at}: ${name} liegt auf der Kopfzeile`);
          above = { name, b };
        }
        const card = page.querySelector('[data-sfu-lost]');
        if (!card) continue;
        const rejoin = card.querySelector('button');
        if (!rejoin || !inside(boxOf(rejoin), boxOf(card)) || !inside(boxOf(rejoin), boxOf(column))) throw new Error(`${at}: „${i18n.t('spaceCall.sfuLostRejoin')}“ ist nicht ganz zu sehen`);
        rejoin.click();
        if (rejoined !== 1) throw new Error(`${at}: „${i18n.t('spaceCall.sfuLostRejoin')}“ tut nichts`);
        // 5530ok: while the line to the node is down the card says that, without the button; its focus goes to the bar.
        rejoin.focus();
        draw(count, { ...props, reconnecting: true, lineDown: true }, false);
        await wait(0);
        if (card.querySelector('button')) throw new Error(`${at}: „${i18n.t('spaceCall.sfuLostRejoin')}“ steht da, obwohl die Leitung zum Knoten weg ist`);
        if (!card.textContent?.includes(i18n.t('spaceCall.sfuLostOffline'))) throw new Error(`${at}: die Karte sagt nicht, dass die Leitung zum Knoten weg ist`);
        if (!page.activeElement?.closest('[data-call-bar]')) throw new Error(`${at}: der Fokus ging mit „${i18n.t('spaceCall.sfuLostRejoin')}“ verloren`);
        draw(count, props, false);
        await wait(0);
        if (!card.querySelector('button') || card.textContent?.includes(i18n.t('spaceCall.sfuLostOffline'))) throw new Error(`${at}: die Leitung steht wieder, die Karte sagt es nicht`);
        if (!micUnseen) continue;
        const mic = () => page.querySelector(NOTICES[0].find);
        const said = mic();
        if (!said?.textContent?.trim()) throw new Error(`${at}: der Satz zum Mikrofon fehlt für die Sprachausgabe`);
        if (boxOf(said).height > 2) throw new Error(`${at}: der Satz zum Mikrofon nimmt der Karte den Platz`);
        draw(count, { ...props, sfuStranded: false }, false);
        if (mic() !== said || boxOf(said).height < 16) throw new Error(`${at}: ohne die Karte steht der Satz zum Mikrofon nicht wieder da`);
      }
    });
  } finally {
    bar.done();
  }
}

/** Every count and kind of call in one window size. */
export async function checkTileButtons(signal: AbortSignal, size: Size): Promise<void> {
  const bar = isSlim(size) ? wholeBar(signal) : null;
  // The drawn camera makes a voice call one with a picture: there the bar has seven buttons.
  const withBar = (props: Partial<OverlayProps>): Partial<OverlayProps> => (bar
    ? { ...props, ...bar.props, localStream: props.mediaType === 'video' ? bar.props.localStream : null } : props);
  await inFrame(signal, size, 'always', async (page, draw) => {
    const wholeWindow = new DOMRect(0, 0, size[0], size[1]);
    for (const [call, props] of CALLS) {
      await breathe(signal, 4);
      draw(2, props);
      ringUncut(`${size.join('×')}, ${call}, 2 Personen`, page, gridOf(page).tiles[0]!);
    }
    for (const [call, props] of CALLS) for (const count of COUNTS) {
      const at = `${size.join('×')}, ${call}, ${count} Personen`;
      await breathe(signal, 4);
      draw(count, withBar(props));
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
    if (!bar) return;
    for (const [call, props] of CALLS) {
      const at = `${size.join('×')}, ${call}`;
      await breathe(signal, 4);
      draw(5, withBar(props));
      await checkBar(at, page, size, props.mediaType === 'video');
      for (const count of COUNTS) {
        await breathe(signal, 4);
        draw(count, { ...withBar(props), localStream: bar.props.localStream, micLoss: 'failed' });
        checkSentence(`${at}, ${count} Personen, Mikrofon verloren`, page);
      }
    }
  }).finally(() => bar?.done());
  if (NOTICE_SIZES.some(([width, height]) => width === size[0] && height === size[1])) await checkNotices(signal, size);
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

/**
 * 6963: what opens from the running call lies over its window. The add-participant
 * sheet lay behind it: nothing to see, and every button of the call dead. The real
 * call screen and the real sheets are drawn over the whole window, opened by the
 * call's own buttons; the sheet's cross and its field must be what a finger hits
 * there, and after closing the call's buttons are hit again. Nobody is invited.
 * First: nothing under the call takes the keyboard (6766), and the open sheet does.
 */
export async function checkSheetsOverCall(signal: AbortSignal): Promise<void> {
  await checkNothingBehindCall(signal);
  const [{ default: SpaceCallOverlay }, { default: AddParticipantSheet }] = await Promise.all([
    import('@/app/components/SpaceCallOverlay'), import('@/app/components/AddParticipantSheet'),
  ]);
  const bar = wholeBar(signal);
  const { host, root, done } = probeRoot(signal);
  const nothing = () => {};
  const since = Date.now();
  const Call = () => {
    const [adding, setAdding] = useState(false);
    return createElement(Fragment, null,
      createElement(SpaceCallOverlay, {
        callState: 'active', activeSince: since, mediaType: 'video', spaceName: 'Testlauf',
        participants: [0, 1].map((i) => ({ deviceId: `testlauf-call-tiles-${i}`, stream: null, screenStream: null })),
        localScreenStream: null, moderatorIds: [ME], myDeviceId: ME, isScreenSharing: false,
        getDisplayName: (id: string) => `Beispiel ${id.split('-').pop()}`, readAudioLevels: async () => new Map<string, number>(),
        onLeave: nothing, onToggleMic: () => false, onToggleCamera: () => false, onSetCamera: async () => false, onSwitchCamera: nothing,
        onToggleScreenShare: nothing, onMuteRemote: nothing, onKick: nothing,
        ...bar.props, localStream: null,
        onAddParticipant: () => setAdding(true),
      }),
      createElement(AddParticipantSheet, { open: adding, onClose: () => setAdding(false), onInvite: async () => 'Testlauf' }),
    );
  };
  const until = async (what: string, ready: () => boolean) => {
    for (const end = Date.now() + 10_000; !ready(); await wait(50)) {
      signal.throwIfAborted();
      if (Date.now() > end) throw new Error(what);
    }
  };
  // What is SEEN on top: an open sheet takes the taps from the call window, and a
  // hit test then looks through it, also at a sheet that lies hidden behind it.
  const hit = (el: Element) => {
    const b = boxOf(el);
    const body = document.body.style;
    const before = body.pointerEvents;
    body.pointerEvents = 'auto';
    const top = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
    body.pointerEvents = before;
    return !!top && el.contains(top);
  };
  const wordOf = (el: Element) => (el.getAttribute('aria-label') ?? el.textContent ?? '').trim();
  const inBar = (word: string) => [...host.querySelectorAll<HTMLElement>('[data-call-bar] button')].find((el) => wordOf(el) === word);
  try {
    flushSync(() => root.render(createElement(Call)));
    for (const [word, title] of [
      [i18n.t('call.addParticipant'), i18n.t('call.addParticipant')],
      [i18n.t('spaceCall.questions.buttonCount', { count: 1 }), i18n.t('spaceCall.questions.title')],
    ] as const) {
      await until(`„${word}“: die Knopfleiste des Anrufs steht nicht da`, () => !!host.querySelector('[data-call-bar] button'));
      const button = inBar(word);
      if (button) button.click();
      else {
        // A low window: the button stands in the bar's menu.
        host.querySelector('[data-call-bar] [aria-haspopup="menu"]')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
        const entry = () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((el) => wordOf(el) === word);
        await until(`„${word}“ steht weder in der Knopfleiste noch in ihrem Menü`, () => !!entry());
        entry()!.click();
      }
      const sheet = () => [...document.querySelectorAll<HTMLElement>('[role="dialog"][data-state="open"]')]
        .find((el) => (document.getElementById(el.getAttribute('aria-labelledby') ?? '')?.textContent ?? '').trim() === title);
      await until(`„${word}“ öffnet kein Blatt`, () => !!sheet());
      const close = () => [...sheet()!.querySelectorAll<HTMLElement>('button')].find((el) => wordOf(el) === i18n.t('common.close'));
      // The sheet slides in; once it stands, its cross is what a finger hits.
      await until(`„${word}“: das Blatt liegt hinter dem Anruf-Fenster`, () => { const x = close(); return !!x && hit(x); });
      // 6766: the call covers the app, not what it opened itself.
      const cross = close()!;
      cross.focus({ preventScroll: true });
      if (document.activeElement !== cross) throw new Error(`„${word}“: die Tastatur erreicht das Blatt nicht`);
      const field = sheet()!.querySelector('input,textarea');
      await until(`„${word}“: das Textfeld im Blatt ist verdeckt`, () => !field || !inside(boxOf(field), boxOf(sheet()!)) || hit(field));
      close()!.click();
      await until(`„${word}“: nach dem Schließen sind die Knöpfe des Anrufs nicht zu treffen`, () => {
        const last = [...host.querySelectorAll('[data-call-bar] button')].pop();
        return !sheet() && !!last && hit(last);
      });
    }
  } finally {
    done();
    bar.done();
  }
}

/**
 * 6766: while a call window covers the app, nothing under it takes the keyboard.
 * A page cannot press Tab itself, but Tab goes only where `focus()` goes too: so
 * every field and button of the page is tried. House, group and 1:1 window are
 * drawn where the app draws them (in its screen, at its root, at the body), voice
 * and video; afterwards the app takes the keyboard again. Last, one window goes
 * joining → active → leaving as a real call does: its buttons work in each state.
 */
export async function checkNothingBehindCall(signal: AbortSignal): Promise<void> {
  const [{ default: SpaceCallOverlay }, { default: CallOverlay }] = await Promise.all([
    import('@/app/components/SpaceCallOverlay'), import('@/app/components/CallOverlay'),
  ]);
  const nothing = () => {};
  const shell = document.querySelector('[data-banner-row]')?.parentElement ?? document.body;
  const group = (over: Partial<OverlayProps>) => createElement(SpaceCallOverlay, {
    callState: 'active', activeSince: Date.now(), mediaType: 'audio', spaceName: 'Testlauf',
    participants: [0, 1].map((i) => ({ deviceId: `testlauf-call-tiles-${i}`, stream: null, screenStream: null })),
    localStream: null, localScreenStream: null, moderatorIds: [ME], myDeviceId: ME, isScreenSharing: false,
    getDisplayName: (id: string) => `Beispiel ${id.split('-').pop()}`, readAudioLevels: async () => new Map<string, number>(),
    onLeave: nothing, onToggleMic: () => false, onToggleCamera: () => false, onSetCamera: async () => false, onSwitchCamera: nothing,
    onToggleScreenShare: nothing, onMuteRemote: nothing, onKick: nothing, onAddParticipant: nothing,
    ...over,
  });
  const single = (callType: 'audio' | 'video') => createElement(CallOverlay, {
    callState: 'active', activeSince: Date.now(), callType, contactName: 'Testlauf', contactAvatar: '',
    onAccept: nothing, onReject: nothing, onHangup: nothing, localStream: null, remoteStream: null, soundEnabled: false,
  });
  const cases = [
    ['Haus, Sprache', shell, () => group({})],
    ['Haus, Video', shell, () => group({ mediaType: 'video' })],
    ['Haus, Beitritt', shell, () => group({ callState: 'joining' })],
    ['Gruppe, Sprache', document.getElementById('root') ?? document.body, () => group({ ownTile: true })],
    ['Gruppe, Video', document.getElementById('root') ?? document.body, () => group({ ownTile: true, mediaType: 'video' })],
    ['Einzelanruf, Sprache', document.body, () => single('audio')],
    ['Einzelanruf, Video', document.body, () => single('video')],
  ] as const;
  const before = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const { root, done } = probeRoot(signal);
  // A stand-in chat inside the app, so there is always something to hide.
  const chat = document.createElement('div');
  chat.style.cssText = 'position:fixed;left:0;top:0;opacity:0.01';
  chat.innerHTML = '<button type="button">Testlauf</button><input aria-label="Testlauf">';
  shell.append(chat);
  const reached = (window: Element | null) => [...document.querySelectorAll<HTMLElement>('a[href],button,input,select,textarea,[tabindex]')].filter((el) => {
    // Seen with the call and usable with it: the window, banner row, call strip, toasts.
    if (window?.contains(el) || el.closest('[data-above-call]') || el.tabIndex < 0) return false;
    el.focus({ preventScroll: true });
    return document.activeElement === el;
  });
  const wordOf = (el: HTMLElement) => (el.getAttribute('aria-label') ?? el.textContent ?? '').trim() || el.tagName.toLowerCase();
  try {
    for (const [name, place, window] of cases) {
      await breathe(signal, 4);
      flushSync(() => root.render(createPortal(window(), place)));
      const call = [...place.children].filter((el) => el.matches('.inset-visible')).pop() ?? null;
      if (!call) throw new Error(`${name}: das Anruf-Fenster steht nicht da`);
      if (!call.contains(document.activeElement)) throw new Error(`${name}: die Tastatur steht beim Öffnen nicht im Anruf`);
      const behind = reached(call);
      if (behind.length) throw new Error(`${name}: hinter dem Anruf erreicht die Tastatur ${behind.length} Knöpfe und Felder, zuerst „${wordOf(behind[0])}“`);
      const own = call.querySelector<HTMLElement>('button');
      own?.focus({ preventScroll: true });
      if (!own || document.activeElement !== own) throw new Error(`${name}: die Tastatur erreicht die Knöpfe des Anrufs nicht`);
      flushSync(() => root.render(null));
      if (reached(null).filter((el) => chat.contains(el)).length !== 2) throw new Error(`${name}: nach dem Anruf nimmt die App die Tastatur nicht wieder an`);
    }
    // The same window through its states, never taken away in between.
    let left = 0;
    for (const [state, word, label] of [
      ['joining', 'Beitritt', i18n.t('spaceCall.cancel')], ['active', 'Anruf läuft', i18n.t('call.hangup')], ['leaving', 'Verlassen', null],
    ] as const) {
      const name = `Haus, vom Beitritt bis zum Verlassen (${word})`;
      flushSync(() => root.render(createPortal(group({ callState: state, onLeave: () => { left++; } }), shell)));
      // What the page itself does after a change (observers) and the window's fade.
      await wait(400);
      signal.throwIfAborted();
      const call = [...shell.children].filter((el) => el.matches('.inset-visible')).pop() ?? null;
      if (!call) throw new Error(`${name}: das Anruf-Fenster steht nicht da`);
      if (call.closest('[inert]')) throw new Error(`${name}: das Anruf-Fenster ist selbst gesperrt`);
      if (reached(call).length) throw new Error(`${name}: die Tastatur kommt hinter den Anruf`);
      if (!label) continue;
      const button = [...call.querySelectorAll<HTMLElement>('button')].find((el) => wordOf(el) === label);
      button?.focus({ preventScroll: true });
      if (!button || document.activeElement !== button) throw new Error(`${name}: die Tastatur erreicht „${label}“ nicht`);
      const b = boxOf(button);
      const top = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
      if (!top || !button.contains(top)) throw new Error(`${name}: „${label}“ ist nicht zu treffen`);
      const before = left;
      button.click();
      if (left !== before + 1) throw new Error(`${name}: „${label}“ tut nichts`);
    }
    flushSync(() => root.render(null));
    if (reached(null).filter((el) => chat.contains(el)).length !== 2) throw new Error('nach dem Verlassen nimmt die App die Tastatur nicht wieder an');
  } finally {
    done();
    chat.remove();
    before?.focus({ preventScroll: true });
  }
}
