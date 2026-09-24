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
 * Waits until the app's OWN `AlIdForcedNoticeDialog` has mounted, i.e. has done
 * its one mount-time read of the storage. It is not part of the app shell: it
 * comes with the background piece (`<AfterPaint>` in App.tsx), loaded lazily
 * after the first paint — so `#root` having children says nothing about it, and
 * under CI load the piece arrived after the notice was stored (2073).
 *
 * The signal is exact, not a delay: the dialog's mount effect registers its
 * `AL_ID_FORCED_EVENT` listener in the same run as that read, and the spec's
 * init script (`markAppDialogListening`) counts that registration before any
 * app code runs. No mark within the deadline is an error, never a blind write.
 */
async function untilAppDialogMounted(): Promise<void> {
  const w = window as unknown as { __alIdForcedListeners?: number };
  if (w.__alIdForcedListeners === undefined) {
    throw new Error('markAppDialogListening missing — the spec has to install it before page.goto');
  }
  const deadline = Date.now() + 15000;
  while (!w.__alIdForcedListeners) {
    if (Date.now() > deadline) throw new Error("the app's AlIdForcedNoticeDialog never mounted — background piece not loaded?");
    await new Promise((r) => setTimeout(r, 20));
  }
}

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

  // IMPORTANT — wait first, then store: the real app renders the same dialog
  // (App.tsx), and its output hangs as a portal on the document body, not in
  // the `#root` hidden below. It reads the storage exactly once when it mounts
  // and afterwards only on the event — which nothing fires here. If the notice
  // were stored before that one read, the dialog would stand TWICE; the modal
  // hides the other copy from the accessibility tree, so the test would close
  // one and find the other still standing (2073).
  await untilAppDialogMounted();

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

  // Same order as above: the app's own dialog reads first, then we store.
  await untilAppDialogMounted();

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
