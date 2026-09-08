/**
 * Test-Helfer zu `money-donation-fsk.spec.ts` (1354t). Liegt wie
 * `fsk-tiles.mount.ts` unter tests/, wird vom Vite-Dev-Server ausgeliefert und
 * transformiert — so lösen sich die nackten Import-Namen (react, @/…) wie im
 * echten App-Code auf. Nur der Dev-Server lädt das; in den Produktions-Build
 * geht es nicht ein.
 *
 * Mountet den GELD-Schirm auf einer wählbaren FSK-Stufe. Der Schirm selbst ist
 * der Prüfgegenstand: die KACHEL steht auf 0 (das misst `fsk-tiles.spec.ts`),
 * die SPENDE darin auf 12 — und ob die Schnittkante dazwischen sitzt, sieht man
 * nur im Schirm.
 */
import React from 'react';
import { createRoot } from 'react-dom/client';
import MoneyScreen from '@/app/components/MoneyScreen';
import { deriveDeviceIdFromJwk } from '@/app/auth/crypto';
import i18n from '@/i18n/i18n';

const IDENTITY_KEY = 'aregoland_identity';
const FSK_KEY = 'aregoland_fsk';

const NAV = {
  onBack: () => {},
  onOpenProfile: () => {},
  onOpenQRCode: () => {},
  onOpenSettings: () => {},
  onOpenHelp: () => {},
};

export async function mountMoneyScreen(fskLevel: number): Promise<void> {
  // Card 0.31: Ohne gemerkte Wahl startet die App in der Sprachwahl — ganz ohne
  // Sprachdatei. Dieser Prüfstand misst deutsche Texte, also fordert er Deutsch
  // ausdrücklich an; sonst stünden hier die Notbehelfe aus den Schlüsselnamen.
  await i18n.changeLanguage('de');

  const pair = await crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'],
  );
  const publicKeyJwk = await crypto.subtle.exportKey('jwk', pair.publicKey);
  const deviceId = await deriveDeviceIdFromJwk(publicKeyJwk);
  // Unter FSK 12 gehört ein Verwalter dazu — die Stufe 0/6 kommt von ihm
  // (`fsk-tiles.mount.ts` macht es genauso). Für diesen Schirm ändert das
  // nichts; es hält das Konto nur in einem Zustand, den es real gibt.
  const guarded = fskLevel < 12
    ? { is_child: true, guardians: ['AC-MONEY-FSK-VERWALTER'] }
    : {};
  localStorage.setItem(IDENTITY_KEY, JSON.stringify({
    deviceId, publicKeyJwk, createdAt: new Date().toISOString(), ...guarded,
  }));
  localStorage.setItem(FSK_KEY, JSON.stringify({
    level: fskLevel,
    verified: fskLevel > 0,
    verifiedAt: new Date().toISOString(),
    method: fskLevel >= 12 ? 'eudi' : 'parent',
  }));
  // Bestätigtes Gerät: sonst schöbe `DeviceConfirmBanner` seinen eigenen
  // Hinweis ganz oben ein, und die Messung „unter 12 steht nur der
  // Stand-Hinweis" hinge an einem zweiten, unbeteiligten Zustand.
  localStorage.setItem('aregoland_device_trusted', 'true');

  const host = document.createElement('div');
  host.id = 'money-host';
  document.body.appendChild(host);
  createRoot(host).render(React.createElement(MoneyScreen, NAV as never));
  await new Promise((r) => setTimeout(r, 150));
}
