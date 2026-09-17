/**
 * Test-Helfer zu `security-settings-merged.spec.ts` (Aufgabe 1011b).
 *
 * Liegt bewusst unter tests/ (nicht src/), wird aber vom Vite-Dev-Server
 * ausgeliefert und transformiert — so lösen sich die nackten Import-Namen
 * (react, @/…) wie im echten App-Code auf. Nur der Dev-Server lädt das; in den
 * Produktions-Build geht es nicht ein. Vorbild: `app-lock-settings.mount.ts`.
 *
 * Der Helfer mountet BEIDE Seiten, um die es beim Zusammenlegen geht:
 * `mountSecurity()` den Sicherheits-Bereich (soll jetzt alle Schlösser tragen)
 * und `mountAppSettings()` die App-Einstellungen (sollen keins mehr tragen).
 * Erst zusammen zeigen sie, dass etwas UMGEZOGEN und nicht nur kopiert wurde.
 */
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import SecuritySettingsTab from '@/app/components/settings/SecuritySettingsTab';
import AppSettingsTab from '@/app/components/settings/AppSettingsTab';
import AppToastHost from '@/app/components/AppToast';
import i18n from '@/i18n/i18n';

export const HOST_ID = 'security-settings-merged-host';
export const TOAST_HOST_ID = 'security-settings-merged-toast-host';

const LOCK_KEY = 'aregoland_app_lock';
const AUTO_KEY = 'aregoland_app_lock_auto';
const SECURITY_KEY = 'aregoland_security_lock';
const LINK_SAFETY_KEY = 'aregoland_link_safety';
const ALLOW_LINKS_KEY = 'aregoland_allow_links';

export interface MountOptions {
  /** Sprache, in der die Seite gerendert wird ('de' | 'en'). */
  language: string;
  /** PIN-Faktor bereits eingeschaltet. */
  pin?: boolean;
  /** Biometrie-Faktor bereits eingeschaltet. */
  biometric?: boolean;
  /** Auto-Sperre-Einstellungen (sonst die Vorgaben aus `app-lock.ts`). */
  auto?: { idleEnabled?: boolean; idleMs?: number; lockOnBackground?: boolean };
  /** Schalter 1 — kein Internet → gesperrt. */
  offlineLock?: boolean;
  /** Schalter 2 — letzter Kontakt zu lange her → gesperrt. */
  lastContactLock?: boolean;
  /**
   * Identity fields that decide the key notice (1842). Default: a software key
   * (`keyType: 'jwk'`) — the browser case.
   */
  identity?: {
    keyType?: 'jwk' | 'webauthn' | 'android-keystore';
    hardwareSecurityLevel?: 'strongbox' | 'tee' | 'software' | 'unknown';
    hardwareUnlockRequired?: boolean;
  };
}

let mounted: Root | null = null;

/**
 * WebAuthn nachbilden, damit der Biometrie-Schalter im Test denselben Zustand
 * hat wie auf einem Gerät, das Biometrie kann — sonst ist er `disabled` und die
 * Seite zeigt statt des Normalfalls nur einen Nicht-verfügbar-Hinweis. Die
 * Attrappe wird hier nie ausgelöst (der Test klickt sie nicht an), sie hält nur
 * die Verfügbarkeits-Abfrage beim Rendern positiv.
 */
function installWebAuthn(): void {
  Object.defineProperty(window, 'PublicKeyCredential', {
    configurable: true,
    value: { isUserVerifyingPlatformAuthenticatorAvailable: () => Promise.resolve(true) },
  });
  Object.defineProperty(navigator, 'credentials', {
    configurable: true,
    value: {
      create: () => Promise.resolve(null),
      get: () => Promise.reject(new Error('kein Authenticator im Test')),
    },
  });
}

