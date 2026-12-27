/**
 * 6994 (card 0 0.1.32, card 6 6.49) — a selection field stays inside its row.
 * `age`: the row „ab … bis …" of a house's age rating, both at FSK 18, in a
 * phone's card (256 to 356 px of room), at normal and at the largest text: both
 * fields lie inside the row and show their level whole. `long`: two fields side
 * by side with a text far too long for them share the row instead of running
 * out of it. Drawn off-screen; nothing of the person's is read or stored.
 */
import { createElement, type ReactElement } from 'react';
import { flushSync } from 'react-dom';
import SelectField from '@/app/components/SelectField';
import SpaceFskRange from '@/app/components/spaces/SpaceFskRange';
import { breathe, probeRoot } from '@/app/lib/testmode/probe-root';

const WIDTHS = [256, 296, 326, 356] as const;
const LARGEST = '--text-xs:calc(0.75rem * 1.7);';
/** Layout rounding. */
const SLACK = 0.5;

export type SelectWidthStep = 'age' | 'long';

export async function checkSelectWidth(step: SelectWidthStep, signal: AbortSignal): Promise<void> {
  const nothing = () => {};
  for (const width of WIDTHS) {
    await breathe(signal);
    if (step === 'age') {
      const row = createElement(SpaceFskRange, { from: 18, to: 18, onFrom: nothing, onTo: nothing });
      look(signal, width, '', row, true);
      look(signal, width, LARGEST, row, true);
    } else {
      const field = (key: string) => createElement(SelectField<string>, {
        key, value: 'a', onChange: nothing, ariaLabel: key, className: 'flex-1',
        options: [{ value: 'a', label: 'Eine Auswahl, die für ein schmales Feld viel zu lang ist' }],
      });
      look(signal, width, '', createElement('div', { className: 'flex items-center gap-2' }, field('a'), field('b')), false);
    }
  }
}

function look(signal: AbortSignal, width: number, css: string, row: ReactElement, whole: boolean): void {
  const { host, root, done } = probeRoot(signal, `position:fixed;left:-10000px;top:0;width:${width}px;visibility:hidden;${css}`);
  const at = `${width} px${css ? ', größte Schrift' : ''}`;
  try {
    flushSync(() => root.render(row));
    const fields = [...host.querySelectorAll<HTMLElement>('button')];
    if (fields.length !== 2) throw new Error(`${at}: ${fields.length} Felder statt 2`);
    const room = host.getBoundingClientRect();
    fields.forEach((field, i) => {
      const box = field.getBoundingClientRect();
      const over = Math.max(box.right - room.right, room.left - box.left);
      if (over > SLACK) throw new Error(`${at}: Feld ${i + 1} ragt ${over.toFixed(1)} px heraus`);
      const shown = field.querySelector<HTMLElement>('.truncate');
      if (!shown) throw new Error(`${at}: Feld ${i + 1} ohne Text`);
      if (whole && shown.scrollWidth > shown.clientWidth + 1) throw new Error(`${at}: Text in Feld ${i + 1} ist abgeschnitten`);
    });
  } finally { done(); }
}
