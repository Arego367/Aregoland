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
const SECRET_KEY = 'aregoland_unlock_secret';
const EUDI_KEY = 'aregoland_eudi_hash';
const HOST_ID = 'lock-host';

/** So sieht ein Konto-Anker aus: 64 Zeichen hex. Der Server kennt genau diesen Wert. */
export const ANCHOR = 'a'.repeat(64);

/**
 * Wurde die Sperre aufgehoben? Der einzige Weg dahin ist `onUnlock()` — daran
 * hängt die Zusicherung, dass der richtige Wert wirklich öffnet und der falsche
 * eben nicht. Wird bei jedem Mount zurückgesetzt.
 */
let unlocked = false;
export function wasUnlocked(): boolean {
  return unlocked;
}

export interface MountOptions {
  /** Sprache, in der der Sperr-Bildschirm gerendert wird ('de' | 'en'). */
  language: string;
  /** PIN-Faktor aktiv → Ziffern-Pad. */
  pin?: boolean;
  /** Biometrie-Faktor aktiv → Biometrie-Knopf + Auto-Versuch beim Mount. */
  biometric?: boolean;
  /**
   * Eigenes Entsperr-Geheimnis hinterlegen. Liegt eins, ist der Übergang vorbei:
   * der Konto-Anker sperrt nicht mehr auf, und Feld-Beschriftung wie
   * Wahrheits-Zeile wechseln. Vorgabe: keins (Bestandsgerät).
   */
  secret?: string;
  /**
   * Konto-Anker hinterlegen — der Übergangs-Öffner für ein Gerät ohne eigenes
   * Geheimnis. Vorgabe: ja. `false` erzeugt den Sackgassen-Fall `no_value`:
   * hier liegt gar kein Wert, der diese Sperre öffnet.
   */
  anchor?: boolean;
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
  // Konto an und schriebe in denselben Speicher. Weg muss der Schlüssel trotzdem
  // — die vorigen Mounts derselben Seite haben ihn womöglich gesetzt.
  localStorage.removeItem(IDENTITY_KEY);

  // Womit dieses Gerät aufsperrt (1077). Beide Schlüssel werden bei JEDEM Mount
  // gesetzt oder geräumt: mehrere Mounts teilen sich eine Seite, ein Rest aus dem
  // vorigen Fall würde sonst den nächsten still öffnen.
  if (opts.secret) localStorage.setItem(SECRET_KEY, opts.secret);
  else localStorage.removeItem(SECRET_KEY);
  if (opts.anchor === false) localStorage.removeItem(EUDI_KEY);
  else localStorage.setItem(EUDI_KEY, ANCHOR);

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

  unlocked = false;
  createRoot(host).render(
    React.createElement(LockScreen, { onUnlock: () => { unlocked = true; } }),
  );
  await new Promise((r) => setTimeout(r, 250));
}
