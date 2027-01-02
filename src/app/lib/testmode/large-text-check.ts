/**
 * 7295 — at the largest text on a narrow phone nothing leaves the screen and no
 * text runs over the edge of its box. Real pages and building blocks are drawn
 * off-screen, 320 px wide, with every text size of the app doubled (Android's
 * largest font and largest display size together), and every text and control
 * in them is measured. A row that scrolls sideways by itself and a text that
 * ends in dots are meant that way. Nothing of the person's is changed, nothing
 * is sent.
 */
import { createElement, type ReactElement } from 'react';
import { flushSync } from 'react-dom';
import { whenCards } from '@/app/lib/core/app-core';
import { breathe, probeRoot } from '@/app/lib/testmode/probe-root';

const WIDTH = 320;
const TIMES = 2;
/** The app's text sizes in rem. */
const SIZES = { xs: 0.75, sm: 0.875, base: 1, lg: 1.125, xl: 1.25, '2xl': 1.5, '3xl': 1.875, '4xl': 2.25, '5xl': 3 };
const LARGEST = `position:fixed;left:-10000px;top:0;width:${WIDTH}px;height:690px;visibility:hidden;font-size:${TIMES}rem;`
  + Object.entries(SIZES).map(([name, rem]) => `--text-${name}:${rem * TIMES}rem`).join(';');
const SLACK = 1;
/** How long a page may take until it stands. */
const PAGE_MS = 6_000;
/** Room for what a page fills in right after it stands. */
const SETTLE_MS = 250;

export type LargeTextStep = 'day' | 'discover' | 'card' | 'blocks' | 'pages';

const nothing = () => {};
const MENU = { onBack: nothing, onOpenProfile: nothing, onOpenQRCode: nothing, onOpenSettings: nothing };
const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const shown = (text: string) => `„${text.trim().replace(/\s+/g, ' ').slice(0, 40)}“`;

/** What the eye never sees: measuring copies and texts only for a screen reader. */
const UNSEEN = '.sr-only, .invisible, script, style';

interface Around { scrolls: boolean; dots: boolean; box: DOMRect | null }

/** The boxes around an element, up to the page: does one scroll sideways or end in dots, and the nearest painted or clipping one. */
function around(el: HTMLElement, host: HTMLElement): Around {
  let box: DOMRect | null = null;
  for (let at: HTMLElement | null = el; at && at !== host; at = at.parentElement) {
    const css = getComputedStyle(at);
    const clips = css.overflowX !== 'visible';
    if (clips && !/auto|scroll/.test(css.overflowY) && /auto|scroll/.test(css.overflowX)) return { scrolls: true, dots: false, box };
    if (clips && (css.textOverflow === 'ellipsis' || (css.webkitLineClamp || 'none') !== 'none')) return { scrolls: false, dots: true, box };
    const edged = parseFloat(css.borderLeftWidth) > 0 && parseFloat(css.borderRightWidth) > 0;
    // A round picture with initials fits its letters on its own (7273).
    const round = parseFloat(css.borderTopLeftRadius) >= 9999 || css.borderTopLeftRadius.endsWith('%');
    if (!box && !round && (edged || clips)) box = at.getBoundingClientRect();
  }
  return { scrolls: false, dots: false, box };
}

