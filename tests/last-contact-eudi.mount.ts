/**
 * Test-Helfer zu `last-contact-eudi.spec.ts` (Aufgabe 1011c).
 *
 * Liegt bewusst unter tests/ (nicht src/), wird aber vom Vite-Dev-Server
 * ausgeliefert und transformiert — so lösen sich die nackten Import-Namen
 * (react, @/…) wie im echten App-Code auf. Nur der Dev-Server lädt das; in den
 * Produktions-Build geht es nicht ein. Vorbild: `app-lock-settings.mount.ts`.
 *
 * Gemountet wird auf eine LEERE Seite ohne App-Boot (`BLANK` in der Spec).
 * Begründung siehe `prepareHost()`.
 *
 * Drei Mount-Punkte, weil die Eskalation an drei Stellen sitzt:
 *  • `mountGate()` — eine winzige Sonde um `useSecurityGate()`. Hier wird die
 *    eigentliche Sicherheits-Aussage gemessen: ein frischer Kontakt öffnet die
 *    eskalierte Sperre NICHT.
 *  • `mountSettings()` — der echte Sicherheits-Bereich, für Schalter, FSK-Sperre
 *    und den zweistufigen Nachweis-Dialog.
 *  • `mountLockedModal()` — der Sperrbildschirm der Eskalation.
 */
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
// Dieselben Stil-Wurzeln, die sonst `main-app.tsx` mitbringt. Der Test rendert
// auf einer LEEREN Seite (`BLANK` in der Spec), dort bootet die App nicht — die
// Stile bringt also niemand sonst. Ohne sie hätten die Knöpfe keine Größe, und
// die Tap-Ziel-Prüfung (EAA, ≥ 44 px) mäße nackte Knöpfe statt der echten
// Klassen. Muster: `lock-screen.mount.ts`.
import '@/styles/index.css';
import '@/styles/app-lock.css';
import SecuritySettingsTab from '@/app/components/settings/SecuritySettingsTab';
import AccountLockedModal from '@/app/components/AccountLockedModal';
import { useSecurityGate } from '@/app/hooks/use-security-gate';
import { recordContact, SECURITY_CONTACT_EVENT } from '@/app/auth/security-lock';
import i18n from '@/i18n/i18n';

export const HOST_ID = 'last-contact-eudi-host';

const SECURITY_KEY = 'aregoland_security_lock';
const LAST_CONTACT_KEY = 'aregoland_last_contact';
const LATCH_KEY = 'aregoland_last_contact_locked';
const FSK_KEY = 'aregoland_fsk';
const EUDI_HASH_KEY = 'aregoland_eudi_hash';
const LINK_SAFETY_KEY = 'aregoland_link_safety';
const APP_LOCK_KEY = 'aregoland_app_lock';

/** Der Hash, den die Tests als „mein EUDI-Hash" verwenden. */
export const TEST_EUDI_HASH = 'test-eudi-hash-1011c';

export interface MountOptions {
  /** FSK-Stufe des Kontos (entscheidet, ob die Eskalation einschaltbar ist). */
  fskLevel?: 0 | 6 | 12 | 16 | 18;
  /** Liegt ein EUDI-Hash auf dem Gerät? Vorgabe: ja. */
  withEudiHash?: boolean;
  /** Schalter 2 (Tage-Sperre) an? Vorgabe: ja. */
  lastContactLock?: boolean;
  /** Eskalation an? Vorgabe: nein (Default der App). */
  eudiEscalation?: boolean;
  /** Erlaubtes Fenster ohne Kontakt in ms. Vorgabe: 1 Minute. */
  windowMs?: number;
  /**
   * Wie alt der letzte Kontakt beim Mounten ist, in ms. Grösser als
   * `windowMs` = das Fenster ist abgelaufen. Vorgabe: frisch (0).
   */
  contactAgeMs?: number;
  /** Riegel liegt schon (simuliert einen Neustart nach dem Einrasten). */
  latched?: boolean;
}

let mounted: Root | null = null;

