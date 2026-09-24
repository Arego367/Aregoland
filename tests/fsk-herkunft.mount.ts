/**
 * Test-Helfer zu `fsk-herkunft.spec.ts` (1714gz). Gleiche Bauform wie
 * `fsk-guardian-ask.mount.ts`: liegt unter tests/, wird vom Vite-Dev-Server
 * ausgeliefert und transformiert, geht nicht in den Produktions-Build ein.
 *
 * Mountet die FSK-Seite mit einem FREI GESETZTEN FSK-Satz. Anders als der
 * Nachbar-Helfer nimmt er den ganzen Satz entgegen: die Status-Karte oben
 * entscheidet an `method`, und genau die sechs Auspraegungen sind der
 * Gegenstand (1714hh: `"account"` kam dazu, `null`-mit-Stufe blieb als Rest) — sie ueber die echten Setz-Wege herzustellen hiesse, fuenf
 * verschiedene Server-Antworten nachzubauen und dabei das zu messen, was
 * `guardian-fsk-stale.smoke.mjs` schon misst.
 */
import React from 'react';
import { createRoot } from 'react-dom/client';
import FskTab from '@/app/components/settings/FskTab';
import { deriveDeviceIdFromJwk } from '@/app/auth/crypto';
import i18n from '@/i18n/i18n';

const IDENTITY_KEY = 'aregoland_identity';
const FSK_KEY = 'aregoland_fsk';
const NOOP = () => {};

export interface FskSatz {
  level: number;
  verified: boolean;
  method: 'eudi' | 'parent' | 'self' | 'account' | null;
  eudiHash?: string | null;
}

export async function mountFskHerkunft(satz: FskSatz): Promise<void> {
  await i18n.changeLanguage('de');

  const pair = await crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'],
  );
  const publicKeyJwk = await crypto.subtle.exportKey('jwk', pair.publicKey);
  const deviceId = await deriveDeviceIdFromJwk(publicKeyJwk);
  localStorage.setItem(IDENTITY_KEY, JSON.stringify({
    deviceId, publicKeyJwk, createdAt: new Date().toISOString(),
  }));
  localStorage.setItem(FSK_KEY, JSON.stringify({
    level: satz.level,
    verified: satz.verified,
    verifiedAt: satz.verified ? new Date().toISOString() : null,
    method: satz.method,
    eudiHash: satz.eudiHash ?? null,
  }));

  // Hidden, not removed — a removed `#root` races the boot's `createRoot` and
  // wakes the start dead-man over this rig (2307a, `fsk-guardian-ask.mount.ts`).
  for (const id of ['root', 'boot-splash']) {
    const el = document.getElementById(id);
    if (el) el.style.display = 'none';
  }
  const host = document.createElement('div');
  host.id = 'fsk-herkunft-host';
  host.style.position = 'fixed';
  host.style.inset = '0';
  host.style.overflow = 'auto';
  document.body.appendChild(host);

  createRoot(host).render(
    React.createElement(FskTab, {
      onBack: NOOP, t: i18n.t.bind(i18n), onOpenProfile: NOOP, onOpenQRCode: NOOP,
      onOpenSettings: NOOP, onOpenSearch: NOOP,
    } as never),
  );
  await new Promise((r) => setTimeout(r, 150));
}
