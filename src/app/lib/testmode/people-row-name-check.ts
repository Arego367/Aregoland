/**
 * 6807 (card 4.2) — a row in Menschen says whose it is on a narrow phone too:
 * the word at the name („Kontakt-Anfrage", „Unbekannt" …) stands below the name
 * and never takes its room, and the sentence of a row that waits for my answer
 * is whole on at most two lines. The app's real rows are drawn off screen with
 * made-up people at 420 and at 360 px. Nothing of the person's is read, nothing
 * is stored or sent.
 */
import { createElement } from 'react';
import { flushSync } from 'react-dom';
import { PeopleRow } from '@/app/components/MenschenScreen';
import { breathe, probeRoot } from '@/app/lib/testmode/probe-root';
import type { MenschenEntry } from '@/app/lib/menschen';
import i18n from '@/i18n/i18n';

const WIDTHS = [420, 360] as const;
/** From this window width on the button on the right shows its word. */
const WORD_FROM = 420;
/** Short, and long enough to need the second line. */
const NAMES = ['Testlauf-B', 'Maximilian Sonnenberg-Test'];
/** Layout rounding. */
const SLACK = 1;

export type PeopleRowNameStep = 'request' | 'share' | 'pending' | 'unknown' | 'guardian';

const t = (k: string, p?: Record<string, unknown>) => String(i18n.t(k, p));

/** What marks the row, its word, and the sentence that has to be whole. */
function kindOf(step: PeopleRowNameStep): { entry: Partial<MenschenEntry>; word: string; sentence?: string } {
  switch (step) {
    case 'request': return { entry: { contactRequest: true }, word: t('menschen.contactRequestLabel'), sentence: t('menschen.contactRequestPreview') };
    case 'share': return { entry: { contactShare: true }, word: t('menschen.contactShareLabel'), sentence: t('menschen.contactSharePreview', { name: 'Testlauf Ada' }) };
    case 'pending': return { entry: { pendingShare: true }, word: t('menschen.pendingShareLabel'), sentence: t('menschen.pendingSharePreview') };
    case 'unknown': return { entry: {}, word: t('menschen.unknownLabel') };
    case 'guardian': return { entry: { guardianBitte: true }, word: t('spaces.joinWaitingGuardian') };
  }
}

export async function checkPeopleRowName(step: PeopleRowNameStep, signal: AbortSignal): Promise<void> {
  for (const width of WIDTHS) for (const name of NAMES) {
    await breathe(signal);
    look(step, width, name, signal);
  }
}

function look(step: PeopleRowNameStep, width: number, name: string, signal: AbortSignal): void {
  const { entry, word, sentence } = kindOf(step);
  const at = `„${name}“ mit „${word}“ bei ${width} px`;
  const { host, root, done } = probeRoot(signal, `position:fixed;left:-10000px;top:0;width:${width}px;visibility:hidden`);
  try {
    const row = {
      id: 'tm-zeile', kind: 'person', name, avatar: '', unreadCount: 0, missedCallCount: 0,
      lastActivity: { type: 'message', timestamp: Date.now(), preview: sentence ?? 'Testlauf' },
      ...entry,
    } as MenschenEntry;
    flushSync(() => root.render(createElement('ul', null, createElement(PeopleRow, { entry: row, t, known: false, onAvatarTap: () => {} }))));
    // The button drops its word by the window's width (`max-[420px]:hidden`), not
    // by this box's: in a wide window a 360 px phone's row would keep it.
    if (width < WORD_FROM) for (const el of host.querySelectorAll<HTMLElement>('[class*="max-[420px]:hidden"]')) el.style.display = 'none';
    const nameAt = holding(host, name, at);
    const wordAt = holding(host, word, at);
    whole(nameAt, `${at}: der Name`);
    if (wordAt.getBoundingClientRect().top < nameAt.getBoundingClientRect().bottom - SLACK) throw new Error(`${at}: das Wort steht nicht unter dem Namen`);
    if (!sentence) return;
    const line = holding(host, sentence, at);
    whole(line, `${at}: der Satz „${sentence}“`);
    if (line.getBoundingClientRect().top < wordAt.getBoundingClientRect().bottom - SLACK) throw new Error(`${at}: der Satz steht nicht unter dem Wort`);
  } finally { done(); }
}

/** The innermost element that shows exactly this text. */
function holding(host: HTMLElement, text: string, at: string): HTMLElement {
  const el = [...host.querySelectorAll<HTMLElement>('h3, span, div')].reverse().find((e) => e.childElementCount === 0 && e.textContent === text);
  if (!el) throw new Error(`${at}: „${text}“ fehlt in der Zeile`);
  return el;
}

/** Nothing of the text is cut off, by dots or by the edge of a box around it. */
function whole(el: HTMLElement, what: string): void {
  if (el.scrollWidth > el.clientWidth + SLACK || el.scrollHeight > el.clientHeight + SLACK) throw new Error(`${what} ist abgeschnitten`);
  const text = document.createRange();
  text.selectNodeContents(el);
  const ink = text.getBoundingClientRect();
  const box = el.closest('button')?.getBoundingClientRect();
  if (box && (ink.left < box.left - SLACK || ink.right > box.right + SLACK)) throw new Error(`${what} ragt aus der Zeile`);
}
