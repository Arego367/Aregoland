/**
 * Test-Helfer zu `kalender-verwalter-ausschnitt.spec.ts` (Deckblatt 1774).
 *
 * Zwei Seiten derselben Regel, beide am ECHTEN Bauteil:
 *  - der Familien-Reiter des Verwalters: er bietet nur Häuser an, in denen
 *    auch das Kind ist, und schreibt die Auswahl in seinen Spiegel;
 *  - der Kalender des Kindes in der Verfassung aus der Messung: angekommene
 *    Liste mit nur fremden Kennungen, Kind in zwei eigenen Häusern ohne
 *    Verwalter.
 *
 * Liegt bewusst unter tests/ (nicht src/): der Dev-Server liefert und
 * transformiert es, in den Produktions-Build geht es nicht ein.
 */
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import FamilyTab from '@/app/components/settings/FamilyTab';
import CalendarScreen from '@/app/components/CalendarScreen';
import CalendarSettingsTab from '@/app/components/settings/CalendarSettingsTab';
import { NAV } from './ui-standard-audit.base';
import i18n from '@/i18n/i18n';
import { generateIdentityKeyPair, exportKeyPairAsJWK } from '@/app/auth/crypto';
import { whenCards } from '@/app/lib/core/app-core';

// 3642aa: card 14 lives in the core's cards module (card 0.134.5); the app
// opens this screen only once it stands — these mounts wait for it the same way.
await whenCards();

export const HOST_ID = 'kalender-ausschnitt-host';
export const GUARDIAN_ID = 'AL-TEST-MAMA-0001';
export const CHILD_ID = 'AL-TEST-KIND-0009';
export const CHILD_NAME = 'Mia Wilkat';
export const TERMIN_SCHULE = 'Wandertag';
export const TERMIN_FUSSBALL = 'Training';

let root: Root | null = null;
let originalFetch: typeof window.fetch | null = null;

