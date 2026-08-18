/**
 * Test-Helfer zu `device-suspension-ui.spec.ts` (Aufgabe 1159).
 *
 * Mountet den Sperr-Bildschirm einer Fern-Stilllegung — die eine Sperre, die
 * NUR mit dem EUDI-Nachweis aufgeht (Aras 1108h). Gleiche Bauform wie
 * `unlock-secret-ui.mount.ts`: liegt unter tests/, wird vom Vite-Dev-Server
 * ausgeliefert, geht nicht in den Produktions-Build ein, und die Stil-Wurzeln
 * kommen mit, damit die EAA-Messung die ECHTEN Klassen misst.
 */
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import '@/styles/index.css';
import '@/styles/app-lock.css';
import AccountLockedModal from '@/app/components/AccountLockedModal';
import { eudiProofFingerprint } from '@/app/auth/eudi-recovery';
import i18n from '@/i18n/i18n';

export const HOST_ID = 'device-suspension-host';

const LOCK_KEY = 'aregoland_device_lock';
const SEEN_KEY = 'aregoland_device_suspension_seen';
const EUDI_KEY = 'aregoland_eudi_hash';
const SECRET_KEY = 'aregoland_unlock_secret';

/** Der EUDI-Nachweis, den der Aussteller im Dialog gezeigt hat. */
export const PROOF = 'ABCD2345EFGH6789JKLM2345';
/** Der öffentliche Konto-Anker — der Server kennt ihn. Er darf hier NICHTS öffnen. */
export const ANCHOR = 'a'.repeat(64);
/** Ein eigenes Entsperr-Geheimnis. Es öffnet die anderen Sperren, diese nicht. */
export const SECRET = 'WXYZ2345MNPQ6789RSTU2345';
/** Ausstellungs-Zeit des Flags — beim Aufsperren wird genau sie gemerkt. */
export const ISSUED_AT = '2026-08-18T10:00:00.000Z';

let mounted: Root | null = null;
let unlocked = false;

/** Wurde die Sperre aufgehoben? Der einzige Weg dahin ist `onUnlock()`. */
export function wasUnlocked(): boolean {
  return unlocked;
}

export interface SuspendOptions {
  /**
   * Fingerabdruck im Riegel. Vorgabe: der echte zu PROOF. `null` = gar keiner
   * (dann gibt es keinen Weg zurück, und das Gerät gilt als NICHT gesperrt).
   */
  fingerprint?: string | null;
}

export async function mountSuspended(opts: SuspendOptions = {}): Promise<void> {
  await i18n.changeLanguage('de');
  unlocked = false;

  // Beide anderen Türöffner liegen bereit — sie dürfen hier trotzdem nichts
  // ausrichten. Genau das ist der Kern dieser Prüfung.
  localStorage.setItem(EUDI_KEY, ANCHOR);
  localStorage.setItem(SECRET_KEY, SECRET);
  localStorage.removeItem(SEEN_KEY);

  const fp = opts.fingerprint === undefined
    ? await eudiProofFingerprint({ source: 'self', value: PROOF })
    : opts.fingerprint;
  if (fp === null) localStorage.setItem(LOCK_KEY, JSON.stringify({ reason: 'suspended', at: ISSUED_AT }));
  else localStorage.setItem(LOCK_KEY, JSON.stringify({ reason: 'suspended', at: ISSUED_AT, proofFingerprint: fp, issuedAt: ISSUED_AT }));

  mounted?.unmount();
  mounted = null;
  document.getElementById(HOST_ID)?.remove();
  const host = document.createElement('div');
  host.id = HOST_ID;
  host.style.height = '100vh';
  document.body.appendChild(host);
  mounted = createRoot(host);
  mounted.render(
    React.createElement(AccountLockedModal, {
      variant: 'device-suspended',
      zClass: 'z-[90]',
      onUnlock: () => { unlocked = true; },
    }),
  );
  await new Promise((r) => setTimeout(r, 250));
}

/** Liegt der Riegel noch im Speicher? */
export function stillLocked(): boolean {
  return localStorage.getItem(LOCK_KEY) !== null;
}

/** Der Merker, der diese Stilllegung als erledigt vermerkt. */
export function liftedStamp(): string | null {
  return localStorage.getItem(SEEN_KEY);
}
