/**
 * Test-Helfer zu `kalender-ebenen-filter.spec.ts` (5 Day Module.md 5.54).
 *
 * Ein Kind-Konto in zwei Häusern, in denen auch seine Verwalterin ist, mit je
 * einem Termin heute. Seine
 * Ebenen-Einträge tragen eine eigene Wahl: „Schulklasse 4b" sichtbar mit eigener
 * Farbe, „Fussball Jugend" ausgeschaltet mit eigener Farbe. Die angekommene
 * Verwalter-Liste enthält nur eine fremde Kennung — beide Häuser sind also
 * ausgeblendet. Gemountet werden die ECHTEN Flächen: der Kalender-Schirm und
 * die Kalender-Einstellungen.
 *
 * Liegt bewusst unter tests/ (nicht src/): der Dev-Server liefert und
 * transformiert es, in den Produktions-Build geht es nicht ein.
 */
import React from 'react';
import { createRoot } from 'react-dom/client';
import CalendarScreen from '@/app/components/CalendarScreen';
import CalendarSettingsTab from '@/app/components/settings/CalendarSettingsTab';
import { saveVisibleSpaceIds } from '@/app/lib/calendar-proposals';
import { NAV } from './ui-standard-audit.base';
import i18n from '@/i18n/i18n';
import { whenCards } from '@/app/lib/core/app-core';

// 3642aa: card 14 lives in the core's cards module (card 0.134.5); the app
// opens this screen only once it stands — these mounts wait for it the same way.
await whenCards();

export const HOST_ID = 'kalender-ebenen-host';
export const TERMIN_SCHULE = 'Elternabend';
export const TERMIN_FUSSBALL = 'Training';

function iso(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function space(id: string, name: string, color: string, title: string) {
  return {
    id,
    name,
    color,
    founderId: 'AL-TEST-KIND-0001',
    // Die Verwalterin ist Mitglied: ihre Liste wirkt nur auf gemeinsame Häuser
    // (1774, `guardian-calendar-scope.ts`) — ohne sie gäbe es nichts einzuengen.
    members: [
      { deviceId: 'AL-TEST-KIND-0001', displayName: 'Kind', role: 'founder', roles: ['founder'] },
      { deviceId: 'AL-TEST-MAMA-0002', displayName: 'Mama', role: 'member', roles: ['member'] },
    ],
    channels: [],
    posts: [{ id: `post-${id}`, badge: 'event', title, eventDate: iso(new Date()), eventTime: '10:00' }],
  };
}

export const STORED_LAYERS = [
  { spaceId: 'sp-1', spaceName: 'Schulklasse 4b', color: 'blue', colorOverride: 'green', visible: true, updatedAt: '2026-09-01T08:00:00.000Z' },
  { spaceId: 'sp-2', spaceName: 'Fussball Jugend', color: 'orange', colorOverride: 'red', visible: false, updatedAt: '2026-09-01T08:00:00.000Z' },
];

function seed(filter: string[] | null): void {
  localStorage.clear();
  localStorage.setItem('aregoland_identity', JSON.stringify({
    deviceId: 'AL-TEST-KIND-0001',
    displayName: 'Kind',
    is_child: true,
    guardians: ['AL-TEST-MAMA-0002'],
  }));
  localStorage.setItem('aregoland_contacts', JSON.stringify([{ deviceId: 'AL-TEST-MAMA-0002', displayName: 'Mama' }]));
  localStorage.setItem('aregoland_fsk', JSON.stringify({ level: 6, verified: true, verifiedAt: '2026-01-01T00:00:00.000Z', method: 'parent' }));
  localStorage.setItem('aregoland_spaces', JSON.stringify([
    space('sp-1', 'Schulklasse 4b', 'blue', TERMIN_SCHULE),
    space('sp-2', 'Fussball Jugend', 'orange', TERMIN_FUSSBALL),
  ]));
  localStorage.setItem('aregoland_calendar_layers', JSON.stringify(STORED_LAYERS));
  localStorage.setItem('aregoland_child_settings', JSON.stringify(filter === null ? {} : { visibleSpaceIds: filter }));
}

function host(): HTMLElement {
  document.getElementById(HOST_ID)?.remove();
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

export async function mountCalendar(filter: string[] | null): Promise<void> {
  await i18n.changeLanguage('de');
  seed(filter);
  createRoot(host()).render(React.createElement(CalendarScreen, NAV as never));
  await new Promise((r) => setTimeout(r, 300));
}

export async function mountSettings(filter: string[] | null): Promise<void> {
  await i18n.changeLanguage('de');
  seed(filter);
  createRoot(host()).render(React.createElement(CalendarSettingsTab, { ...NAV, page: "day", onOpenSearch: () => {} } as never));
  await new Promise((r) => setTimeout(r, 300));
}

/** Der Verwalter hebt die Einschränkung auf — so, wie es beim Kind ankommt. */
export function liftFilter(): void {
  localStorage.setItem('aregoland_child_settings', JSON.stringify({}));
  window.dispatchEvent(new Event('aregoland-child-settings-changed'));
}

/** Der Verwalter gibt ein Haus frei. */
export function allowOnly(ids: string[]): void {
  saveVisibleSpaceIds(ids);
}

export function readLayers(): unknown {
  return JSON.parse(localStorage.getItem('aregoland_calendar_layers') ?? 'null');
}