function iso(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function member(deviceId: string, displayName: string) {
  return { deviceId, displayName, role: 'member', roles: ['member'] };
}

function space(id: string, name: string, members: ReturnType<typeof member>[], termin?: string) {
  return {
    id,
    name,
    color: 'blue',
    founderId: members[0].deviceId,
    members,
    channels: [],
    posts: termin ? [{ id: `post-${id}`, badge: 'event', title: termin, eventDate: iso(new Date()), eventTime: '10:00' }] : [],
  };
}

function host(): HTMLElement {
  unmount();
  for (const id of ['root', 'boot-splash']) {
    const el = document.getElementById(id);
    if (el) el.style.display = 'none';
  }
  const h = document.createElement('div');
  h.id = HOST_ID;
  h.style.cssText = 'position:fixed;inset:0;z-index:9999;background:#fff;display:flex;flex-direction:column;overflow:auto;';
  document.body.appendChild(h);
  return h;
}

export function unmount(): void {
  if (originalFetch) { window.fetch = originalFetch; originalFetch = null; }
  root?.unmount();
  root = null;
  document.getElementById(HOST_ID)?.remove();
}

/**
 * Verwalterin „Mama" mit zwei Häusern: „Familie Wilkat" (Mia ist Mitglied) und
 * „Fussballverein" (nur Mama). `shared = false`: Mia ist in keinem davon.
 * `held` ist die Liste, die für Mia gerade im Spiegel steht.
 */
export async function mountGuardian(opts: { shared?: boolean; held?: string[] | null } = {}): Promise<void> {
  localStorage.clear();
  await i18n.changeLanguage('de');
  const pair = await generateIdentityKeyPair();
  const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(pair);
  localStorage.setItem('aregoland_identity', JSON.stringify({
    deviceId: GUARDIAN_ID, displayName: 'Mama', publicKeyJwk, privateKeyJwk, createdAt: '2026-01-01T08:00:00.000Z', keyType: 'jwk',
  }));
  localStorage.setItem('aregoland_al_id', GUARDIAN_ID);
  localStorage.setItem('aregoland_contacts', JSON.stringify([]));
  localStorage.setItem('aregoland_linked_children', JSON.stringify([
    { childId: CHILD_ID, alId: CHILD_ID, fsk_stufe: 6, groupId: CHILD_ID, displayName: CHILD_NAME, firstName: 'Mia', lastName: 'Wilkat' },
  ]));
  const familie = opts.shared === false
    ? [member(GUARDIAN_ID, 'Mama')]
    : [member(GUARDIAN_ID, 'Mama'), member(CHILD_ID, 'Mia')];
  localStorage.setItem('aregoland_spaces', JSON.stringify([
    space('familie', 'Familie Wilkat', familie),
    space('fussballverein', 'Fussballverein', [member(GUARDIAN_ID, 'Mama')]),
  ]));
  if (opts.held !== undefined && opts.held !== null) {
    localStorage.setItem('aregoland_child_visible_spaces', JSON.stringify({ [CHILD_ID]: opts.held }));
  }

  originalFetch ??= window.fetch.bind(window);
  window.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (url.includes('/whoami') || url.includes('/child-settings/')) {
      return new Response(JSON.stringify({}), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return originalFetch!(input, init);
  }) as typeof window.fetch;

  root = createRoot(host());
  root.render(React.createElement(FamilyTab, {
    t: i18n.t.bind(i18n),
    initialChildId: CHILD_ID,
    onBack: () => undefined,
    onOpenProfile: () => undefined,
    onOpenQRCode: () => undefined,
    onOpenSettings: () => undefined,
    onOpenHelp: () => undefined,
    onOpenSearch: () => undefined,
  } as never));
}

/** Was im Spiegel der Verwalterin für Mia steht — `null`, wenn keine Liste. */
export function readMirror(): string[] | null {
  const map = JSON.parse(localStorage.getItem('aregoland_child_visible_spaces') ?? '{}');
  return Array.isArray(map[CHILD_ID]) ? map[CHILD_ID] : null;
}

/**
 * Mias Gerät in der Verfassung aus der Messung (1774e): zwei eigene Häuser,
 * in keinem ist die Verwalterin; angekommene Liste nur mit fremden Kennungen.
 * `guardianInSchool`: die Verwalterin ist doch in der Schulklasse — die
 * Gegenprobe, dass die Liste dort weiter wirkt. `guardianEverywhere`: sie ist
 * in beiden Häusern, die Liste blendet also alles aus. `settings`: statt des
 * Kalenders die Kalender-Einstellungen.
 */
export async function mountChild(opts: { list: string[] | null; guardianInSchool?: boolean; settings?: boolean; guardianEverywhere?: boolean }): Promise<void> {
  localStorage.clear();
  await i18n.changeLanguage('de');
  localStorage.setItem('aregoland_identity', JSON.stringify({
    deviceId: CHILD_ID, displayName: 'Mia', is_child: true, guardians: [GUARDIAN_ID],
  }));
  localStorage.setItem('aregoland_contacts', JSON.stringify([{ deviceId: GUARDIAN_ID, displayName: 'Mama' }]));
  localStorage.setItem('aregoland_fsk', JSON.stringify({ level: 6, verified: true, verifiedAt: '2026-01-01T00:00:00.000Z', method: 'parent' }));
  const schule = opts.guardianInSchool || opts.guardianEverywhere
    ? [member(CHILD_ID, 'Mia'), member(GUARDIAN_ID, 'Mama')]
    : [member(CHILD_ID, 'Mia'), member('AL-TEST-LEHRERIN-0003', 'Frau Berg')];
  const fussball = opts.guardianEverywhere
    ? [member(CHILD_ID, 'Mia'), member(GUARDIAN_ID, 'Mama')]
    : [member(CHILD_ID, 'Mia')];
  localStorage.setItem('aregoland_spaces', JSON.stringify([
    space('kind-haus-1', 'Schulklasse 4b', schule, TERMIN_SCHULE),
    space('kind-haus-2', 'Fussball Jugend', fussball, TERMIN_FUSSBALL),
  ]));
  localStorage.setItem('aregoland_calendar_layers', JSON.stringify([
    { spaceId: 'kind-haus-1', spaceName: 'Schulklasse 4b', color: 'blue', visible: true, updatedAt: '2026-09-01T08:00:00.000Z' },
    { spaceId: 'kind-haus-2', spaceName: 'Fussball Jugend', color: 'orange', visible: true, updatedAt: '2026-09-01T08:00:00.000Z' },
  ]));
  localStorage.setItem('aregoland_child_settings', JSON.stringify(opts.list === null ? {} : { visibleSpaceIds: opts.list }));
  root = createRoot(host());
  root.render(opts.settings
    ? React.createElement(CalendarSettingsTab, { ...NAV, page: "day", onOpenSearch: () => {} } as never)
    : React.createElement(CalendarScreen, NAV as never));
  await new Promise((r) => setTimeout(r, 300));
}
