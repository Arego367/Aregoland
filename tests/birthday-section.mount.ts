/**
 * Test-Helfer zu `birthday-section.spec.ts`. Liegt bewusst unter tests/ (nicht
 * src/), wird aber vom Vite-Dev-Server ausgeliefert und transformiert — so lösen
 * sich die nackten Import-Namen (react, @/…) wie im echten App-Code auf. Nur der
 * Dev-Server lädt das; in den Produktions-Build geht es nicht ein.
 */
import React from 'react';
import { createRoot } from 'react-dom/client';
import ProfileScreen from '@/app/components/ProfileScreen';
import i18n from '@/i18n/i18n';

const PROFILE_KEY = 'aregoland_profile';

/** Setzt ein Profil und mountet den Profil-Bildschirm frisch. */
export async function mountProfile(profile: Record<string, unknown>): Promise<void> {
  // Card 0.31: Ohne gemerkte Wahl startet die App in der Sprachwahl — ganz ohne
  // Sprachdatei. Dieser Prüfstand misst deutsche Texte, also fordert er Deutsch
  // ausdrücklich an; sonst stünden hier die Notbehelfe aus den Schlüsselnamen.
  await i18n.changeLanguage('de');
  localStorage.setItem(PROFILE_KEY, JSON.stringify(profile));
  localStorage.setItem('aregoland_identity', JSON.stringify({ displayName: 'Testmensch' }));

  document.getElementById('profile-host')?.remove();
  const host = document.createElement('div');
  host.id = 'profile-host';
  host.style.cssText = 'position:fixed;inset:0;z-index:9999;overflow:auto;';
  document.body.appendChild(host);

  const noop = () => {};
  createRoot(host).render(
    React.createElement(ProfileScreen, {
      onBack: noop,
      onOpenQRCode: noop,
      onOpenSettings: noop,
      onOpenHelp: noop,
    }),
  );
  await new Promise((r) => setTimeout(r, 250));
}
