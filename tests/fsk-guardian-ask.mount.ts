/**
 * Test-Helfer zu `fsk-guardian-ask.spec.ts` (1714w, seit 2990 die eigene Freischaltung). Liegt wie
 * `fsk-tiles.mount.ts` unter tests/, wird vom Vite-Dev-Server ausgeliefert und
 * transformiert — so lösen sich die nackten Import-Namen (react, @/…) wie im
 * echten App-Code auf. Nur der Dev-Server lädt das; in den Produktions-Build
 * geht es nicht ein.
 *
 * Mountet die FSK-Seite der Einstellungen für ein BETREUTES Kind. Der Weg
 * dorthin führt in der App über das Kopf-Menü (`AppHeader`, Eintrag
 * `account-settings`) und zwei weitere Schirme; den zu klicken misst die
 * Navigation, nicht die Wahl. Gemountet wird darum der Schirm selbst — wie es
 * `ui-standard-audit.konto.mount.ts` für dieselbe Seite tut.
 */
import React from 'react';
import { createRoot } from 'react-dom/client';
import FskTab from '@/app/components/settings/FskTab';
import { deriveDeviceIdFromJwk } from '@/app/auth/crypto';
import i18n from '@/i18n/i18n';

const IDENTITY_KEY = 'aregoland_identity';
const FSK_KEY = 'aregoland_fsk';
const NOOP = () => {};

/**
 * @param mitVerwalter true = betreutes Kind (Verwalter eingetragen, Stufe vom
 *   Verwalter). false = dieselbe Seite ohne Verwalter — die Gegenprobe, ohne
 *   die der Kind-Zweig auch dann grün wäre, wenn er IMMER griffe.
 */
export async function mountFskSeite(mitVerwalter: boolean): Promise<void> {
  // Card 0.31: Ohne gemerkte Wahl startet die App in der Sprachwahl — ganz ohne
  // Sprachdatei. Dieser Prüfstand misst deutsche Texte, also fordert er Deutsch
  // ausdrücklich an; sonst stünden hier die Notbehelfe aus den Schlüsselnamen.
  await i18n.changeLanguage('de');

  const pair = await crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'],
  );
  const publicKeyJwk = await crypto.subtle.exportKey('jwk', pair.publicKey);
  // 2990: das Kind speichert 12+ selbst — dafür unterschreibt es (`/fsk/self-set`).
  const privateKeyJwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
  const deviceId = await deriveDeviceIdFromJwk(publicKeyJwk);
  const betreut = mitVerwalter
    ? { is_child: true, guardians: ['aabbccddeeff001122334455'] }
    : {};
  localStorage.setItem(IDENTITY_KEY, JSON.stringify({
    deviceId, keyType: 'jwk', publicKeyJwk, privateKeyJwk, createdAt: new Date().toISOString(), ...betreut,
  }));
  // Stufe 6, gesetzt vom Verwalter — die Lage, in der 0/6 beim Verwalter liegen
  // und 12+ beim Kind (2990).
  localStorage.setItem(FSK_KEY, JSON.stringify({
    level: 6, verified: true, verifiedAt: new Date().toISOString(),
    method: mitVerwalter ? 'parent' : 'self',
  }));

  // The app itself is booting under `#root` (the test calls `/` so that Vite
  // serves the modules). Left visible, this rig would lie UNDER it — Playwright
  // found the card but could not click it („element is outside of the
  // viewport"). So it is hidden, NOT removed, like every other mount helper:
  // `page.goto` returns before the boot has rendered, and a removed `#root`
  // made its `createRoot` throw — the 8 s dead-man in `main-app.tsx` then put
  // „Der Start ist nicht fertig geworden" over this rig and the first click
  // timed out (2307a, one run in three). Hidden, the boot finishes unseen.
  for (const id of ['root', 'boot-splash']) {
    const el = document.getElementById(id);
    if (el) el.style.display = 'none';
  }

  const host = document.createElement('div');
  host.id = 'fsk-seite-host';
  // `FskTab` ist `h-full` — ohne gesetzte Höhe des Elternteils fiele der
  // Blätter-Bereich auf 0 zusammen und die aufgeklappte Karte stünde außerhalb
  // des Sichtfelds. `fixed inset-0` gibt ihm das Fenster.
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
