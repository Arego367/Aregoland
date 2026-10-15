/**
 * Test-Helfer zu `passwords-screen.spec.ts` (597). Gemountet wird der ECHTE
 * Tresor-Bildschirm mit zwei Einträgen: GitHub (Login + 2FA-Code mit dem
 * Schlüssel aus RFC 6238) und Sparkasse (nur Login).
 */
import React from 'react';
import { createRoot } from 'react-dom/client';
import PasswordsScreen from '@/app/components/PasswordsScreen';
import AppToastHost from '@/app/components/AppToast';
import i18n from '@/i18n/i18n';
import { addPasswordEntry, initPasswordsSync, loadPasswordEntries } from '@/app/lib/passwords/entries';
import { totp } from '@/app/lib/passwords/totp';

export const HOST_ID = 'passwords-host';
/** „12345678901234567890" in base32 — the RFC 6238 SHA-1 test key. */
export const RFC_SECRET = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';

export async function mountPasswords(opts: { secondGithub?: boolean } = {}): Promise<void> {
  localStorage.removeItem('aregoland_passwords');
  initPasswordsSync();
  addPasswordEntry({
    name: 'GitHub',
    username: 'aras-wilkat',
    password: 'v9#Qe2!mTz7Lr4xW',
    url: 'github.com',
    otp: { secret: RFC_SECRET, account: 'aras@example.com', issuer: 'GitHub', algorithm: 'SHA1', digits: 6, period: 30 },
  });
  if (opts.secondGithub) addPasswordEntry({ name: 'github', username: 'work-account', password: 'x' });
  addPasswordEntry({ name: 'Sparkasse', username: 'aras.w', password: 'Hb4!kR8zWq2#', url: 'sparkasse.de', note: 'Online-Banking' });
  await i18n.changeLanguage('de');

  for (const id of ['root', 'boot-splash']) {
    const el = document.getElementById(id);
    if (el) el.style.display = 'none';
  }
  document.getElementById(HOST_ID)?.remove();
  const host = document.createElement('div');
  host.id = HOST_ID;
  host.style.height = '100vh';
  document.body.appendChild(host);
  const noop = () => {};
  createRoot(host).render(
    React.createElement(React.Fragment, null,
      React.createElement(PasswordsScreen, { onBack: noop, onOpenProfile: noop, onOpenQRCode: noop, onOpenSettings: noop }),
      React.createElement(AppToastHost),
    ),
  );
  await new Promise(resolve => setTimeout(resolve, 80));
}

/** The code the vault must show right now, computed independently of the screen. */
export async function expectedCode(): Promise<string> {
  const key = new TextEncoder().encode('12345678901234567890');
  return totp(key, Date.now(), { algorithm: 'SHA1', digits: 6, period: 30 });
}

export function names(): string[] {
  return loadPasswordEntries().map((e) => e.name).sort();
}
