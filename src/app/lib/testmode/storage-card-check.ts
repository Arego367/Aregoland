/**
 * 4477afu (card 5, card 0 0.48): the card of the full storage over Alltag
 * leaves the content its room. Drawn over a page with much room below the bar
 * it is whole, over a page with little it is its title and the way out.
 *
 * Refuse, draw and look are one synchronous moment, so no write of the app in
 * between turns the refusal off. The surface is not to be seen or reached.
 */
import { createElement, useState } from 'react';
import { flushSync } from 'react-dom';
import StorageFailureNotice from '@/app/components/StorageFailureNotice';
import { probeRoot } from '@/app/lib/testmode/probe-root';

const TITLE = 'Prüf-Titel';
const BODY = 'Prüf-Satz über den vollen Speicher';

function Page({ keys, height }: { keys: string[]; height: number }) {
  const [bar, setBar] = useState<HTMLDivElement | null>(null);
  return createElement('div', { style: { height, display: 'flex', flexDirection: 'column' } },
    createElement(StorageFailureNotice, { keys, title: TITLE, fullBody: BODY, keepRoomBelow: bar }),
    createElement('div', { ref: setBar, style: { height: 40, flexShrink: 0 } }));
}

/** Call it while the store has just refused a write under one of `keys`; throws what is wrong. No await inside. */
export function storageCardForms(signal: AbortSignal, keys: string[]): void {
  for (const [name, height, whole] of [['viel Platz', window.innerHeight * 2, true], ['wenig Platz', window.innerHeight / 2, false]] as const) {
    const { host, root, done } = probeRoot(signal, 'position:fixed;inset:0;opacity:0;pointer-events:none;overflow:hidden', { 'aria-hidden': 'true' });
    try {
      flushSync(() => root.render(createElement(Page, { keys, height })));
      const card = host.querySelector('[data-live-region]');
      const text = card?.textContent ?? '';
      if (!text.includes(TITLE) || !card?.querySelector('button')) throw new Error(`${name}: Titel oder Knopf fehlt: „${text}“`);
      if (text.includes(BODY) !== whole) throw new Error(`${name}: der Satz ${whole ? 'fehlt' : 'steht noch da'}`);
    } finally {
      done();
    }
  }
}
