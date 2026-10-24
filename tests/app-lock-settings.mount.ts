/**
 * Test-Helfer zu `app-lock-settings.spec.ts`. Liegt bewusst unter tests/ (nicht
 * src/), wird aber vom Vite-Dev-Server ausgeliefert und transformiert — so lösen
 * sich die nackten Import-Namen (react, @/…) wie im echten App-Code auf. Nur der
 * Dev-Server lädt das; in den Produktions-Build geht es nicht ein.
 *
 * Vorbild: `lock-screen.mount.ts` (derselbe Aufbau für den Sperr-Bildschirm).
 */
import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { AppLockSettingsSections } from '@/app/components/settings/AppLockTab';
import AppToastHost from '@/app/components/AppToast';
import { subscribeAppToast } from '@/app/lib/app-toast';
import i18n from '@/i18n/i18n';

const LOCK_KEY = 'aregoland_app_lock';
const AUTO_KEY = 'aregoland_app_lock_auto';

export const HOST_ID = 'app-lock-settings-host';
export const TOAST_HOST_ID = 'app-lock-toast-host';

/**
 * Jeder Toast, der seit dem Mount veröffentlicht wurde — auch der, der längst
 * wieder ausgeblendet ist.
 *
 * Warum mitschreiben, statt am Ende in den Toast-Bereich zu schauen: Ein Toast
 * blendet sich nach `durationMs` selbst aus (hier: 2,4 s). Jede Playwright-
 * Zusicherung wiederholt aber, bis sie zutrifft — „der Bereich ist leer" wird
 * also spätestens in dem Moment wahr, in dem der Toast von selbst verschwindet,
 * und geht grün durch, OBWOHL er da war. Nachgemessen: mit einem wieder
 * eingebauten `showAppToast` in `AppLockTab` blieb der Test so grün. Wer die
 * Abwesenheit prüfen will, muss an der QUELLE mithören, nicht im DOM nachsehen.
 */
let gesehen: string[] = [];
let abo: (() => void) | null = null;

/** Was seit dem letzten Mount an Toasts kam (Reihenfolge des Auftauchens). */
export function toastsSeen(): string[] {
  return [...gesehen];
}

/** Akkordeon-Schlüssel der drei Karten (müssen zu AppLockTab passen). */
export type SectionKey = 'appLockBio' | 'appLockPin' | 'appLockAuto';

/** Wie `navigator.credentials.create()` beim Einschalten ausgeht. */
export type BiometricOutcome =
  /** Liefert einen Nachweis → Biometrie an. */
  | 'ok'
  /** Liefert nichts → `enableBiometric` wirft `biometric_cancelled`. */
  | 'cancelled'
  /** Wirft irgendetwas → generischer Fehler. */
  | 'error';

export interface MountOptions {
  /** Sprache, in der die Seite gerendert wird ('de' | 'en'). */
  language: string;
  /** Welche Karte offen startet. */
  open?: SectionKey;
  /** PIN-Faktor bereits eingeschaltet. */
  pin?: boolean;
  /** Biometrie-Faktor bereits eingeschaltet. */
  biometric?: boolean;
  /** WebAuthn im Browser vorhanden (steuert `canUseBiometric`). Vorgabe: ja. */
  webAuthn?: boolean;
  /** Eingebaute Biometrie verfügbar (steuert `isPlatformAuthenticatorAvailable`). Vorgabe: ja. */
  platformAuthenticator?: boolean;
  /** Ausgang des Einschalt-Versuchs. Vorgabe: 'cancelled'. */
  outcome?: BiometricOutcome;
  /** Auto-Sperre-Einstellungen (sonst die Vorgaben aus `app-lock.ts`). */
  auto?: { idleEnabled?: boolean; idleMs?: number; lockOnBackground?: boolean };
  /**
   * `enablePin()` am Speichern scheitern lassen → der Text „PIN konnte nicht
   * gespeichert werden." wird erreichbar. Nachgebildet wird der echte Fall
   * (Speicher voll/gesperrt): `writeState()` fängt nichts ab, der Fehler aus
   * `localStorage.setItem` läuft bis in den `catch` der Seite durch.
   */
  pinSaveFails?: boolean;
}

/**
 * Steht hier auf Modul-Ebene, damit der Test die Verfügbarkeit NACH dem Mount
 * noch umlegen kann (`setPlatformAuthenticator(false)`): nur so ist der Zweig
 * `biometric_unavailable` aus `enableBiometric()` erreichbar. Über die
 * Oberfläche allein geht er nicht — ist beim Rendern keine Biometrie da, ist der
 * Schalter `disabled`. Erreichbar ist er nur, wenn die Verfügbarkeit zwischen
 * Rendern und Antippen wegbricht.
 */
let platformAvailable = true;

/** Verfügbarkeit der eingebauten Biometrie zur Laufzeit umlegen. */
export function setPlatformAuthenticator(available: boolean): void {
  platformAvailable = available;
}

/**
 * WebAuthn nachbilden. Ohne Attrappe hinge `navigator.credentials.create()` im
 * Test bis zum 60-s-Timeout des Aufrufs — und `isWebAuthnAvailable()` prüft auf
 * `window.PublicKeyCredential` UND `navigator.credentials.create`.
 */
