/**
 * Test-Helfer zu `device-hold-ui.spec.ts` (1951b). Wird vom Vite-Dev-Server
 * ausgeliefert und transformiert, geht nie in den Build.
 */
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import ChildDeviceHoldsSection from '@/app/components/settings/ChildDeviceHoldsSection';
import DeviceHoldWaitingNotice from '@/app/components/DeviceHoldWaitingNotice';
import SentDeviceHoldsList from '@/app/components/settings/SentDeviceHoldsList';
import { generateIdentityKeyPair, deriveDeviceId, exportKeyPairAsJWK } from '@/app/auth/crypto';
import i18n from '@/i18n/i18n';

let root: Root | null = null;

async function ident(name: string) {
  const pair = await generateIdentityKeyPair();
  const deviceId = await deriveDeviceId(pair.publicKey);
  const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(pair);
  return { deviceId, displayName: name, publicKeyJwk, privateKeyJwk, keyType: 'jwk', createdAt: new Date().toISOString() };
}

async function prepare(): Promise<HTMLElement> {
  await i18n.changeLanguage('de');
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline && !(document.getElementById('root')?.childElementCount)) {
    await new Promise((r) => setTimeout(r, 50));
  }
  await new Promise((r) => setTimeout(r, 100));
  const appRoot = document.getElementById('root');
  if (appRoot) appRoot.style.display = 'none';
  root?.unmount();
  document.getElementById('hold-host')?.remove();
  const host = document.createElement('div');
  host.id = 'hold-host';
  document.body.appendChild(host);
  root = createRoot(host);
  return host;
}

const t = (key: string, opts?: Record<string, unknown>) => i18n.t(key, opts as never) as string;

/** Verwalter-Sicht. Die Liste kommt vom (im Test abgefangenen) Server. */
export async function mountGuardian(childNames: Record<string, string>): Promise<void> {
  const self = await ident('Tom');
  localStorage.setItem('aregoland_identity', JSON.stringify(self));
  await prepare();
  root!.render(React.createElement(ChildDeviceHoldsSection, { t, childName: (id: string) => childNames[id] ?? '?' }));
  await new Promise((r) => setTimeout(r, 400));
}

/** Das wartende Gerät mit einem gemerkten Hinweis. */
export async function mountWaiting(names: string[]): Promise<string> {
  const self = await ident('Neu');
  localStorage.setItem('aregoland_identity', JSON.stringify(self));
  localStorage.setItem('aregoland_device_hold_waiting', JSON.stringify([{ deviceId: self.deviceId, guardianNames: names, since: Date.now(), approved: false }]));
  await prepare();
  root!.render(React.createElement(DeviceHoldWaitingNotice, { t }));
  await new Promise((r) => setTimeout(r, 400));
  return self.deviceId;
}

/** Das Kind-Gerät mit einer gesendeten Frage. */
export async function mountSent(): Promise<void> {
  const self = await ident('Mia');
  const papa = await ident('Tom');
  const neu = await ident('Neu');
  localStorage.setItem('aregoland_identity', JSON.stringify({ ...self, is_child: true, guardians: [papa.deviceId] }));
  localStorage.setItem('aregoland_contacts', JSON.stringify([{ deviceId: papa.deviceId, displayName: 'Papa Tom' }]));
  localStorage.setItem('aregoland_device_holds_sent', JSON.stringify([{ target: { deviceId: neu.deviceId, publicKeyJwk: neu.publicKeyJwk }, requestedAt: Date.now() }]));
  const w = window as unknown as { __connected?: number };
  w.__connected = 0;
  await prepare();
  root!.render(React.createElement(SentDeviceHoldsList, { t, onConnect: () => { w.__connected = (w.__connected ?? 0) + 1; } }));
  await new Promise((r) => setTimeout(r, 400));
}
