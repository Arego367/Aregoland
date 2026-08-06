/**
 * Test-Helfer zu `lock-screen.spec.ts`. Liegt bewusst unter tests/ (nicht src/),
 * wird aber vom Vite-Dev-Server ausgeliefert und transformiert — so lösen sich
 * die nackten Import-Namen (react, @/…) wie im echten App-Code auf. Nur der
 * Dev-Server lädt das; in den Produktions-Build geht es nicht ein.
 */
import React from 'react';
import { createRoot } from 'react-dom/client';
// Dieselben Stil-Wurzeln, die auch main-app.tsx lädt (Tailwind + theme.css +
// die App-Schale). Der Test rendert auf einer LEEREN Seite, damit die App nicht
// bootet (lock-screen.spec.ts, `BLANK`) — dadurch bringt niemand sonst die
// Stile mit, und ohne sie hätten die Knöpfe keine Größe: die Touch-Ziel-Prüfung
// (EAA, ≥ 44 px) misst die ECHTEN Klassen des Sperr-Bildschirms, nicht nackte
// Knöpfe.
import '@/styles/index.css';
import '@/styles/app-lock.css';
import LockScreen from '@/app/components/LockScreen';
import i18n from '@/i18n/i18n';

const LOCK_KEY = 'aregoland_app_lock';
const IDENTITY_KEY = 'aregoland_identity';
const HOST_ID = 'lock-host';

const TEST_DEVICE_ID = 'test-device';

export interface MountOptions {
  /** Sprache, in der der Sperr-Bildschirm gerendert wird ('de' | 'en'). */
  language: string;
  /** PIN-Faktor aktiv → Ziffern-Pad. */
  pin?: boolean;
  /** Biometrie-Faktor aktiv → Biometrie-Knopf + Auto-Versuch beim Mount. */
  biometric?: boolean;
  /**
   * Lokales Konto anlegen. Ohne Konto steigt `recoverAppLockByEudiHash()` sofort
   * mit `error` aus — genau so wird der `recoveryError`-Text erreichbar.
   */
  identity?: boolean;
}

/**
 * Setzt den Sperr-Zustand und mountet den Sperr-Bildschirm frisch.
 *
 * `LockScreen` liest `isPinEnabled()`/`isBiometricEnabled()` beim Rendern, nicht
 * in einem Effekt — der Zustand muss also VOR dem Mount stehen. Die Hash-Werte
 * sind Attrappen: geprüft wird nur, DASS ein Faktor eingetragen ist. Dass der
 * PIN-Hash zu keiner Eingabe passt, ist gewollt — so ist der „Falsche PIN"-Pfad
 * ohne weitere Vorbereitung erreichbar.
 */
export async function mountLockScreen(opts: MountOptions): Promise<void> {
  const state: Record<string, unknown> = {};
  if (opts.pin) state.pin = { saltB64: 'c2FsdA==', hashB64: 'aGFzaA==', iters: 200_000 };
  if (opts.biometric) state.biometric = { credentialIdB64: 'Y3JlZA' };
  localStorage.setItem(LOCK_KEY, JSON.stringify(state));

  // Trägt nur, weil die App auf der leeren Seite nicht bootet (siehe `BLANK` in
  // lock-screen.spec.ts): sonst legte ihre Startkette hier gleich wieder ein
  // Konto an. Weg muss der Schlüssel trotzdem — die vorigen Mounts derselben
  // Seite haben ihn womöglich gesetzt.
  localStorage.removeItem(IDENTITY_KEY);
  if (opts.identity) {
    localStorage.setItem(
      IDENTITY_KEY,
      JSON.stringify({ deviceId: TEST_DEVICE_ID, displayName: 'Testmensch', linkedIdentities: [] }),
    );
  }

  // Ohne echten Authenticator kann `navigator.credentials.get()` bis zum
  // 60-s-Timeout des Aufrufs hängen. Die Attrappe lässt den Biometrie-Versuch
  // sofort scheitern — der Fehler-Pfad ist damit deterministisch und schnell.
  // `create` muss mit dran sein: `isWebAuthnAvailable()` prüft darauf, und ohne
  // das steigt `verifyBiometric()` schon vor dem Aufruf aus.
  Object.defineProperty(navigator, 'credentials', {
    configurable: true,
    value: {
      get: () => Promise.reject(new Error('kein Authenticator im Test')),
      create: () => Promise.reject(new Error('kein Authenticator im Test')),
    },
  });

  await i18n.changeLanguage(opts.language);

  document.getElementById(HOST_ID)?.remove();
  const host = document.createElement('div');
  host.id = HOST_ID;
  document.body.appendChild(host);

  createRoot(host).render(React.createElement(LockScreen, { onUnlock: () => {} }));
  await new Promise((r) => setTimeout(r, 250));
}
