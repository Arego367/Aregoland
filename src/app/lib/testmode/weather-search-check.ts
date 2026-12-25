/**
 * 6882 — the city search of the weather screen (card 3 3.5) with the on-screen
 * keyboard open, run by `location.weather-search`: the real screen, the real search
 * window, made-up hits. Only the answer of the place search is stood in for, and the
 * keyboard by its inset. No hit is taken, so the person's places stay as they are.
 */

import { createElement } from 'react';
import { flushSync } from 'react-dom';
import i18n from '@/i18n/i18n';
import WeatherScreen from '@/app/components/WeatherScreen';
import { probeRoot } from '@/app/lib/testmode/probe-root';

const t = (k: string) => i18n.t(k) as string;
const HITS = 10;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function until<T>(what: string, signal: AbortSignal, get: () => T | null | undefined | false): Promise<T> {
  for (const end = Date.now() + 8_000; Date.now() < end; await wait(100)) {
    signal.throwIfAborted();
    const got = get();
    if (got) return got;
  }
  const last = get(); // 7037: it may have come after the last look
  if (last) return last;
  throw new Error(`${what} kommt nicht`);
}

const byText = (root: ParentNode, css: string, text: string) =>
  [...root.querySelectorAll<HTMLElement>(css)].find((el) => (el.textContent ?? '').trim() === text);

export interface WeatherSearchRun {
  open(): Promise<void>;
  hits(): Promise<void>;
  view(): Promise<void>;
  close(): Promise<void>;
  done(): void;
}

export function weatherSearchRun(signal: AbortSignal): WeatherSearchRun {
  const probe = probeRoot(signal, 'position:fixed;left:-10000px;top:0;width:360px;height:640px;overflow:auto');
  const html = document.documentElement;
  const insetBefore = html.style.getPropertyValue('--kb-inset');
  const realFetch = window.fetch;
  const standIn: typeof window.fetch = (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (!url.includes('/weather/geocoding')) return realFetch.call(window, input, init);
    const results = Array.from({ length: HITS }, (_, i) => ({ name: `Teststadt ${i + 1}`, country: 'Testland', latitude: 10 + i, longitude: 10 }));
    return Promise.resolve(new Response(JSON.stringify({ results }), { status: 200, headers: { 'content-type': 'application/json' } }));
  };
  const field = () => [...document.querySelectorAll<HTMLInputElement>('[role="dialog"] input')].find((el) => el.getAttribute('aria-label') === t('weather.searchPlaceholder'));
  const card = () => field()?.closest<HTMLElement>('[role="dialog"]') ?? null;
  const hitRows = () => [...(card()?.querySelectorAll<HTMLElement>('button') ?? [])].filter((b) => (b.textContent ?? '').startsWith('Teststadt'));
  const cross = () => [...(card()?.querySelectorAll<HTMLElement>('button') ?? [])].find((b) => b.getAttribute('aria-label') === t('common.close'));
  let over = false;
  const done = () => {
    if (over) return;
    over = true;
    signal.removeEventListener('abort', done);
    if (window.fetch === standIn) window.fetch = realFetch;
    if (insetBefore) html.style.setProperty('--kb-inset', insetBefore);
    else html.style.removeProperty('--kb-inset');
    probe.done();
  };
  signal.addEventListener('abort', done, { once: true });

  return {
    done,
    async open() {
      const no = () => {};
      flushSync(() => probe.root.render(createElement(WeatherScreen, { onBack: no, onOpenProfile: no, onOpenQRCode: no, onOpenSettings: no })));
      // Without a place the button stands on the screen, with one behind the plus tile.
      const plain = await until('der Weg zur Stadtsuche', signal, () =>
        byText(probe.host, 'button', t('weather.addByCity')) ?? byText(probe.host, 'button', t('weather.addLocation')));
      if ((plain.textContent ?? '').trim() === t('weather.addByCity')) plain.click();
      else {
        plain.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerType: 'touch', button: 0 }));
        plain.click();
        (await until('der Eintrag für die Stadtsuche', signal, () => byText(document, '[role="menuitem"]', t('weather.addByCity')))).click();
      }
      await until('das Suchfenster', signal, field);
    },
    async hits() {
      window.fetch = standIn;
      const input = field();
      if (!input) throw new Error('das Suchfeld ist weg');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'Teststadt');
      input.dispatchEvent(new Event('input', { bubbles: true }));
      await until('die Trefferliste', signal, () => hitRows().length === HITS);
    },
    async view() {
      const inset = Math.round(window.innerHeight * 0.45);
      html.style.setProperty('--kb-inset', `${inset}px`);
      // The window glides to its new place.
      await wait(700);
      const top = Number.parseFloat(html.style.getPropertyValue('--banner-row-bottom')) || 0;
      const bottom = window.innerHeight - inset;
      const free = `frei ist ${Math.round(top)}–${bottom}`;
      const list = hitRows()[0]?.parentElement;
      const parts: Array<[string, HTMLElement | null | undefined]> = [['das Suchfeld', field()], ['das Schließen-Kreuz', cross()], ['der erste Treffer', hitRows()[0]]];
      for (const [name, el] of parts) {
        if (!el) throw new Error(`${name} fehlt`);
        const r = el.getBoundingClientRect();
        // A very low window (a phone on its side) has no room for a whole hit.
        if (name === 'der erste Treffer' && bottom - top < 190) continue;
        const end = el === hitRows()[0] && list ? Math.min(bottom, list.getBoundingClientRect().bottom) : bottom;
        if (r.top < top - 1 || r.bottom > end + 1) throw new Error(`${name} steht bei ${Math.round(r.top)}–${Math.round(r.bottom)}, zu sehen ist es bis ${Math.round(end)}, ${free}`);
        const at = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        if (at && !el.contains(at) && !at.contains(el) && !at.closest('[data-app-toast]')) throw new Error(`auf ${name} liegt etwas anderes: ${at.tagName}`);
      }
    },
    async close() {
      const x = cross();
      if (!x) throw new Error('das Schließen-Kreuz fehlt');
      x.click();
      await until('das Schließen', signal, () => !field());
    },
  };
}
