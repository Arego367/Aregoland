/**
 * 6865 (card 0.1.1, card 5 5.5.1) — a page title that does not fit beside the
 * header's buttons runs onto a second line, then ends in dots; the header does
 * not get higher. The real `AppHeader` is drawn on a phone's width (360 px),
 * and the page before editing a series occurrence with a made-up appointment.
 * Nothing of the person's is read, nothing is stored or sent.
 *
 * 6910 — `largest`: at the phone's largest text size and display zoom (text 1.7
 * times, 339 px) a title that does not fit beside the buttons gets smaller,
 * only until it is whole.
 */
import { createElement } from 'react';
import { flushSync } from 'react-dom';
import i18n from '@/i18n/i18n';
import AppHeader from '@/app/components/AppHeader';
import { whenCards } from '@/app/lib/core/app-core';
import { probeRoot } from '@/app/lib/testmode/probe-root';

const PHONE = 'position:fixed;left:-10000px;top:0;width:360px;height:640px;visibility:hidden';
const SLACK = 1;
/** What a line box may stand past the clamp without a line being cut off. */
const INK = 4;

const SHORT = 'Alltag';
const LONG = 'Wiederkehrenden Termin bearbeiten';
const ENDLESS = 'Sommerfest der ganzen Nachbarschaft mit Kuchen, Musik und einem langen Abend am Feuer im Garten hinter dem Haus';
const ONE_WORD = 'Donaudampfschifffahrtsgesellschaftskapitänsmütze';

export type HeaderTitleStep = 'short' | 'long' | 'cut' | 'word' | 'series' | 'largest';

interface Drawn { header: DOMRect; title: DOMRect; lines: number; cutOff: number; sideways: number; menu: DOMRect }

function measure(host: ParentNode, text: string): Drawn {
  const header = host.querySelector<HTMLElement>('header');
  const h1 = header?.querySelector<HTMLElement>('h1');
  if (!header || !h1) throw new Error(`„${text}“: Kopf oder Titel fehlt`);
  if (h1.textContent !== text) throw new Error(`im Kopf steht „${h1.textContent}“ statt „${text}“`);
  const menu = header.querySelector<HTMLElement>('[data-app-menu="header"]');
  if (!menu) throw new Error(`„${text}“: das Profilbild fehlt`);
  const title = h1.getBoundingClientRect();
  const lineHeight = parseFloat(getComputedStyle(h1).lineHeight);
  return {
    header: header.getBoundingClientRect(), title,
    lines: Math.round(title.height / lineHeight),
    cutOff: h1.scrollHeight - h1.clientHeight,
    sideways: h1.scrollWidth - h1.clientWidth,
    menu: menu.getBoundingClientRect(),
  };
}

function draw(signal: AbortSignal, text: string): Drawn {
  const nothing = () => {};
  const { host, root, done } = probeRoot(signal, PHONE);
  try {
    flushSync(() => root.render(createElement(AppHeader, {
      title: text, onBack: nothing, onOpenProfile: nothing, onOpenQRCode: nothing, onOpenSettings: nothing,
    })));
    return measure(host, text);
  } finally { done(); }
}

/** The title lies whole inside the header, off the profile picture, and the header is as high as with a short one. */
function stands(text: string, d: Drawn, height: number): void {
  if (Math.abs(d.header.height - height) > SLACK) throw new Error(`„${text}“: der Kopf ist ${d.header.height} px hoch statt ${height}`);
  if (d.title.top < d.header.top - SLACK || d.title.bottom > d.header.bottom + SLACK) {
    throw new Error(`„${text}“: der Titel (${d.title.height} px) ragt aus dem Kopf (${d.header.height} px)`);
  }
  if (Math.min(d.title.right, d.menu.right) - Math.max(d.title.left, d.menu.left) > SLACK) throw new Error(`„${text}“: der Titel läuft unter das Profilbild`);
  if (d.sideways > SLACK) throw new Error(`„${text}“: der Titel ist an der Seite abgeschnitten (${d.sideways} px)`);
}

const LARGEST = 'position:fixed;left:-10000px;top:0;width:339px;height:600px;visibility:hidden;--text-lg:calc(1.125rem * 1.7)';
const nothing = () => {};
/** Each title with the buttons its own page has beside it. */
const LARGEST_TITLES = [
  { text: 'Menschen', buttons: 4, beside: { peopleTools: { searchOpen: false, onSearch: nothing, onSettings: nothing } } },
  { text: 'Entdecken', buttons: 3, beside: { discoverTools: { onSettings: nothing } } },
  { text: 'Aus eigener Cloud zurückholen', buttons: 2, beside: {} },
];
/** The smallest size a shrunk title may have, in shown pixels. */
const LEAST_PX = 16;