/** Throws at the first text or control that leaves the screen or its box. Returns how many texts it looked at. */
function insideAll(host: HTMLElement, where: string): number {
  const screen = host.getBoundingClientRect();
  const out = (r: DOMRect, edge: DOMRect) => Math.round(Math.max(r.right - edge.right, edge.left - r.left));
  const walk = document.createTreeWalker(host, NodeFilter.SHOW_TEXT);
  let looked = 0;
  for (let node = walk.nextNode(); node; node = walk.nextNode()) {
    const el = node.parentElement;
    const text = node.textContent ?? '';
    if (!el || !text.trim() || el.closest(UNSEEN)) continue;
    const range = document.createRange();
    range.selectNodeContents(node);
    const ink = range.getBoundingClientRect();
    if (ink.width <= 1 || ink.height <= 1) continue;
    looked += 1;
    const { scrolls, dots, box } = around(el, host);
    if (scrolls || dots) continue;
    if (out(ink, screen) > SLACK) throw new Error(`${where}: ${shown(text)} ragt ${out(ink, screen)} px aus dem Bild`);
    if (box && out(ink, box) > SLACK) throw new Error(`${where}: ${shown(text)} läuft ${out(ink, box)} px über seinen Kasten`);
  }
  for (const el of host.querySelectorAll<HTMLElement>('button, input, textarea, [role="switch"]')) {
    const r = el.getBoundingClientRect();
    if (r.width <= 1 || el.closest(UNSEEN) || around(el, host).scrolls) continue;
    if (out(r, screen) > SLACK) throw new Error(`${where}: der Knopf ${shown(el.getAttribute('aria-label') ?? el.textContent ?? '')} ragt ${out(r, screen)} px aus dem Bild`);
  }
  return looked;
}

/** Draws a page, waits until its title stands and looks at it. Without a title the account may not see the page: nothing to look at. */
async function page(signal: AbortSignal, where: string, draw: () => ReactElement, look: (host: HTMLElement) => void = () => {}): Promise<boolean> {
  await breathe(signal);
  const { host, root, done } = probeRoot(signal, LARGEST);
  try {
    flushSync(() => root.render(draw()));
    const until = performance.now() + PAGE_MS;
    while (!host.querySelector('header') && host.childElementCount > 0 && performance.now() < until) {
      await wait(50);
      signal.throwIfAborted();
    }
    if (host.childElementCount === 0) return false;
    await wait(SETTLE_MS);
    signal.throwIfAborted();
    if (insideAll(host, where) === 0) throw new Error(`${where}: die Seite ist leer`);
    look(host);
    return true;
  } finally { done(); }
}

async function day(signal: AbortSignal): Promise<void> {
  await whenCards();
  const { default: CalendarScreen } = await import('@/app/components/CalendarScreen');
  await page(signal, 'Alltag', () => createElement(CalendarScreen, MENU), (host) => {
    const date = host.querySelector<HTMLElement>('[data-bar-date]');
    if (!date?.textContent?.trim()) throw new Error('Alltag: in der Leiste steht kein Datum');
    const beside = [host.querySelector('[data-bar-heute]'), host.querySelector('[role="tablist"]')];
    const d = date.getBoundingClientRect();
    for (const other of beside) {
      const o = other?.getBoundingClientRect();
      if (!o) throw new Error('Alltag: in der Leiste fehlen „Heute“ oder die Reiter');
      if (Math.min(d.right, o.right) - Math.max(d.left, o.left) > SLACK && Math.min(d.bottom, o.bottom) - Math.max(d.top, o.top) > SLACK) {
        throw new Error('Alltag: das Datum liegt über einem anderen Knopf der Leiste');
      }
    }
  });
}

/** Draws building blocks in a page's column (16 px to each edge). */
function column(signal: AbortSignal, where: string, content: ReactElement, look: (host: HTMLElement) => void = () => {}): void {
  const { host, root, done } = probeRoot(signal, LARGEST);
  try {
    flushSync(() => root.render(createElement('div', { className: 'px-4 space-y-4' }, content)));
    if (insideAll(host, where) === 0) throw new Error(`${where}: nichts gezeichnet`);
    look(host);
  } finally { done(); }
}

async function card(signal: AbortSignal): Promise<void> {
  const { WeekPlanImpulse } = await import('@/app/components/WeekPlanDialog');
  column(signal, 'Wochenkarte', createElement(WeekPlanImpulse, { onStart: nothing, onLater: nothing }), (host) => {
    const title = host.querySelector<HTMLElement>('[data-status-title]');
    if (!title) throw new Error('Wochenkarte: die Überschrift fehlt');
    const box = title.getBoundingClientRect();
    if (box.width < WIDTH / 2) throw new Error(`Wochenkarte: für die Überschrift bleiben nur ${Math.round(box.width)} px`);
    for (const button of host.querySelectorAll('button')) {
      if (button.getBoundingClientRect().top < box.bottom) throw new Error(`Wochenkarte: ${shown(button.textContent ?? '')} steht neben der Überschrift`);
    }
  });
}

