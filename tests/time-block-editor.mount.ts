/**
 * Test-Helfer zu `time-block-editor.spec.ts`. Liegt bewusst unter tests/ (nicht
 * src/), wird aber vom Vite-Dev-Server ausgeliefert und transformiert — so lösen
 * sich die nackten Import-Namen (react, @/…) wie im echten App-Code auf. Nur der
 * Dev-Server lädt das; in den Produktions-Build geht es nicht ein.
 */
import React from 'react';
import { createRoot } from 'react-dom/client';
import { TimeBlockEditor } from '@/app/components/CalendarScreen';
import type { TimeBlock } from '@/app/types';
import '@/i18n/i18n';

/** Mountet den Zeitblock-Editor mit den übergebenen Blöcken. */
export async function mountTimeBlockEditor(blocks: TimeBlock[] = []): Promise<void> {
  localStorage.setItem('aregoland_identity', JSON.stringify({ displayName: 'Testmensch' }));

  document.getElementById('time-block-host')?.remove();
  const host = document.createElement('div');
  host.id = 'time-block-host';
  document.body.appendChild(host);

  const marker = document.createElement('div');
  marker.setAttribute('data-testid', 'closed');
  marker.textContent = 'nein';
  document.body.appendChild(marker);

  createRoot(host).render(
    React.createElement(TimeBlockEditor, {
      blocks,
      onSave: () => {},
      onClose: () => { marker.textContent = 'ja'; },
    }),
  );
  // Das Sheet fährt ein (slide-in-from-bottom) — erst danach messen, sonst
  // liefert ein Tap-Ziel die Zwischen-Größe der Animation.
  await new Promise((r) => setTimeout(r, 500));
}
