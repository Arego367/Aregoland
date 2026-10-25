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
import { whenCards } from '@/app/lib/core/app-core';
import { addPasswordEntry, initPasswordsSync, loadPasswordEntries } from '@/app/lib/passwords/entries';
import { totp } from '@/app/lib/passwords/totp';
import { encodeBarcode, type BarcodeFormat } from '@/app/lib/barcode-encode';
import { addPasskey, initPasskeysSync, loadPasskeys } from '@/app/lib/passwords/passkeys';
import { makePasskeyKey } from '@/app/lib/passwords/webauthn';
import { addVaultCard, addVaultTicket, initVaultCardsSync, loadVaultCards, localToday, normalizeCode } from '@/app/lib/passwords/cards';

/** A day `days` from today, `YYYY-MM-DD` on this device's clock. */
function dayFromToday(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return localToday(d);
}

export const HOST_ID = 'passwords-host';
/** „12345678901234567890" in base32 — the RFC 6238 SHA-1 test key. */
export const RFC_SECRET = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';

export async function mountPasswords(opts: { secondGithub?: boolean; cards?: boolean; dark?: boolean; passkeys?: boolean } = {}): Promise<void> {
  // 3642z: the entries run in the core's cards module (card 0.134.5), as the
  // screen's chunk loader awaits it in the app.
  await whenCards();
  localStorage.removeItem('aregoland_passwords');
  localStorage.removeItem('aregoland_vault_cards');
  localStorage.removeItem('aregoland_vault_filters');
  localStorage.removeItem('aregoland_vault_filter_menu');
  localStorage.removeItem('aregoland_vault_passkeys');
  initPasskeysSync();
  initPasswordsSync();
  initVaultCardsSync();
  if (opts.cards) {
    // 597ay: two cards, a ticket today, one with two seats in ten days, one past.
    addVaultCard({ name: 'Payback', code: normalizeCode('3083011449127745', 'barcode')! });
    addVaultCard({ name: 'Stadtbücherei', code: normalizeCode('4006381333931', 'barcode')! });
    addVaultTicket({ name: 'Kino: Dune', date: dayFromToday(0), time: '19:45', place: 'Kino am Markt', seats: [{ code: { value: 'KINO-1', format: 'qr' } }] });
    addVaultTicket({
      name: 'Coldplay', date: dayFromToday(10), time: '20:00', doors: '18:00', place: 'Olympiastadion Berlin',
      seats: [{ code: { value: 'CP-1', format: 'qr' }, seat: 'Block C · Reihe 12 · Platz 7' }, { code: { value: 'CP-2', format: 'qr' }, seat: 'Block C · Reihe 12 · Platz 8' }],
    });
    addVaultTicket({ name: 'Hertha BSC', date: dayFromToday(-5), seats: [{ code: { value: 'HB', format: 'qr' } }] });
  }
  document.documentElement.classList.toggle('dark', !!opts.dark);
  addPasswordEntry({
    name: 'GitHub',
    username: 'aras-wilkat',
    password: 'v9#Qe2!mTz7Lr4xW',
    url: 'github.com',
    otp: { secret: RFC_SECRET, account: 'aras@example.com', issuer: 'GitHub', algorithm: 'SHA1', digits: 6, period: 30 },
  });
  if (opts.secondGithub) addPasswordEntry({ name: 'github', username: 'work-account', password: 'x' });
  addPasswordEntry({ name: 'Sparkasse', username: 'aras.w', password: 'Hb4!kR8zWq2#', url: 'sparkasse.de', note: 'Online-Banking' });
  if (opts.passkeys) {
    // 597cu: GitHub has a passkey besides its password; „webauthn.io" is only a passkey.
    const entries = loadPasswordEntries();
    const gh = entries.find((e) => e.name === 'GitHub')!;
    const only = addPasswordEntry({ name: 'webauthn.io', url: 'webauthn.io' })!;
    for (const [entryId, rpId, userName] of [[gh.id, 'github.com', 'aras-wilkat'], [only.id, 'webauthn.io', 'aras']] as const) {
      const key = await makePasskeyKey();
      addPasskey({ id: key.credentialId, entryId, rpId, userName, userHandle: 'dXNlcg', privateKey: key.privateJwk, createdAt: '2026-10-02T10:00:00Z', createdOn: 'Pixel 8' });
    }
  }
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

export function cardNames(): string[] {
  return loadVaultCards().map((e) => e.name).sort();
}

/** 597bf: the camera is a canvas showing one barcode, so the real reader reads it. */
export function stageBarcodeCamera(value: string, format: BarcodeFormat): void {
  const modules = encodeBarcode(value, format)!.modules;
  const scale = 4;
  const quiet = 12;
  const side = (modules.length + quiet * 2) * scale;
  const canvas = document.createElement('canvas');
  canvas.width = side;
  canvas.height = side;
  const ctx = canvas.getContext('2d')!;
  const draw = () => {
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, side, side);
    ctx.fillStyle = '#000';
    modules.forEach((dark, x) => { if (dark) ctx.fillRect((x + quiet) * scale, side * 0.3, scale, side * 0.4); });
  };
  draw();
  setInterval(draw, 100);
  const md = navigator.mediaDevices;
  md.getUserMedia = async () => canvas.captureStream(10);
  md.enumerateDevices = async () => [
    { kind: 'videoinput', deviceId: 'canvas', label: 'Canvas', groupId: 'c', toJSON() { return this; } } as MediaDeviceInfo,
  ];
}

export function cardCodes(): Record<string, string> {
  return Object.fromEntries(loadVaultCards().filter((c) => c.kind === 'card').map((c) => [c.name, c.kind === 'card' ? `${c.code.format}:${c.code.value}` : '']));
}

export function ticketCodes(): Record<string, string> {
  return Object.fromEntries(loadVaultCards().flatMap((c) => (c.kind === 'ticket' && c.name !== 'Kino: Dune' && c.name !== 'Coldplay' && c.name !== 'Hertha BSC' ? [[c.name, c.seats.map((s) => `${s.code.format}:${s.code.value}`).join('|')]] : [])));
}

export function passkeyCount(): number {
  return loadPasskeys().length;
}
