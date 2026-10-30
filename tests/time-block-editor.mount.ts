/**
 * Test-Helfer für `time-block-editor.spec.ts` (3192). Gemountet wird der ECHTE
 * Zeitblock-Editor, dessen Liste wie im CalendarScreen aus einem Zustand oben
 * kommt. `pushRemote` spielt das Gerät nach, das während des offenen Editors
 * Blöcke schickt (calendar-sync.ts → CalendarScreen lädt neu).
 */
import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { TimeBlockEditor } from '@/app/components/TimeBlockEditor';
import i18n from '@/i18n/i18n';
import type { TimeBlock } from '@/app/types';
import { whenCards } from '@/app/lib/core/app-core';

// 4025: the block types and substitutes run in the core's cards module.
await whenCards();

export const HOST_ID = 'time-block-editor-test-host';

let saved: TimeBlock[] | null = null;
let setRemote: ((b: TimeBlock[]) => void) | null = null;

export const block = (id: string, name: string, priority: number): TimeBlock => ({
  id, name, priority, daysOfWeek: [0, 1, 2, 3, 4], startTime: '08:00', endTime: '12:00',
  isInterruptible: false, blockType: 'work', color: 'blue',
});

function Host({ initial }: { initial: TimeBlock[] }) {
  const [blocks, setBlocks] = useState(initial);
  setRemote = setBlocks;
  return React.createElement(TimeBlockEditor, {
    blocks,
    onSave: (next: TimeBlock[]) => { saved = next; setBlocks(next); },
    onClose: () => {},
  });
}

export async function mountTimeBlockEditor(initial: TimeBlock[]): Promise<void> {
  saved = null;
  await i18n.changeLanguage('de');
  for (const id of ['root', 'boot-splash']) {
    const el = document.getElementById(id);
    if (el) el.style.display = 'none';
  }
  document.getElementById(HOST_ID)?.remove();
  const host = document.createElement('div');
  host.id = HOST_ID;
  document.body.appendChild(host);
  createRoot(host).render(React.createElement(Host, { initial }));
}

export function pushRemote(next: TimeBlock[]): void { setRemote?.(next); }

export function getSaved(): TimeBlock[] | null { return saved; }
