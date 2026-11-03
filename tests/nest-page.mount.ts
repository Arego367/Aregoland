/**
 * Test helper for `nest-page.spec.ts` (4225w). Served and transformed by the
 * Vite dev server like the other *.mount.ts helpers; never part of a build.
 * Mounts the Nest's card of the Wolke root or its page against a real Nest
 * byte server the spec started (its address comes in as `url`).
 */
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import i18n from '@/i18n/i18n';
import { whenCards } from '@/app/lib/core/app-core';

await whenCards();

let root: Root | null = null;

function host(): HTMLElement {
  document.getElementById('nest-host')?.remove();
  const el = document.createElement('div');
  el.id = 'nest-host';
  el.style.cssText = 'position:fixed;inset:0;z-index:9999;display:flex;flex-direction:column;background:var(--color-background,#fff);overflow:auto;';
  document.body.appendChild(el);
  return el;
}

/** The account material the transport derives the Nest key from. */
function account(secret: string): void {
  localStorage.setItem('aregoland_eudi_hash', 'e'.repeat(64));
  localStorage.setItem('aregoland_account_secret', secret);
}

export async function mountRootCard(url: string, secret: string): Promise<void> {
  await i18n.changeLanguage('de');
  account(secret);
  const { NestRootCard } = await import('@/app/components/cloud/NestPage');
  root?.unmount();
  root = createRoot(host());
  root.render(React.createElement(NestRootCard, { endpoint: { url }, onOpen: () => { (window as unknown as { __opened?: boolean }).__opened = true; } }));
}

export async function mountPage(url: string, secret: string): Promise<void> {
  await i18n.changeLanguage('de');
  account(secret);
  const { getNestByteTransport } = await import('@/app/lib/nest/nest-byte-transport');
  getNestByteTransport().setEndpoints([{ url }]);
  const NestPage = (await import('@/app/components/cloud/NestPage')).default;
  root?.unmount();
  root = createRoot(host());
  root.render(React.createElement(NestPage, {
    endpoint: { url },
    onBack: () => {},
    onOpenProfile: () => {}, onOpenQRCode: () => {}, onOpenSettings: () => {}, onOpenHelp: () => {},
    onRemoved: () => { (window as unknown as { __removed?: boolean }).__removed = true; },
  }));
}

export async function endpointsLeft(): Promise<number> {
  const { getNestByteTransport } = await import('@/app/lib/nest/nest-byte-transport');
  return getNestByteTransport().getEndpoints().length;
}

/** 4225x: the page of one byte area (Fotos / Videos / Dokumente). */
export async function mountArea(url: string, secret: string, area: 'photos' | 'videos' | 'documents'): Promise<void> {
  await i18n.changeLanguage('de');
  account(secret);
  const { getNestByteTransport } = await import('@/app/lib/nest/nest-byte-transport');
  getNestByteTransport().setEndpoints([{ url }]);
  const NestAreaPage = (await import('@/app/components/cloud/NestAreaPage')).default;
  root?.unmount();
  root = createRoot(host());
  root.render(React.createElement(NestAreaPage, {
    area, nestName: null, onBack: () => {},
    onOpenProfile: () => {}, onOpenQRCode: () => {}, onOpenSettings: () => {}, onOpenHelp: () => {},
  }));
}

/** 4225x: the Wolke root's three rows. */
export async function mountAreaRows(url: string, secret: string): Promise<void> {
  await i18n.changeLanguage('de');
  account(secret);
  const { NestAreaRows } = await import('@/app/components/cloud/NestAreaPage');
  root?.unmount();
  root = createRoot(host());
  root.render(React.createElement(NestAreaRows, {
    endpoints: [{ url }],
    onOpen: (a: string) => { (window as unknown as { __area?: string }).__area = a; },
  }));
}

/** 4225av: a Nest that does not answer now, last seen `agoMs` ago by this device. */
export async function mountRootCardSeen(url: string, secret: string, nestId: string, agoMs: number): Promise<void> {
  await i18n.changeLanguage('de');
  account(secret);
  const { markDeviceSeen } = await import('@/app/lib/device-last-seen');
  markDeviceSeen(nestId, new Date(Date.now() - agoMs).toISOString());
  const { NestRootCard } = await import('@/app/components/cloud/NestPage');
  root?.unmount();
  root = createRoot(host());
  root.render(React.createElement(NestRootCard, { endpoint: { url, deviceId: nestId }, onOpen: () => {} }));
}
