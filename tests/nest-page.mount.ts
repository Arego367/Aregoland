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

/**
 * 4307aq: a put-up into an area as „In mein Nest legen" does it (the
 * transport's offerObject, not automatic) — while the area page stays open.
 * Returns how many holders confirmed it.
 */
export async function putUp(area: 'photos' | 'videos' | 'documents', name: string, mime: string, text: string): Promise<number> {
  const { getNestByteTransport } = await import('@/app/lib/nest/nest-byte-transport');
  const t = getNestByteTransport() as unknown as { ownDeviceId: string; stopped: boolean; getEndpoints(): { url: string }[]; setEndpoints(e: unknown[]): void };
  // This device keeps the area on its Nest (as the Nest card's „Alle Geräte“ does).
  const nestId = 'AC-4225-W000';
  t.ownDeviceId = 'me';
  t.stopped = false;
  t.setEndpoints(t.getEndpoints().map((e) => ({ ...e, deviceId: nestId })));
  localStorage.setItem('aregoland_nest_placements', JSON.stringify({
    me: { deviceId: 'me', placements: { [area]: 'all' }, updatedAt: '2026-11-06T00:00:00Z' },
    [nestId]: { deviceId: nestId, placements: {}, updatedAt: '2026-11-06T00:00:00Z' },
  }));
  const r = await (t as unknown as { offerObject(i: unknown): Promise<{ confirmed: number }> }).offerObject({ name, mime, blob: new Blob([text], { type: mime }), area });
  return r.confirmed;
}

/**
 * 5354a/g: the page as an owner with a guest list — an identity of its own,
 * two contacts (Karin, Mia) and Mia as the own child.
 */
export async function mountGuestsPage(url: string, secret: string): Promise<void> {
  const { createIdentity } = await import('@/app/auth/identity');
  await createIdentity('Aras');
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const jwk = await crypto.subtle.exportKey('jwk', pair.publicKey);
  localStorage.setItem('aregoland_contacts', JSON.stringify([
    { deviceId: 'karin-5354', displayName: 'Karin Wilkat', publicKeyJwk: jwk, addedAt: '2026-12-01T08:00:00.000Z' },
    { deviceId: 'mia-5354', displayName: 'Mia Wilkat', publicKeyJwk: jwk, addedAt: '2026-12-01T08:00:00.000Z' },
  ]));
  localStorage.setItem('aregoland_linked_children', JSON.stringify([
    { childId: 'mia-5354', alId: 'mia-5354', fsk_stufe: 0, groupId: 'mia-5354', displayName: 'Mia Wilkat', firstName: 'Mia' },
  ]));
  await mountPage(url, secret);
}

/** 5354g: the owner's notes of the offers made (pot `nest_invite_sent`). */
export async function sentInvites(): Promise<{ contactDeviceId: string; child?: boolean }[]> {
  const { sentNestInvites } = await import('@/app/lib/nest/nest-invite');
  return sentNestInvites();
}

/** 5355: the page with a session — „Diagnose jetzt senden" needs one; and the app's own recordings for the check that they do not ride along. */
export async function mountDiagPage(url: string, secret: string): Promise<void> {
  const { setSessionToken } = await import('@/app/auth/session-token');
  setSessionToken('session-5355-diag');
  await mountPage(url, secret);
}