/** Ausgangszustand setzen — alles, was die Seite beim Rendern liest. */
function seed(opts: MountOptions): void {
  localStorage.setItem(
    SECURITY_KEY,
    JSON.stringify({
      offlineLockEnabled: false,
      lastContactLockEnabled: opts.lastContactLock ?? true,
      lastContactWindowMs: opts.windowMs ?? 60_000,
      lastContactEudiEnabled: !!opts.eudiEscalation,
    }),
  );
  localStorage.setItem(LAST_CONTACT_KEY, String(Date.now() - (opts.contactAgeMs ?? 0)));

  if (opts.latched) localStorage.setItem(LATCH_KEY, new Date().toISOString());
  else localStorage.removeItem(LATCH_KEY);

  localStorage.setItem(
    FSK_KEY,
    JSON.stringify({
      level: opts.fskLevel ?? 18,
      verified: (opts.fskLevel ?? 18) > 0,
      verifiedAt: new Date(0).toISOString(),
      method: 'eudi',
    }),
  );

  if (opts.withEudiHash === false) localStorage.removeItem(EUDI_HASH_KEY);
  else localStorage.setItem(EUDI_HASH_KEY, TEST_EUDI_HASH);

  // Die Link-Prüfung bleibt aus — sonst lüde die Seite beim Mounten Listen
  // (fremdes Netz im Test). Die App-Sperre-Karten bleiben ohne Faktor.
  localStorage.removeItem(LINK_SAFETY_KEY);
  localStorage.setItem(APP_LOCK_KEY, '{}');
}

/**
 * Host-Knoten vorbereiten: alten Mount abräumen, frischen Knoten anhängen.
 *
 * Hier stand bis Aufgabe 1037 ein `display:none` auf `#root`/`#boot-splash` —
 * die echte App bootete mit und wurde nur versteckt. Das machte den Tabulator-
 * Fall blind: was versteckt ist, steht in keiner Tab-Reihenfolge, also lagen
 * ALLE fokussierbaren Elemente der Seite im Dialog und „kommt nicht dahinter"
 * war trivial erfüllt — mit Falle wie ohne. Schlimmer noch: die versteckte App
 * rendert bei dieser Aussaat ihre eigene Eskalations-Sperre samt Fokus-Falle.
 * Deren Container ist `display:none`, sie findet darin nichts Fokussierbares und
 * hält den Fokus per `preventDefault()` fest — es bewegte sich bei Tab
 * überhaupt nichts mehr. Seither mountet die Spec auf einer LEEREN Seite ohne
 * App-Boot (`BLANK`), und hier ist nichts mehr zu verstecken.
 */
async function prepareHost(): Promise<HTMLElement> {
  await i18n.changeLanguage('de');

  mounted?.unmount();
  mounted = null;
  document.getElementById(HOST_ID)?.remove();

  const host = document.createElement('div');
  host.id = HOST_ID;
  host.style.height = '100vh';
  document.body.appendChild(host);
  return host;
}

/**
 * Sonde um das Gate: schreibt Zustand und Grund als data-Attribute an einen
 * Knoten. Absichtlich ohne Oberfläche — geprüft wird die ENTSCHEIDUNG des
 * Hooks, nicht wie sie aussieht.
 */
function GateProbe(): React.ReactElement {
  const gate = useSecurityGate();
  return React.createElement('div', {
    id: 'gate-state',
    'data-gated': String(gate.gated),
    'data-reason': gate.reason ?? 'none',
  });
}

export async function mountGate(opts: MountOptions): Promise<void> {
  seed(opts);
  const host = await prepareHost();
  mounted = createRoot(host);
  mounted.render(React.createElement(GateProbe));
  // Das Gate wertet in einem Effekt aus (`evaluate` ist async) — nachlaufen lassen.
  await new Promise((r) => setTimeout(r, 250));
}

/**
 * Einen gültigen Kontakt nachstellen — genau das, was ein wieder online
 * gebrachtes Gerät auslöst (device-sync/presence rufen `recordContact()`).
 * Das Ereignis wird zusätzlich direkt gefeuert, weil `recordContact()` eine
 * 2-Sekunden-Drossel hat und der Test nicht darauf warten soll.
 */
export async function fireContact(): Promise<void> {
  recordContact();
  window.dispatchEvent(new CustomEvent(SECURITY_CONTACT_EVENT));
  await new Promise((r) => setTimeout(r, 250));
}

/** Steht der Riegel im Speicher? (Beweis, dass er einen Neustart überlebt.) */
export function isLatched(): boolean {
  return localStorage.getItem(LATCH_KEY) !== null;
}

/** Der gespeicherte Schalter-Zustand — die Wahrheit, nicht die Anzeige. */
export function readSettings(): Record<string, unknown> {
  return JSON.parse(localStorage.getItem(SECURITY_KEY) ?? '{}') as Record<string, unknown>;
}

const noop = () => {};

export async function mountSettings(opts: MountOptions): Promise<void> {
  seed(opts);
  const host = await prepareHost();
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
  await new Promise((r) => setTimeout(r, 250));
}

export async function mountLockedModal(opts: MountOptions): Promise<void> {
  seed(opts);
  const host = await prepareHost();
  mounted = createRoot(host);
  mounted.render(
    React.createElement(AccountLockedModal, {
      variant: 'stale-contact',
      onUnlock: noop,
    }),
  );
  await new Promise((r) => setTimeout(r, 250));
}
