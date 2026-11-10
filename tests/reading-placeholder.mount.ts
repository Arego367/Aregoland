/**
 * Test helper for `reading-placeholder.spec.ts` (4433ae, card 0.1.116).
 * A list whose read the test ends by hand: `startRead()` begins it, `endRead(n)`
 * ends it with n entries. Drawn through the real `useReadPhase` and
 * `ReadingPlaceholder`, as the moments window and the phone gallery do.
 */
import React, { useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import i18n from '@/i18n/i18n';
import ReadingPlaceholder from '@/app/components/ReadingPlaceholder';
import { useReadPhase } from '@/app/hooks/use-read-phase';

let root: Root | null = null;
let setReading: ((v: boolean) => void) | null = null;
let setCount: ((n: number) => void) | null = null;

function List({ shape }: { shape: 'rows' | 'tiles' }) {
  const [reading, r] = useState(false);
  const [count, c] = useState(0);
  setReading = r;
  setCount = c;
  const phase = useReadPhase(reading);
  return React.createElement('div', { id: 'reading-host-list' },
    reading
      ? phase === 'idle' ? null : React.createElement(ReadingPlaceholder, { phase, shape, count: 3 })
      : React.createElement('ul', null, Array.from({ length: count }, (_, i) => React.createElement('li', { key: i, 'data-entry': i }, `Eintrag ${i}`))));
}

export async function mount(shape: 'rows' | 'tiles' = 'rows'): Promise<void> {
  await i18n.changeLanguage('de');
  root?.unmount();
  for (const id of ['root', 'boot-splash']) {
    const el = document.getElementById(id);
    if (el) el.style.display = 'none';
  }
  document.getElementById('reading-host')?.remove();
  const host = document.createElement('div');
  host.id = 'reading-host';
  document.body.appendChild(host);
  root = createRoot(host);
  root.render(React.createElement(List, { shape }));
  await new Promise((r) => setTimeout(r, 50));
}

export function startRead(): void { setReading?.(true); }
export function endRead(n: number): void { setCount?.(n); setReading?.(false); }
