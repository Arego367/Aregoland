/**
 * Test helper for the 3372l specs (theme-link-dialog, cookbook-manager,
 * date-picker-years, diagnostics-send-now, delivery-mark, eudi-wallet-card).
 * Lives under tests/, served and transformed by the Vite dev server; not in
 * the build. Each function mounts ONE real screen part over the hidden app.
 */
import React from 'react';
import { createRoot } from 'react-dom/client';
import ThemeLinkDialog from '@/app/components/ThemeLinkDialog';
import CookbookManager from '@/app/components/CookbookManager';
import { DatePickerSheet } from '@/app/components/DateTimePickers';
import DiagnosticsTab from '@/app/components/DiagnosticsTab';
import DeliveryMark from '@/app/components/settings/DeliveryMark';
import EudiWalletCard from '@/app/components/settings/EudiWalletCard';
import { buildThemeShareUrl, decodeThemeShare, loadTheme, saveTheme, DEFAULT_THEME, type ThemeConfig } from '@/app/lib/theme';
import { addRecipe, loadRecipes } from '@/app/lib/recipes';
import { setSessionToken } from '@/app/auth/session-token';
import i18n from '@/i18n/i18n';
import { whenCards } from '@/app/lib/core/app-core';

// 3642aa: card 14 lives in the core's cards module (card 0.134.5); the app
// opens its screens only once it stands — these mounts wait for it the same way.
await whenCards();

export const HOST_ID = 'misc-host';

declare global {
  interface Window { __picked: string[]; __resent: number; __closed: number }
}

async function host(): Promise<HTMLElement> {
  await i18n.changeLanguage('de');
  window.__picked = [];
  window.__resent = 0;
  window.__closed = 0;
  document.getElementById(HOST_ID)?.remove();
  const root = document.getElementById('root');
  if (root) root.style.display = 'none';
  const el = document.createElement('div');
  el.id = HOST_ID;
  el.style.cssText = 'position:fixed;inset:0;z-index:10;overflow:auto;';
  document.body.appendChild(el);
  return el;
}
const settle = () => new Promise((r) => setTimeout(r, 300));
const noop = () => {};

// ── ThemeLinkDialog ─────────────────────────────────────────────────────────
const SHARED: ThemeConfig = { ...DEFAULT_THEME, mode: 'dark', accent: 'green', roundness: 'round', reduceMotion: true };

/** Opens the dialog the way App.tsx does: from the decoded `?theme=` link. Returns the link. */
export async function mountThemeLink(): Promise<string> {
  saveTheme(DEFAULT_THEME);
  const url = buildThemeShareUrl(SHARED);
  const config = decodeThemeShare(url);
  createRoot(await host()).render(React.createElement(ThemeLinkDialog, { config, onClose: () => { window.__closed++; } }));
  await settle();
  return url;
}
export function themeNow(): { stored: ThemeConfig; shared: ThemeConfig } {
  return { stored: loadTheme(), shared: SHARED };
}

// ── CookbookManager ─────────────────────────────────────────────────────────
export async function mountCookbook(): Promise<void> {
  addRecipe({ name: 'Spaghetti', ingredients: [{ name: 'Nudeln' }, { name: 'Tomaten' }] } as never);
  addRecipe({ name: 'Apfelkuchen', ingredients: [{ name: 'Äpfel' }] } as never);
  createRoot(await host()).render(React.createElement(CookbookManager, { onClose: noop }));
  await settle();
}
export function recipeNames(): string[] {
  return loadRecipes().map((r) => r.name).sort();
}

// ── DatePickerSheet ─────────────────────────────────────────────────────────
export async function mountDatePicker(value: string): Promise<void> {
  createRoot(await host()).render(React.createElement(DatePickerSheet, {
    open: true, value, ariaLabel: 'Datum wählen', onClose: noop,
    onPick: (d: string) => { window.__picked.push(d); },
  }));
  await settle();
}

// ── DiagnosticsTab ──────────────────────────────────────────────────────────
export async function mountDiagnostics(withSession: boolean): Promise<void> {
  if (withSession) setSessionToken('diag-send-now');
  createRoot(await host()).render(React.createElement(DiagnosticsTab, {
    onBack: noop, onOpenProfile: noop, onOpenQRCode: noop, onOpenSettings: noop,
  }));
  await settle();
}

// ── DeliveryMark ────────────────────────────────────────────────────────────
export async function mountDeliveryMarks(): Promise<void> {
  const e = React.createElement;
  const part = (id: string, el: React.ReactElement) => e('section', { id }, el);
  createRoot(await host()).render(e(React.Fragment, null,
    part('setting-waiting', e(DeliveryMark)),
    part('answer-waiting', e(DeliveryMark, { variant: 'answer' })),
    part('setting-refused', e(DeliveryMark, { state: 'refused', onResend: () => { window.__resent++; } })),
    part('answer-refused', e(DeliveryMark, { variant: 'answer', state: 'refused', onResend: () => { window.__resent++; } })),
    part('refused-no-resend', e(DeliveryMark, { state: 'refused' })),
  ));
  await settle();
}

// ── EudiWalletCard ──────────────────────────────────────────────────────────
export async function mountEudiCard(): Promise<void> {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  localStorage.setItem('aregoland_identity', JSON.stringify({
    deviceId: 'AC-EU-DI-00-01', keyType: 'jwk', displayName: 'Mia',
    privateKeyJwk: await crypto.subtle.exportKey('jwk', pair.privateKey),
    publicKeyJwk: await crypto.subtle.exportKey('jwk', pair.publicKey),
  }));
  localStorage.setItem('aregoland_eudi_hash', 'eudi-anchor-wallet');
  createRoot(await host()).render(React.createElement(EudiWalletCard, {
    t: i18n.t.bind(i18n) as never, isOpen: true, onToggle: noop,
  }));
  await settle();
}
