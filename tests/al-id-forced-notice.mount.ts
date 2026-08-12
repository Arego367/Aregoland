/**
 * Test-Helfer zu `al-id-forced-notice.spec.ts` (1094b). Liegt wie
 * `al-id-section.mount.ts` unter tests/, wird vom Vite-Dev-Server ausgeliefert
 * und transformiert — so lösen sich die nackten Import-Namen (react, @/…) wie im
 * echten App-Code auf. Nur der Dev-Server lädt das; in den Produktions-Build geht
 * es nicht ein.
 */
import React from 'react';
import { createRoot } from 'react-dom/client';
import AlIdForcedNoticeDialog from '@/app/components/AlIdForcedNoticeDialog';
import {
  AL_ID_FORCED_KEY, SPACE_AL_ID_FORCED_KEY,
  type ForcedAlIdNotice, type ForcedSpaceAlIdNotice,
} from '@/app/lib/al-id-forced-notice';
import i18n from '@/i18n/i18n';

/**
 * Mountet den Zwangstausch-Dialog mit einer schon abgelegten Meldung — genau der
 * Zustand, den `noteForcedAlIdNotice` beim Anmelden hinterlässt (das `auth_ok`
 * selbst kommt hier nicht vor, der WS-Weg hat seine eigene Regression im
 * Signaling-Smoke).
 *
 * `onOpenHelp` wird nur mitgeschrieben statt wirklich zu navigieren — geprüft
 * wird, DASS der Widerspruch in den Support abbiegt, nicht der Support selbst.
 */
export async function mountForcedNotice(notice: ForcedAlIdNotice | null): Promise<void> {
  // Card 0.31: Ohne gemerkte Wahl startet die App in der Sprachwahl. Dieser
  // Prüfstand misst deutsche Texte, also fordert er Deutsch ausdrücklich an.
  await i18n.changeLanguage('de');

  localStorage.removeItem('aregoland_draft:support-message');

  // WICHTIG — erst warten, dann ablegen: Die echte App rendert denselben Dialog
  // (App.tsx), und ihre Ausgabe hängt als Portal am Dokument-Rumpf, nicht in dem
  // hier ausgeblendeten `#root`. Läge die Meldung schon im Speicher, wenn die App
  // hochkommt, stünde der Dialog ZWEIMAL da und der Test klickte den falschen weg.
  // Die App liest den Speicher genau einmal beim Aufbauen und danach nur noch auf
  // das Ereignis hin — beides ist hier vorbei bzw. wird nicht ausgelöst. Der Test
  // prüft, dass wirklich nur EIN Dialog steht.
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline && !(document.getElementById('root')?.childElementCount)) {
    await new Promise((r) => setTimeout(r, 50));
  }
  await new Promise((r) => setTimeout(r, 100));

  if (notice) localStorage.setItem(AL_ID_FORCED_KEY, JSON.stringify(notice));
  else localStorage.removeItem(AL_ID_FORCED_KEY);

  const host = document.createElement('div');
  host.id = 'al-id-forced-host';
  const root = document.getElementById('root');
  if (root) root.style.display = 'none';
  document.body.appendChild(host);

  const w = window as unknown as { __forcedOpenedHelp?: number; __forcedOpenSupport?: number };
  w.__forcedOpenedHelp = 0;
  w.__forcedOpenSupport = 0;
  window.addEventListener('aregoland-open-support', () => { w.__forcedOpenSupport = (w.__forcedOpenSupport ?? 0) + 1; });

  createRoot(host).render(
    React.createElement(AlIdForcedNoticeDialog, {
      onOpenHelp: () => { w.__forcedOpenedHelp = (w.__forcedOpenedHelp ?? 0) + 1; },
    }),
  );
  await new Promise((r) => setTimeout(r, 250));
}

/**
 * Dasselbe für eine HAUS-Meldung (1099d) — derselbe Dialog, anderer Speicher.
 * Gebraucht seit 1100m: eine von Hand gesetzte Adresse (`kind: 'assigned'`) ist
 * der einzige Anlass, bei dem nichts weggenommen wurde, und der Dialog lässt
 * dafür zwei Absätze und den Widerspruch-Knopf weg. Ohne diesen Prüfstand wäre
 * genau dieser Zweig ungetestet.
 */
export async function mountForcedSpaceNotice(notice: ForcedSpaceAlIdNotice | null): Promise<void> {
  await i18n.changeLanguage('de');
  localStorage.removeItem('aregoland_draft:support-message');
  localStorage.removeItem(AL_ID_FORCED_KEY);   // Konto hat Vorrang — hier soll das Haus dran sein

  // Gleiche Reihenfolge wie oben: erst die App hochkommen lassen, dann ablegen.
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline && !(document.getElementById('root')?.childElementCount)) {
    await new Promise((r) => setTimeout(r, 50));
  }
  await new Promise((r) => setTimeout(r, 100));

  if (notice) localStorage.setItem(SPACE_AL_ID_FORCED_KEY, JSON.stringify({ [notice.spaceId]: notice }));
  else localStorage.removeItem(SPACE_AL_ID_FORCED_KEY);

  document.getElementById('al-id-forced-host')?.remove();
  const host = document.createElement('div');
  host.id = 'al-id-forced-host';
  const root = document.getElementById('root');
  if (root) root.style.display = 'none';
  document.body.appendChild(host);

  createRoot(host).render(React.createElement(AlIdForcedNoticeDialog, {}));
  await new Promise((r) => setTimeout(r, 250));
}
