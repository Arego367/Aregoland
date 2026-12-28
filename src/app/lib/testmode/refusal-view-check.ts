/**
 * 7071 (cards 0.1.56, 0.1.64, 6.71) — a refusal is seen where it was pressed. A
 * real sheet taller than the window, its button at the end of the visible part:
 * `press`: the sentence comes into view with the press, and stays there while the
 * sheet shrinks as it does for the on-screen keyboard. `again`: scrolled away
 * and pressed again with the same outcome, it is shown again. `field`: a field
 * above the visible part refuses — field and sentence are both seen. `quiet`: a
 * sentence nobody pressed for, and one after the person scrolled on, moves
 * nothing. Made-up texts; nothing stored or sent.
 */
import { createElement, useState } from 'react';
import { flushSync } from 'react-dom';
import InlineError from '@/app/components/InlineError';
import TextField from '@/app/components/TextField';
import { AdaptiveSheet, DialogTitle } from '@/app/components/ui/AppDialog';
import { probeRoot } from '@/app/lib/testmode/probe-root';

const MARK = 'tm-refusal-view';
const SENTENCE = 'Testlauf: Das ging nicht. Dieser Satz steht unter dem Knopf und muss zu sehen sein.';

export type RefusalViewStep = 'press' | 'again' | 'field' | 'quiet';

interface Hand { setButton(s: string | null): void; setField(s: string | null): void }

function Sheet({ hand }: { hand: Partial<Hand> }) {
  const [button, setButton] = useState<string | null>(null);
  const [field, setField] = useState<string | null>(null);
  hand.setButton = setButton;
  hand.setField = setField;
  const gap = (key: string) => createElement('div', { key, style: { height: '120vh' } });
  return createElement(AdaptiveSheet, {
    open: true, onClose: () => {}, layer: 'stacked', size: 'md', className: MARK,
    children: [
      createElement(DialogTitle, { key: 't' }, 'Testlauf'),
      createElement(TextField, { key: 'f', value: '', onChange: () => {}, label: 'Testfeld', error: field ?? undefined }),
      gap('g1'),
      createElement('button', {
        key: 'b', type: 'button', 'data-press': 'button', 'aria-describedby': button ? `${MARK}-line` : undefined,
        onClick: () => { setButton(null); setButton(SENTENCE); },
      }, 'Testlauf'),
      createElement(InlineError, { key: 'e', id: `${MARK}-line` }, button),
      gap('g2'),
      createElement('button', { key: 'c', type: 'button', 'data-press': 'field', onClick: () => setField(SENTENCE) }, 'Testlauf'),
    ],
  });
}

/** The sheet takes the cursor into its field; on a phone the keyboard would come in the middle of a step. */
async function settled(sheet: HTMLElement, signal: AbortSignal): Promise<void> {
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  const place = () => { const b = sheet.getBoundingClientRect(); return `${b.top}/${b.bottom}/${window.visualViewport?.height}`; };
  let last = place(); let since = performance.now();
  const until = since + 4000;
  while (performance.now() - since < 500) {
    if (performance.now() > until) throw new Error('das Blatt kommt nicht zur Ruhe');
    await pause(50);
    signal.throwIfAborted();
    const now = place();
    if (now !== last) { last = now; since = performance.now(); }
  }
}

const pause = (ms: number) => new Promise<void>((ok) => setTimeout(ok, ms));

export async function checkRefusalView(step: RefusalViewStep, signal: AbortSignal): Promise<void> {
  const hand: Partial<Hand> = {};
  const { root, done } = probeRoot(signal);
  try {
    flushSync(() => root.render(createElement(Sheet, { hand })));
    const sheet = document.querySelector<HTMLElement>(`.${MARK}`);
    if (!sheet) throw new Error('das Blatt ist nicht aufgegangen');
    await settled(sheet, signal);
    const button = sheet.querySelector<HTMLElement>('[data-press="button"]')!;
    const line = () => [...sheet.querySelectorAll<HTMLElement>('p')].find((p) => p.textContent?.includes(SENTENCE)) ?? null;
    const seen = (el: Element) => {
      const box = el.getBoundingClientRect(); const room = sheet.getBoundingClientRect();
      return box.top >= room.top - 1 && box.bottom <= room.bottom + 1;
    };
    /** The button stands at the very end of the visible part, its line below it. */
    const buttonLast = () => { sheet.scrollTop += button.getBoundingClientRect().bottom - sheet.getBoundingClientRect().bottom + 2; };
    const mustBeSeen = (what: string) => {
      const p = line();
      if (!p) throw new Error(`${what}: der Satz ist nicht da`);
      if (!seen(p)) throw new Error(`${what}: der Satz steht außerhalb des sichtbaren Teils`);
    };

    if (step === 'press' || step === 'again') {
      buttonLast();
      button.click();
      await pause(150);
      mustBeSeen('nach dem Drücken');
      if (step === 'press') {
        const full = sheet.clientHeight;
        sheet.style.maxHeight = `${full * 0.6}px`; // It gets there in steps, by its own transition.
        await settled(sheet, signal);
        if (sheet.clientHeight > full * 0.7) throw new Error('der Aufbau stimmt nicht: das Blatt ist nicht kleiner geworden');
        mustBeSeen('nachdem das Blatt kleiner wurde');
        return;
      }
      buttonLast();
      if (seen(line()!)) throw new Error('der Aufbau stimmt nicht: der Satz ist nach dem Rollen noch zu sehen');
      button.click();
      await pause(150);
      mustBeSeen('nach dem zweiten Drücken');
    } else if (step === 'field') {
      sheet.scrollTop = sheet.scrollHeight;
      sheet.querySelector<HTMLElement>('[data-press="field"]')!.click();
      await pause(150);
      mustBeSeen('am Feld');
      if (!seen(sheet.querySelector('input')!)) throw new Error('der Satz ist zu sehen, sein Feld nicht');
    } else {
      for (const scrolled of [false, true]) {
        flushSync(() => hand.setButton!(null));
        buttonLast();
        if (scrolled) sheet.querySelector<HTMLElement>('[data-press="field"]')!.dispatchEvent(new MouseEvent('click', { bubbles: false }));
        // The person's own scrolling ends the press before.
        sheet.dispatchEvent(new WheelEvent('wheel', { bubbles: true }));
        const before = sheet.scrollTop;
        flushSync(() => hand.setButton!(SENTENCE));
        await pause(150);
        if (!line()) throw new Error('der Satz ist nicht da');
        if (Math.abs(sheet.scrollTop - before) > 1) throw new Error(scrolled ? 'nach dem eigenen Rollen springt das Blatt' : 'ohne Drücken springt das Blatt');
      }
    }
  } finally { done(); }
}
