/**
 * Test-Helfer zu `fsk-tiles.spec.ts` (1057d). Liegt wie `al-id-section.mount.ts`
 * unter tests/, wird vom Vite-Dev-Server ausgeliefert und transformiert — so
 * lösen sich die nackten Import-Namen (react, @/…) wie im echten App-Code auf.
 * Nur der Dev-Server lädt das; in den Produktions-Build geht es nicht ein.
 *
 * Mountet die Startseiten-EINSTELLUNG (Kachel-Liste + Start-Bildschirm-Auswahl)
 * auf einer wählbaren FSK-Stufe. Ohne diesen Prüfstand ließe sich nur die
 * Startseite selbst messen — die Einstellung ist aber die zweite Stelle, an der
 * die Namen der ausgeblendeten Kacheln sonst weiter dastünden.
 */
import React from 'react';
import { createRoot } from 'react-dom/client';
import { StartScreenSettingsSections } from '@/app/components/settings/StartScreenSettingsTab';
import { deriveDeviceIdFromJwk } from '@/app/auth/crypto';
import i18n from '@/i18n/i18n';

const IDENTITY_KEY = 'aregoland_identity';
const FSK_KEY = 'aregoland_fsk';

export async function mountStartScreenSettings(fskLevel: number): Promise<void> {
  // Card 0.31: Ohne gemerkte Wahl startet die App in der Sprachwahl — ganz ohne
  // Sprachdatei. Dieser Prüfstand misst deutsche Texte, also fordert er Deutsch
  // ausdrücklich an; sonst stünden hier die Notbehelfe aus den Schlüsselnamen.
  await i18n.changeLanguage('de');

  const pair = await crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'],
  );
  const publicKeyJwk = await crypto.subtle.exportKey('jwk', pair.publicKey);
  const deviceId = await deriveDeviceIdFromJwk(publicKeyJwk);
  // 1129b: Unter FSK 12 gehört ein Verwalter dazu — die Stufe 0/6 kommt von ihm.
  // Ohne ihn verschwände die Haus-Kachel auch aus dieser Liste (ein Konto ohne
  // Verwalter kommt in kein Haus); das ist ein anderer Fall und wird in
  // `space-join-guardian.spec.ts` geprüft.
  const guarded = fskLevel < 12
    ? { is_child: true, guardians: ['AC-FSK-TILES-VERWALTER'] }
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

  const host = document.createElement('div');
  host.id = 'start-screen-host';
  document.body.appendChild(host);

  // Die Kachel-Karte muss AUFGEKLAPPT sein, sonst steht die Liste gar nicht im
  // DOM und der Test wäre grün, ohne sie je gesehen zu haben.
  createRoot(host).render(
    React.createElement(StartScreenSettingsSections, { openSection: 'startTiles', onToggle: () => {} }),
  );
  await new Promise((r) => setTimeout(r, 150));
}
