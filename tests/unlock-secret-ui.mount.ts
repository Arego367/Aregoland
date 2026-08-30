/**
 * Test-Helfer zu `unlock-secret-ui.spec.ts` (Aufgabe 1061).
 *
 * Mountet die beiden Oberflächen, an denen das Entsperr-Geheimnis hängt: den
 * Sperr-Bildschirm (`AccountLockedModal`) und die Sicherheits-Einstellungen mit
 * der neuen Karte. Liegt bewusst unter tests/ (nicht src/), wird aber vom
 * Vite-Dev-Server ausgeliefert und transformiert; in den Produktions-Build geht
 * es nicht ein.
 *
 * Die Stil-Wurzeln kommen mit, weil die EAA-Messung die ECHTEN Klassen messen
 * soll und nicht nackte Knöpfe (dasselbe Muster wie `lock-emergency.mount.ts`).
 */
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import '@/styles/index.css';
import '@/styles/app-lock.css';
import AccountLockedModal from '@/app/components/AccountLockedModal';
import { setUnlockSecret } from '@/app/auth/unlock-secret';
import SecuritySettingsTab from '@/app/components/settings/SecuritySettingsTab';
import i18n from '@/i18n/i18n';

export const HOST_ID = 'unlock-secret-host';

const EUDI_KEY = 'aregoland_eudi_hash';
const SECRET_KEY = 'aregoland_unlock_secret';
const FSK_KEY = 'aregoland_fsk';

/** So sieht ein eudi_hash aus: 64 Zeichen hex. Der Server kennt genau diesen Wert. */
export const ANCHOR = 'a'.repeat(64);

let mounted: Root | null = null;

/** Wurde die Sperre aufgehoben? Der einzige Weg dahin ist `onUnlock()`. */
let unlocked = false;
export function wasUnlocked(): boolean {
  return unlocked;
}

async function prepareHost(): Promise<HTMLElement> {
  await i18n.changeLanguage('de');
  unlocked = false;
  mounted?.unmount();
  mounted = null;
  document.getElementById(HOST_ID)?.remove();
  const host = document.createElement('div');
  host.id = HOST_ID;
  host.style.height = '100vh';
  document.body.appendChild(host);
  return host;
}

export interface LockOptions {
  /** Konto-Anker hinterlegen (der Wert, den der Server kennt). Vorgabe: ja. */
  anchor?: boolean;
  /** Eigenes Entsperr-Geheimnis hinterlegen — dann ist der Übergang vorbei. */
  secret?: string | null;
}

function seed(opts: LockOptions): void {
  if (opts.anchor === false) localStorage.removeItem(EUDI_KEY);
  else localStorage.setItem(EUDI_KEY, ANCHOR);
  if (opts.secret) localStorage.setItem(SECRET_KEY, opts.secret);
  else localStorage.removeItem(SECRET_KEY);
}

/** Sperr-Bildschirm (Selbst-Sperre). */
export async function mountLocked(opts: LockOptions = {}): Promise<void> {
  seed(opts);
  const host = await prepareHost();
  mounted = createRoot(host);
  mounted.render(
    React.createElement(AccountLockedModal, { onUnlock: () => { unlocked = true; } }),
  );
  await new Promise((r) => setTimeout(r, 250));
}

/**
 * Sicherheits-Einstellungen. FSK 18 wird gesetzt, damit auch die Eskalation der
 * Tage-Sperre sichtbar ist (sie hängt an der Stufe).
 */
export async function mountSecuritySettings(opts: LockOptions = {}): Promise<void> {
  seed(opts);
  localStorage.setItem(FSK_KEY, JSON.stringify({ level: 18, verified: true }));
  const host = await prepareHost();
  mounted = createRoot(host);
  const noop = () => {};
  mounted.render(
    React.createElement(SecuritySettingsTab, {
      t: i18n.t.bind(i18n),
      onBack: noop,
      onOpenProfile: noop,
      onOpenQRCode: noop,
      onOpenSettings: noop,
      onOpenSearch: noop,
    }),
  );
  await new Promise((r) => setTimeout(r, 250));
}

/**
 * Ein eigenes Gerät reicht das Entsperr-Geheimnis herüber, WÄHREND der
 * Sperr-Bildschirm steht (1261). Genau der Weg des Geräte-Abgleichs:
 * `setUnlockSecret()` schreibt den Wert und meldet ihn über
 * `UNLOCK_SECRET_EVENT` — daran hängt die Anzeige. Wartet einen Tick, damit
 * React den Nachzug gerendert hat.
 */
export async function applyUnlockSecretFromSibling(value: string): Promise<void> {
  setUnlockSecret(value);
  await new Promise((r) => setTimeout(r, 150));
}

/** Was aktuell als Entsperr-Geheimnis im Speicher liegt (oder null). */
export function storedSecret(): string | null {
  return localStorage.getItem(SECRET_KEY);
}

/** Der Konto-Anker im Speicher — er darf sich durch nichts hiervon ändern. */
export function storedAnchor(): string | null {
  return localStorage.getItem(EUDI_KEY);
}