async function blocks(signal: AbortSignal): Promise<void> {
  const [{ default: ChoicePills }, { default: Tabs }, { default: MultiSelect }, { default: Button }, { default: TextField }] = await Promise.all([
    import('@/app/components/ChoicePills'), import('@/app/components/Tabs'), import('@/app/components/MultiSelect'),
    import('@/app/components/Button'), import('@/app/components/TextField'),
  ]);
  const choices = ['Kürzeste zuerst', 'Längste zuerst', 'Umstritten'].map((label) => ({ value: label, label }));
  const week = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'].map((label, value) => ({ value, label }));
  const name = 'Testlauf';
  column(signal, 'Auswahl-Knöpfe', createElement(ChoicePills<string>, { options: choices, value: null, onChange: nothing, ariaLabel: name }));
  column(signal, 'Reiter', createElement(Tabs<string>, { options: choices, value: choices[0].value, onChange: nothing, ariaLabel: name }));
  column(signal, 'Wochentage', createElement(MultiSelect<number>, { options: week, value: [0], onChange: nothing, ariaLabel: name }));
  column(signal, 'Knöpfe nebeneinander', createElement('div', { className: 'button-row gap-2' },
    createElement(Button, { variant: 'secondary', className: 'flex-1' }, 'Abbrechen'),
    createElement(Button, { className: 'flex-1' }, 'Speichern')), (host) => {
    for (const button of host.querySelectorAll('button')) {
      const range = document.createRange();
      range.selectNodeContents(button);
      const tops = new Set([...range.getClientRects()].map((r) => Math.round(r.top)));
      if (tops.size !== 1) throw new Error(`${shown(button.textContent ?? '')} ist auf ${tops.size} Zeilen geteilt`);
    }
  });
  column(signal, 'Uhrzeiten nebeneinander', createElement('div', { className: 'pair-grid gap-2' },
    createElement(TextField, { form: 'time', label: 'Von', value: '09:00', onChange: nothing } as never),
    createElement(TextField, { form: 'time', label: 'Bis', value: '10:00', onChange: nothing } as never)), (host) => {
    for (const field of host.querySelectorAll('input')) {
      if (field.scrollWidth > field.clientWidth + SLACK) throw new Error(`die Uhrzeit „${field.value}“ ist abgeschnitten`);
    }
  });
}

async function pages(signal: AbortSignal): Promise<void> {
  await whenCards();
  const [{ default: CookingScreen }, { default: MoneyScreen }, { default: HelpScreen }, { default: SettingsScreen }] = await Promise.all([
    import('@/app/components/CookingScreen'), import('@/app/components/MoneyScreen'),
    import('@/app/components/HelpScreen'), import('@/app/components/SettingsScreen'),
  ]);
  await page(signal, 'Kochen', () => createElement(CookingScreen, MENU));
  await page(signal, 'Geld', () => createElement(MoneyScreen, MENU));
  await page(signal, 'Hilfe', () => createElement(HelpScreen, MENU));
  await page(signal, 'Einstellungen', () => createElement(SettingsScreen, MENU));
}

/** False: this account may not see the page. */
export async function checkLargeText(step: LargeTextStep, signal: AbortSignal): Promise<boolean> {
  if (step === 'day') await day(signal);
  else if (step === 'card') await card(signal);
  else if (step === 'blocks') await blocks(signal);
  else if (step === 'pages') await pages(signal);
  else {
    const { default: DiscoverScreen } = await import('@/app/components/DiscoverScreen');
    return page(signal, 'Entdecken', () => createElement(DiscoverScreen, { ...MENU, onOpenDiscoverSettings: nothing }));
  }
  return true;
}
