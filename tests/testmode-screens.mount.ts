/**
 * Mount helpers for the test mode's screens (3461ac): the role pick and the
 * test run, rendered from the real components in the dev server.
 */
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import i18n from '@/i18n/i18n';
import TestRolePickScreen from '@/app/components/testmode/TestRolePickScreen';
import TestRunScreen from '@/app/components/testmode/TestRunScreen';
import TestModeSwitchCard from '@/app/components/testmode/TestModeSwitchCard';
import { startTestRun, stopTestRun } from '@/app/lib/testmode/test-run';
import { setSessionToken } from '@/app/auth/session-token';
import { checkHeldRole } from '@/app/lib/testmode/roles-api';
import { forgetLostRole } from '@/app/lib/testmode/test-mode-state';

let root: Root | null = null;

function freshHost(): HTMLElement {
  // The app does not start here, so its boot splash would stay over everything.
  document.getElementById('boot-splash')?.remove();
  root?.unmount();
  document.getElementById('testmode-host')?.remove();
  const host = document.createElement('div');
  host.id = 'testmode-host';
  // The app's own page (its welcome may stand) goes, so nothing lies over the screens.
  document.getElementById('root')?.remove();
  host.style.cssText = 'position:fixed;inset:0;overflow:auto;padding:16px;';
  host.className = 'bg-background text-fg';
  document.body.appendChild(host);
  return host;
}

export async function mountRolePick(): Promise<void> {
  await i18n.changeLanguage('de');
  (window as unknown as { __taken: string[] }).__taken = [];
  root = createRoot(freshHost());
  root.render(React.createElement(TestRolePickScreen, {
    onTaken: (r: string) => { (window as unknown as { __taken: string[] }).__taken.push(r); },
  }));
  await new Promise((r) => setTimeout(r, 300));
}

/** 3461dz: what TestModeHost does at start — ask the server, forget a freed role, show the pick. */
export async function checkRoleAndPick(role: string): Promise<string> {
  await i18n.changeLanguage('de');
  setSessionToken('test-session');
  const check = await checkHeldRole(role);
  if (check.state === 'lost' && !check.holds) {
    forgetLostRole(role);
    await mountRolePick();
  }
  return check.state + (check.holds ? `:${check.holds}` : '');
}

export async function mountSwitchCard(child = false): Promise<void> {
  await i18n.changeLanguage('de');
  if (child) localStorage.setItem('aregoland_identity', JSON.stringify({ deviceId: 'kind-geraet', displayName: 'Kind', is_child: true }));
  else localStorage.removeItem('aregoland_identity');
  root = createRoot(freshHost());
  root.render(React.createElement(TestModeSwitchCard));
  await new Promise((r) => setTimeout(r, 300));
}

export async function mountRunScreen(): Promise<void> {
  await i18n.changeLanguage('de');
  setSessionToken('test-session');
  // The specs answer /version with the build 'abc123'. Since 3483 the run loads
  // dev's newer build between two rounds (new-code.ts) — here that reload threw
  // the screen away for the app. Its brake says this build was tried already.
  sessionStorage.setItem('aregoland_testrun_reload', 'abc123');
  await startTestRun('kind');
  root = createRoot(freshHost());
  const noop = () => {};
  root.render(React.createElement(TestRunScreen, { onClose: noop, onOpenProfile: noop, onOpenQRCode: noop, onOpenSettings: noop, onOpenHelp: noop }));
  await new Promise((r) => setTimeout(r, 300));
}

export function abraeumen(): void {
  stopTestRun();
  root?.unmount();
  root = null;
}