function largest(signal: AbortSignal): void {
  const base = { onBack: nothing, onOpenProfile: nothing, onOpenQRCode: nothing, onOpenSettings: nothing };
  const height = draw(signal, SHORT).header.height;
  for (const { text, buttons: count, beside } of LARGEST_TITLES) {
    const { host, root, done } = probeRoot(signal, LARGEST);
    try {
      flushSync(() => root.render(createElement(AppHeader, {
        ...base, title: text, ...beside,
      })));
      const d = measure(host, text);
      stands(text, d, height);
      const h1 = host.querySelector<HTMLElement>('header h1')!;
      if (d.lines > 2 || d.cutOff > INK) throw new Error(`„${text}“ ist abgeschnitten (${d.lines} Zeilen, ${d.cutOff} px)`);
      const px = parseFloat(getComputedStyle(h1).fontSize);
      if (px < LEAST_PX - 0.1) throw new Error(`„${text}“ ist nur ${px} px groß`);
      const node = h1.firstChild as Text;
      for (const word of text.matchAll(/\S+/g)) {
        const range = document.createRange();
        range.setStart(node, word.index);
        range.setEnd(node, word.index + word[0].length);
        if (range.getClientRects().length !== 1) throw new Error(`„${word[0]}“ ist auf zwei Zeilen geteilt`);
      }
      const box = host.getBoundingClientRect();
      const buttons = [...host.querySelectorAll<HTMLElement>('header button')];
      if (buttons.length !== count) throw new Error(`„${text}“: ${buttons.length} Knöpfe statt ${count}`);
      for (const b of buttons) {
        const at = b.getBoundingClientRect();
        if (at.left < box.left - SLACK || at.right > box.right + SLACK) throw new Error(`„${text}“: ein Knopf ragt aus dem Bild`);
        if (Math.min(d.title.right, at.right) - Math.max(d.title.left, at.left) > SLACK) throw new Error(`„${text}“ läuft unter einen Knopf`);
      }
    } finally { done(); }
  }
}

async function series(signal: AbortSignal): Promise<void> {
  await whenCards();
  const { EventFormModal } = await import('@/app/components/CalendarScreen');
  const nothing = () => {};
  const initial = {
    id: 'tm-header-title-6865', title: 'Prüf-Serie', date: '2026-12-07', startTime: '15:30', duration: '1h',
    reminder: 'none', color: 'blue', rrule: 'FREQ=WEEKLY',
  } as unknown as Parameters<typeof EventFormModal>[0]['initial'];
  const { root, done } = probeRoot(signal, PHONE);
  try {
    flushSync(() => root.render(createElement(EventFormModal, {
      initial, instanceDate: '2026-12-14', defaultDate: '2026-12-14', onSave: nothing, onClose: nothing,
    })));
    // The form is a page of its own on the body: hidden before anybody sees it.
    const page = document.querySelector<HTMLElement>('[data-event-scope-page]');
    if (!page) throw new Error('die Frage „nur dieser oder alle“ kommt nicht');
    const whole = page.closest<HTMLElement>('body > *') ?? page;
    whole.style.visibility = 'hidden';
    const got = page.querySelector('header h1')?.textContent ?? '';
    if (got !== i18n.t('calendar.editEvent')) throw new Error(`im Kopf steht „${got}“ statt „${i18n.t('calendar.editEvent')}“`);
    const head = page.querySelector('section h3')?.textContent ?? '';
    if (head !== i18n.t('calendar.recurEditPromptHint')) throw new Error(`über den Zeilen steht „${head}“`);
    const rows = page.querySelectorAll('section button').length;
    if (rows !== 3) throw new Error(`${rows} Zeilen statt 3`);
  } finally { done(); }
}

export async function checkHeaderTitle(step: HeaderTitleStep, signal: AbortSignal): Promise<void> {
  if (step === 'series') return series(signal);
  if (step === 'largest') return largest(signal);
  const short = draw(signal, SHORT);
  if (step === 'short') {
    if (short.lines !== 1) throw new Error(`„${SHORT}“ steht auf ${short.lines} Zeilen`);
    stands(SHORT, short, short.header.height);
    return;
  }
  const text = step === 'long' ? LONG : step === 'cut' ? ENDLESS : ONE_WORD;
  const d = draw(signal, text);
  stands(text, d, short.header.height);
  if (d.lines !== 2) throw new Error(`„${text}“ steht auf ${d.lines} Zeile(n) statt 2`);
  if (step === 'long' && d.cutOff > INK) throw new Error(`„${text}“ ist nach zwei Zeilen abgeschnitten (${d.cutOff} px)`);
}
