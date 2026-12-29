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
 *
 * 7189 — `chat`, `channel`: on narrow phones (320, 339, 375 px) the header of a
 * chat and of a house channel keeps the first letters of the name, at „Normal"
 * and „Sehr groß" and with the largest own picture, and every button its 44 px.
 * The real chat screen is drawn for a made-up contact.
 */
import { createElement, type ReactElement } from 'react';
import { flushSync } from 'react-dom';
import i18n from '@/i18n/i18n';
import AppHeader from '@/app/components/AppHeader';
import ChannelHeadTitle from '@/app/components/ChannelHeadTitle';
import { clearChatLocal } from '@/app/lib/chats';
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

export type HeaderTitleStep = 'short' | 'long' | 'cut' | 'word' | 'series' | 'largest' | 'chat' | 'channel';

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

/** The app's own text sizes (theme.ts), as the header's roles come out of them. */
const TALK_SIZES = [{ word: 'Normal', rem: 16 }, { word: 'Sehr groß', rem: 20 }] as const;
/** The largest own picture one can choose (header-appearance.ts). */
const LARGEST_PICTURE = 60;
/** So many letters of the name stand there at least before its dots, by the header's width. */
type Letters = readonly (readonly [width: number, letters: number])[];
const CHAT_LETTERS: Letters = [[320, 2], [339, 3], [375, 3]];
const CHANNEL_LETTERS: Letters = [[320, 1], [339, 2], [375, 3]];

/**
 * A conversation's header at both text sizes and the largest own picture: the
 * name on one line with its first letters, every button whole on the screen and
 * apart from the name.
 */
function talk(signal: AbortSignal, where: string, name: string, letters: Letters, buttons: number, page: () => ReactElement): void {
  for (const { word, rem } of TALK_SIZES) for (const [width, least] of letters) {
    const at = `${where}, ${width} px, Schrift „${word}“`;
    const { host, root, done } = probeRoot(signal, `position:fixed;left:-10000px;top:0;width:${width}px;height:600px;visibility:hidden;--spacing:${rem / 4}px;--text-lg:${rem * 1.125}px`);
    try {
      flushSync(() => root.render(page()));
      // The chosen size stands as the picture's own style; the person's choice stays untouched.
      const picture = host.querySelector<HTMLElement>('header [data-app-menu="header"]');
      if (!picture) throw new Error(`${at}: das Profilbild fehlt`);
      // Without its transition: the size would only arrive after the look at it.
      picture.style.transition = 'none';
      picture.style.width = picture.style.height = `${LARGEST_PICTURE}px`;
      const header = host.querySelector<HTMLElement>('header')!;
      const h1 = header.querySelector<HTMLElement>('h1');
      if (h1?.textContent !== name) throw new Error(`${at}: im Kopf steht „${h1?.textContent}“ statt „${name}“`);
      const title = h1.getBoundingClientRect();
      const style = getComputedStyle(h1);
      const pen = document.createElement('canvas').getContext('2d')!;
      pen.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
      const needs = pen.measureText(`${name.slice(0, least)}…`).width;
      if (title.width < needs) throw new Error(`${at}: der Name hat ${Math.round(title.width)} px, für ${least} Buchstaben braucht er ${Math.round(needs)}`);
      if (Math.round(title.height / parseFloat(style.lineHeight)) !== 1) throw new Error(`${at}: der Name steht auf mehreren Zeilen`);
      const box = header.getBoundingClientRect();
      const small = [...header.querySelectorAll<HTMLElement>('button')].filter((b) => !b.contains(h1));
      if (small.length !== buttons) throw new Error(`${at}: ${small.length} Knöpfe statt ${buttons}`);
      for (const b of small) {
        const r = b.getBoundingClientRect();
        if (r.width < 44 - 0.1 || r.height < 44 - 0.1) throw new Error(`${at}: ein Knopf ist nur ${Math.round(r.width)} × ${Math.round(r.height)} px groß`);
        if (r.left < box.left - SLACK || r.right > box.right + SLACK) throw new Error(`${at}: ein Knopf ragt aus dem Bild`);
        if (Math.min(title.right, r.right) - Math.max(title.left, r.left) > SLACK) throw new Error(`${at}: der Name läuft unter einen Knopf`);
      }
    } finally { done(); }
  }
}

async function chat(signal: AbortSignal): Promise<void> {
  await whenCards();
  const { default: ChatScreen } = await import('@/app/components/ChatScreen');
  const chatId = `testlauf-${crypto.randomUUID()}`;
  const name = 'Alexandra Testlauf';
  const no = async () => false as const;
  try {
    talk(signal, 'Chat', name, CHAT_LETTERS, 5, () => createElement(ChatScreen, {
      chatId, chatName: name, chatAvatar: '', isGroup: false, roomId: chatId, onBack: nothing,
      p2pStatus: 'disconnected', p2pError: null,
      sendP2PMessage: no, sendP2PFile: no, sendP2PEdit: no, sendP2PDelete: no, sendP2PChatClear: no,
      registerMessageHandler: nothing, unregisterMessageHandler: nothing, registerStatusHandler: nothing, unregisterStatusHandler: nothing,
      registerEditHandler: nothing, unregisterEditHandler: nothing, registerDeleteHandler: nothing, unregisterDeleteHandler: nothing,
      registerClearHandler: nothing, unregisterClearHandler: nothing,
      sendCallSignal: no, connectCallRoom: nothing, registerCallSignalHandler: nothing, unregisterCallSignalHandler: nothing, setActiveCallRooms: nothing,
      onOpenProfile: nothing, onOpenQRCode: nothing, onOpenSettings: nothing,
    }));
  } finally { clearChatLocal(chatId); }
}

/** The house channel's header with everything it can carry: lock, „MLS" and both call buttons. */
function channel(signal: AbortSignal): void {
  const name = 'Allgemeines';
  talk(signal, 'Kanal', name, CHANNEL_LETTERS, 4, () => createElement(AppHeader, {
    conversation: true, onBack: nothing, onOpenProfile: nothing, onOpenQRCode: nothing, onOpenSettings: nothing,
    leadingContent: createElement(ChannelHeadTitle, { name, encrypted: true, mls: true }),
    callActions: { onAudio: nothing, onVideo: nothing },
  }));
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
  if (step === 'chat') return chat(signal);
  if (step === 'channel') return channel(signal);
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
