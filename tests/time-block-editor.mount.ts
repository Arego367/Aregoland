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
import i18n from '@/i18n/i18n';

declare global {
  interface Window {
    /** Jeder `onSave`-Aufruf des Editors, in der Reihenfolge (1064). */
    __tbSaves?: TimeBlock[][];
  }
}

/** Mountet den Zeitblock-Editor mit den übergebenen Blöcken. */
export async function mountTimeBlockEditor(blocks: TimeBlock[] = []): Promise<void> {
  // Card 0.31: Ohne gemerkte Wahl startet die App in der Sprachwahl — ganz ohne
  // Sprachdatei. Dieser Prüfstand misst deutsche Texte, also fordert er Deutsch
  // ausdrücklich an; sonst stünden hier die Notbehelfe aus den Schlüsselnamen.
  await i18n.changeLanguage('de');
  localStorage.setItem('aregoland_identity', JSON.stringify({ displayName: 'Testmensch' }));

  document.getElementById('time-block-host')?.remove();
  const host = document.createElement('div');
  host.id = 'time-block-host';
  document.body.appendChild(host);

  const marker = document.createElement('div');
  marker.setAttribute('data-testid', 'closed');
  marker.textContent = 'nein';
  document.body.appendChild(marker);

  // Was der Editor speichern WÜRDE — der Prüfstand hat keinen echten Speicher.
  window.__tbSaves = [];

  createRoot(host).render(
    React.createElement(TimeBlockEditor, {
      blocks,
      onSave: (next: TimeBlock[]) => { window.__tbSaves?.push(next); },
      onClose: () => { marker.textContent = 'ja'; },
    }),
  );
  // Das Sheet fährt ein (slide-in-from-bottom) — erst danach messen, sonst
  // liefert ein Tap-Ziel die Zwischen-Größe der Animation.
  await new Promise((r) => setTimeout(r, 500));
}
