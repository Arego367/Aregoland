/**
 * 6748 (card 0 0.1.27) — white text on a picture is readable over the worst
 * picture, a white one: 4.5:1 at least, carried by a surface of its own and
 * never by the fading scrim alone. The real surfaces are drawn off-screen on a
 * phone's width with a white picture laid in: the building block itself, the
 * titles on pictures and videos of a public house page, the caption of the card
 * „An diesem Tag“. The pictures are data addresses: nothing is fetched, stored
 * or sent, and nothing of the person's is read.
 */
import { createElement, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { MediaLabel, MEDIA_SURFACE, MEDIA_SURFACE_ON } from '@/app/components/MediaOverlay';
import OnThisDayCaption from '@/app/components/OnThisDayCaption';
import PublicSpace, { type PublicSpaceData } from '@/app/components/PublicSpace';
import { breathe, probeRoot } from '@/app/lib/testmode/probe-root';
import { loadPageWords, pageLanguage, pageWord } from '@/public-page/words';

const PHONE = 'position:fixed;left:-10000px;top:0;width:320px;height:700px;overflow:hidden;visibility:hidden';
/** WCAG AA for text. */
const LEAST = 4.5;
/** Layout rounding. */
const SLACK = 0.6;

const WHITE_PICTURE = 'data:image/gif;base64,R0lGODlhAQABAIAAAP///wAAACwAAAAAAQABAAACAkQBADs=';
/** No film: the player stays empty, its title stands over it all the same. */
const NO_FILM = 'data:video/mp4;base64,AAAA';
const SHORT = 'Garten';
const LONG = 'Unser Sommerfest im großen Garten mit allen Nachbarn';
const ONE_WORD = 'IMG_20251018_123456789_HDR_bearbeitet';

export type MediaCaptionStep = 'surface' | 'page' | 'moment';

export async function checkMediaCaption(step: MediaCaptionStep, signal: AbortSignal): Promise<void> {
  await breathe(signal);
  if (step === 'surface') surface(signal);
  else if (step === 'page') await page(signal);
  else moment(signal);
}

/** Paints the colours over one another, as the browser does it, and reads the light of the result (WCAG). */
function light(layers: readonly string[]): number {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1;
  const paint = canvas.getContext('2d', { willReadFrequently: true });
  if (!paint) throw new Error('keine Zeichenfläche — nichts gemessen');
  for (const colour of layers) {
    // A colour the canvas does not know leaves the one before standing.
    paint.fillStyle = '#010203';
    paint.fillStyle = colour;
    if (paint.fillStyle === '#010203') throw new Error(`die Farbe „${colour}“ ist nicht lesbar — nichts gemessen`);
    paint.fillRect(0, 0, 1, 1);
  }
  const [r, g, b] = [...paint.getImageData(0, 0, 1, 1).data].map((v) => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

/** The surfaces a text stands on, from the picture up. A scrim is a neighbour, not a surface: it does not count. */
function under(text: Element, area: Element): string[] {
  const found: string[] = [];
  for (let el: Element | null = text; el && el !== area; el = el.parentElement) found.unshift(getComputedStyle(el).backgroundColor);
  return found;
}

/** Every text in `area` is readable over a picture of the colour, and stands inside `area`. Returns how many there were. */
function readable(at: string, area: HTMLElement, picture: string): number {
  const box = area.getBoundingClientRect();
  const texts = [...area.querySelectorAll<HTMLElement>('*')].filter((el) => [...el.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && n.textContent?.trim()));
  for (const el of texts) {
    const said = `${at}, „${el.textContent?.trim().slice(0, 30)}“`;
    const ground = [picture, ...under(el, area)];
    const [a, b] = [light(ground), light([...ground, getComputedStyle(el).color])];
    const contrast = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    if (contrast < LEAST) throw new Error(`${said}: Kontrast nur ${contrast.toFixed(2)} statt ${LEAST}`);
    const t = el.getBoundingClientRect();
    if (t.width < 1 || t.height < 1) throw new Error(`${said}: ist nicht zu sehen`);
    if (t.left < box.left - SLACK || t.right > box.right + SLACK || t.top < box.top - SLACK || t.bottom > box.bottom + SLACK) throw new Error(`${said}: ragt aus dem Bild`);
  }
  return texts.length;
}

function drawn(signal: AbortSignal, node: ReactNode, look: (host: HTMLElement) => void): void {
  const { host, root, done } = probeRoot(signal, PHONE, { 'aria-hidden': 'true', inert: '' });
  try {
    flushSync(() => root.render(node));
    look(host);
  } finally { done(); }
}

/** The building block: label, plain surface and the switched-on one, over white and over black. */
function surface(signal: AbortSignal): void {
  drawn(signal, createElement('div', { className: 'relative' },
    createElement(MediaLabel, null, SHORT),
    createElement('span', { className: MEDIA_SURFACE }, SHORT),
    createElement('span', { className: MEDIA_SURFACE_ON }, SHORT)), (host) => {
    const area = host.firstElementChild as HTMLElement;
    for (const [name, colour] of [['weißes Bild', '#ffffff'], ['schwarzes Bild', '#000000']] as const) {
      const n = readable(name, area, colour);
      if (n !== 3) throw new Error(`${name}: ${n} Aufschriften statt 3`);
    }
  });
}

const file = (title: string, name: string, address: string): NonNullable<PublicSpaceData['downloads']>[number] => ({
  entry_id: name, title, description: null, version: null, file_name: name, size_bytes: 1_500_000,
  content_hash: '', public_url: address, seal_json: null, updated_at: '2026-12-01T10:00:00Z',
});

const HOUSE: PublicSpaceData = {
  slug: 'testlauf',
  space: { id: 'testlauf', name: 'Testlauf', description: '', language: 'de', tags: [], created_at: '2026-12-01', al_h_id: null },
  impressum: { name: 'Testlauf', address: 'Testlauf', contact: 'Testlauf' },
  granted_at: '2026-12-01',
  events: [],
  downloads: [
    file(SHORT, 'a.gif', WHITE_PICTURE), file(LONG, 'b.gif', WHITE_PICTURE), file(ONE_WORD, 'c.gif', WHITE_PICTURE),
    file(SHORT, 'd.mp4', NO_FILM), file(LONG, 'e.mp4', NO_FILM),
  ],
  site: { blocks: { dateien: {} } },
};

/** The public house page: pictures and videos, all loaded. */
async function page(signal: AbortSignal): Promise<void> {
  await loadPageWords(pageLanguage());
  signal.throwIfAborted();
  drawn(signal, createElement(PublicSpace, { slug: 'testlauf', vorgelegt: { data: HOUSE, fenster: 'dateien' } }), (host) => {
    const all = [...host.querySelectorAll('button')].find((b) => b.textContent?.trim() === pageWord('loadAll'));
    if (!all) throw new Error('der Knopf „Alle laden“ fehlt');
    flushSync(() => all.click());
    const pictures = [...host.querySelectorAll('img')].filter((i) => i.src === WHITE_PICTURE).map((i) => i.parentElement!);
    const films = [...host.querySelectorAll('video')].map((v) => v.parentElement!);
    if (pictures.length !== 3 || films.length !== 2) throw new Error(`${pictures.length} Bilder und ${films.length} Videos statt 3 und 2`);
    for (const [name, areas] of [['Bild', pictures], ['Video', films]] as const) {
      for (const area of areas) if (!readable(name, area, '#ffffff')) throw new Error(`${name} ohne Titel`);
    }
  });
}

/** The caption of „An diesem Tag“, short and with many years. */
function moment(signal: AbortSignal): void {
  for (const years of [[2025], [2025, 2024, 2023, 2022, 2021, 2020, 2019, 2018, 2017, 2016, 2015, 2014]]) {
    drawn(signal, createElement('div', { className: 'relative aspect-video' },
      createElement(OnThisDayCaption, { day: '18. September', count: 118, years })), (host) => {
      const n = readable(`${years.length} Jahre`, host.firstElementChild as HTMLElement, '#ffffff');
      if (n !== 2) throw new Error(`${years.length} Jahre: ${n} Zeilen statt 2`);
    });
  }
}