/** Alles wegräumen, was ein vorheriger Lauf liegen gelassen hat. */
function resetState(opts: MountOptions): void {
  const factors: Record<string, unknown> = {};
  if (opts.pin) factors.pin = { saltB64: 'c2FsdA==', hashB64: 'aGFzaA==', iters: 200_000 };
  if (opts.biometric) factors.biometric = { credentialIdB64: 'Y3JlZA' };
  localStorage.setItem(LOCK_KEY, JSON.stringify(factors));

  if (opts.auto) {
    localStorage.setItem(
      AUTO_KEY,
      JSON.stringify({ idleEnabled: false, idleMs: 5 * 60_000, lockOnBackground: false, ...opts.auto }),
    );
  } else {
    localStorage.removeItem(AUTO_KEY);
  }

  localStorage.setItem(
    SECURITY_KEY,
    JSON.stringify({
      offlineLockEnabled: !!opts.offlineLock,
      lastContactLockEnabled: !!opts.lastContactLock,
      lastContactWindowMs: 24 * 60 * 60 * 1000,
    }),
  );

  localStorage.setItem(
    'aregoland_identity',
    JSON.stringify({
      deviceId: 'AL-TEST-1842',
      displayName: 'Testmensch',
      publicKeyJwk: { kty: 'EC', crv: 'P-256', x: 'x', y: 'y' },
      createdAt: '2026-09-17T00:00:00.000Z',
      keyType: 'jwk',
      ...(opts.identity?.keyType === 'android-keystore' ? { keystoreAlias: 'aregoland-identity-test' } : {}),
      ...opts.identity,
    }),
  );

  // Die zwei Link-Schalter bleiben AUS: der Sicherheits-Bereich soll im
  // Ruhezustand gemessen werden, und ein eingeschalteter Prüf-Schalter würde
  // beim Mounten Listen nachladen wollen (fremdes Netz im Test).
  localStorage.removeItem(LINK_SAFETY_KEY);
  localStorage.removeItem(ALLOW_LINKS_KEY);
}

/** Host-Knoten vorbereiten: echte App ausblenden, alten Mount abräumen. */
async function prepareHost(language: string): Promise<HTMLElement> {
  await i18n.changeLanguage(language);

  // Die echte App aus dem Weg räumen: sonst hängt die Seite unter ihr und liegt
  // außerhalb des sichtbaren Bereichs — Playwright kann dann nicht klicken.
  // Ausblenden statt entfernen, damit die laufende App nichts merkt.
  for (const id of ['root', 'boot-splash']) {
    const el = document.getElementById(id);
    if (el) el.style.display = 'none';
  }

  mounted?.unmount();
  mounted = null;
  for (const id of [HOST_ID, TOAST_HOST_ID]) document.getElementById(id)?.remove();

  const toastHost = document.createElement('div');
  toastHost.id = TOAST_HOST_ID;
  document.body.appendChild(toastHost);
  createRoot(toastHost).render(React.createElement(AppToastHost));

  const host = document.createElement('div');
  host.id = HOST_ID;
  // Beide Seiten sind Vollbild-Layouts (flex h-full) und brauchen eine Höhe.
  // GENAU das Fenster, nicht mehr: ragt der Host darunter hinaus, bekommt
  // Playwright eine tiefstehende Karte nie ins Bild — es scrollt den inneren
  // Bereich, und die Karte landet trotzdem unter dem Fensterrand.
  host.style.height = '100vh';
  document.body.appendChild(host);
  return host;
}

const noop = () => {};

/** Der zusammengelegte Sicherheits-Bereich (Konto → Sicherheit). */
export async function mountSecurity(opts: MountOptions): Promise<void> {
  resetState(opts);
  installWebAuthn();
  const host = await prepareHost(opts.language);
  mounted = createRoot(host);
  mounted.render(
    React.createElement(SecuritySettingsTab, {
      t: (key: string, o?: Record<string, unknown>) => i18n.t(key, o) as string,
      onBack: noop,
      onOpenProfile: noop,
      onOpenQRCode: noop,
      onOpenSettings: noop,
      onOpenSearch: noop,
    }),
  );
  // Der Biometrie-Zustand kommt aus einem Effekt (`isPlatformAuthenticatorAvailable`),
  // nicht aus dem ersten Rendern — kurz nachlaufen lassen.
  await new Promise((r) => setTimeout(r, 250));
}

/** Die App-Einstellungen — hier darf KEIN Schloss mehr stehen. */
export async function mountAppSettings(opts: MountOptions): Promise<void> {
  resetState(opts);
  installWebAuthn();
  const host = await prepareHost(opts.language);
  mounted = createRoot(host);
  mounted.render(
    React.createElement(AppSettingsTab, {
      onBack: noop,
      onOpenProfile: noop,
      onOpenQRCode: noop,
      onOpenSettings: noop,
      onOpenSearch: noop,
    }),
  );
  await new Promise((r) => setTimeout(r, 250));
}
