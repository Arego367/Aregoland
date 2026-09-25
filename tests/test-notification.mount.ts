/**
 * Test-Helfer zu `test-notification.spec.ts`. Liegt bewusst unter tests/ (nicht
 * src/), wird aber vom Vite-Dev-Server ausgeliefert und transformiert — so lösen
 * sich die nackten Import-Namen (react, @/…) wie im echten App-Code auf. Nur der
 * Dev-Server lädt das; in den Produktions-Build geht es nicht ein.
 *
 * Vorbild: `app-lock-settings.mount.ts` (derselbe Aufbau).
 */
import React from 'react';
import { createRoot } from 'react-dom/client';
import NotificationsTab from '@/app/components/settings/NotificationsTab';
import AppToastHost from '@/app/components/AppToast';
import i18n from '@/i18n/i18n';
import { initTestNotificationInbox } from '@/app/lib/test-notification';
import { NOTIF_SETTINGS_KEY } from '@/app/lib/notif-settings';
import { loadIdentity } from '@/app/auth/identity';

export const HOST_ID = 'notif-test-host';
export const TOAST_HOST_ID = 'notif-test-toast-host';

export interface MountOptions {
  /**
   * Kategorien, die AN sein sollen (Feldnamen aus `NotifSettings`). Alles andere
   * geht aus — so ist vorhersagbar, welchen Typ der Test ziehen DARF.
   */
  enabled: string[];
  /** Master-Schalter. Vorgabe: an. */
  push?: boolean;
  /**
   * Browser-Erlaubnis für Benachrichtigungen. Muss nachgebildet werden: der
   * kopflose Test-Browser antwortet IMMER 'denied', auch mit erteilter
   * Playwright-Erlaubnis — die Seite zeigte dann jeden Lauf lang „Push ist aus"
   * und der Test prüfte nichts. Vorgabe 'granted' (der Normalfall).
   */
  browserPermission?: NotificationPermission;
}

/**
 * Waits until the app's OWN boot has created the device identity. The test
 * button signs its wakeup with it, and nothing here creates one: the real app
 * does it silently on start (App.tsx, `createIdentity("")`). On a cold dev
 * server that start takes seconds (measured ~7 s in a fresh work folder), while
 * this helper is ready long before — the click then met no identity and the
 * page said `no_identity` (2081). In CI the server is warm from the earlier
 * specs, which is why it only showed up locally.
 *
 * The signal is exact, not a delay: the identity is readable. No identity
 * within the deadline is an error, never a silent pass.
 */
async function untilAppIdentity(): Promise<void> {
  const deadline = Date.now() + 20000;
  while (!loadIdentity()) {
    if (Date.now() > deadline) throw new Error('the app never created its identity — boot stuck?');
    await new Promise((r) => setTimeout(r, 50));
  }
}

/** Alle Kategorie-Schalter, die die Seite kennt. */
const CATEGORIES = [
  'messages', 'calls', 'contact', 'calendar', 'task', 'list',
  'files', 'moments', 'family', 'spaces', 'reminders',
];

export async function mountNotificationsTab(opts: MountOptions): Promise<void> {
  await untilAppIdentity();

  const settings: Record<string, boolean> = { push: opts.push !== false, sounds: true, reminderTitle: false };
  for (const c of CATEGORIES) settings[c] = opts.enabled.includes(c);
  // Direkt schreiben statt über `saveNotifSettings`: der Spiegel-Weg (native
  // Hülle / Service Worker) gehört nicht zu dem, was hier geprüft wird.
  localStorage.setItem(NOTIF_SETTINGS_KEY, JSON.stringify(settings));

  if ('Notification' in window) {
    Object.defineProperty(window.Notification, 'permission', {
      configurable: true,
      get: () => opts.browserPermission ?? 'granted',
    });
  }

  await i18n.changeLanguage('de');

  // Rückweg der Test-Benachrichtigung anhängen — im echten Start macht das
  // main-app.tsx.
  initTestNotificationInbox();

  // Die echte App aus dem Weg räumen, sonst liegt die Seite außerhalb des
  // sichtbaren Bereichs und Playwright kann nicht klicken.
  for (const id of ['root', 'boot-splash']) {
    const el = document.getElementById(id);
    if (el) el.style.display = 'none';
  }
  for (const id of [HOST_ID, TOAST_HOST_ID]) document.getElementById(id)?.remove();

  const toastHost = document.createElement('div');
  toastHost.id = TOAST_HOST_ID;
  document.body.appendChild(toastHost);
  createRoot(toastHost).render(React.createElement(AppToastHost));

  const host = document.createElement('div');
  host.id = HOST_ID;
  host.style.height = '100vh';
  document.body.appendChild(host);
  createRoot(host).render(
    React.createElement(NotificationsTab, {
      onBack: () => {},
      t: (key: string, o?: Record<string, unknown>) => i18n.t(key, o) as string,
      onOpenProfile: () => {},
      onOpenQRCode: () => {},
      onOpenSettings: () => {},
      onOpenSearch: () => {},
    }),
  );

  await new Promise((r) => setTimeout(r, 250));
}

/**
 * Die zurückkommende Test-Meldung nachstellen — genau das Ereignis, das die
 * native Hülle in die WebView feuert, wenn der Weckruf ankommt (`test` ist dort
 * die Zeichenkette '1', weil FCM-Datenfelder Zeichenketten sind).
 */
export function simulateArrival(kind: string): void {
  window.dispatchEvent(
    new CustomEvent('aregolandnative:push-wakeup', { detail: { _t: 'wakeup', kind, test: '1' } }),
  );
}