function installWebAuthn(opts: MountOptions): void {
  const outcome = opts.outcome ?? 'cancelled';
  platformAvailable = opts.platformAuthenticator ?? true;

  if (opts.webAuthn === false) {
    // `typeof window.PublicKeyCredential === "undefined"` → canUseBiometric() false.
    Object.defineProperty(window, 'PublicKeyCredential', { configurable: true, value: undefined });
    return;
  }

  Object.defineProperty(window, 'PublicKeyCredential', {
    configurable: true,
    value: {
      isUserVerifyingPlatformAuthenticatorAvailable: () => Promise.resolve(platformAvailable),
    },
  });

  Object.defineProperty(navigator, 'credentials', {
    configurable: true,
    value: {
      create: () => {
        if (outcome === 'error') return Promise.reject(new Error('kein Authenticator im Test'));
        // `null` → enableBiometric() wirft `biometric_cancelled`.
        if (outcome === 'cancelled') return Promise.resolve(null);
        return Promise.resolve({ rawId: new Uint8Array([1, 2, 3]).buffer });
      },
      get: () => Promise.reject(new Error('kein Authenticator im Test')),
    },
  });
}

/** Hält den Akkordeon-Zustand wie `AppSettingsTab` — nur eine Karte offen. */
function Harness({ initialOpen }: { initialOpen: SectionKey | null }) {
  const [openSection, setOpenSection] = useState<string | null>(initialOpen);
  return React.createElement(AppLockSettingsSections, {
    openSection,
    onToggle: (key: string) => setOpenSection((prev) => (prev === key ? null : key)),
  });
}

/**
 * Setzt den Sperr-Zustand und mountet die Einstellungs-Sektionen frisch.
 *
 * `AppLockSettingsSections` liest `isBiometricEnabled()`/`isPinEnabled()`/
 * `getAutoLockSettings()` beim Rendern (useState-Initialisierer), nicht in einem
 * Effekt — der Zustand muss also VOR dem Mount stehen. Die Hash-Werte sind
 * Attrappen: geprüft wird nur, DASS ein Faktor eingetragen ist.
 *
 * Der Toast-Host wird mitgemountet (eigener Host-Knoten): `showAppToast()`
 * schreibt nur in den Store, gerendert wird sonst nirgends — ohne ihn wären die
 * Bestätigungs-Toasts im Test unsichtbar.
 */
export async function mountAppLockSettings(opts: MountOptions): Promise<void> {
  const state: Record<string, unknown> = {};
  if (opts.pin) state.pin = { saltB64: 'c2FsdA==', hashB64: 'aGFzaA==', iters: 200_000 };
  if (opts.biometric) state.biometric = { credentialIdB64: 'Y3JlZA' };
  localStorage.setItem(LOCK_KEY, JSON.stringify(state));

  if (opts.auto) {
    localStorage.setItem(
      AUTO_KEY,
      JSON.stringify({
        idleEnabled: false,
        idleMs: 5 * 60_000,
        lockOnBackground: false,
        ...opts.auto,
      }),
    );
  } else {
    localStorage.removeItem(AUTO_KEY);
  }

  installWebAuthn(opts);

  // Nach dem Vorbereiten scharf schalten — die Zeilen oben sollen noch schreiben.
  if (opts.pinSaveFails) {
    const realSetItem = localStorage.setItem.bind(localStorage);
    localStorage.setItem = (key: string, value: string) => {
      if (key === LOCK_KEY) throw new Error('kein Speicher im Test');
      realSetItem(key, value);
    };
  }

  await i18n.changeLanguage(opts.language);
  // 3715d: the spec measures tap targets — render only once the app's style is
  // in. Without it `min-h-[44px]` had no effect yet and the 44 px cases read
  // 21/38 px (the race of mount-layout tests, as in confirm-delete-stages).
  await import('@/styles/index.css');
  await document.fonts.ready;

  // Die echte App aus dem Weg räumen: sonst hängen die Sektionen unter ihr und
  // liegen außerhalb des sichtbaren Bereichs — Playwright kann dann nicht
  // klicken. Ausblenden statt entfernen, damit die laufende App nichts merkt.
  for (const id of ['root', 'boot-splash']) {
    const el = document.getElementById(id);
    if (el) el.style.display = 'none';
  }

  for (const id of [HOST_ID, TOAST_HOST_ID]) {
    document.getElementById(id)?.remove();
  }

  const toastHost = document.createElement('div');
  toastHost.id = TOAST_HOST_ID;
  document.body.appendChild(toastHost);
  createRoot(toastHost).render(React.createElement(AppToastHost));

  const host = document.createElement('div');
  host.id = HOST_ID;
  document.body.appendChild(host);
  createRoot(host).render(React.createElement(Harness, { initialOpen: opts.open ?? null }));

  // Mithören, was an Toasts herausgeht. Das Abo läuft neben dem Host her; der
  // Host zeigt sie, hier werden sie gezählt.
  abo?.();
  abo = subscribeAppToast((liste) => {
    for (const t of liste) if (!gesehen.includes(t.text)) gesehen.push(t.text);
  });

  await new Promise((r) => setTimeout(r, 250));
  // ERST JETZT auf null: was die echte App beim Hochfahren gemeldet hat, gehört
  // nicht dem Test. Ab hier zählt nur noch, was die Seite selbst auslöst.
  gesehen = [];
}
