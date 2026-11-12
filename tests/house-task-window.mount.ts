/**
 * Test helper for `house-task-window.spec.ts` (4698). Lives under tests/,
 * served by the Vite dev server; not in the build.
 *
 * Mounts the REAL house task page (RoomTaskManagerSection) for a made-up house
 * with this device as founder and one member, on the real stores.
 */
import React from 'react';
import { createRoot } from 'react-dom/client';
import RoomTaskManagerSection from '@/app/components/RoomTaskManagerSection';
import i18n from '@/i18n/i18n';
import { whenCards } from '@/app/lib/core/app-core';
import { createIdentity, loadIdentity } from '@/app/auth/identity';

await whenCards();

export const HOST_ID = 'house-task-host';
export const HOUSE = 'Schwimmverein Prüf';
export const PETRA = 'c3c3c3c3c3c3c3c3c3c3c3c3';

export async function mountHouseTasks(): Promise<void> {
  await i18n.changeLanguage('de');
  if (!loadIdentity()) await createIdentity('Aras Prüf');
  const me = loadIdentity()!.deviceId;
  const space = {
    id: 'space-4698', name: HOUSE, description: '', template: 'verein', color: 'from-blue-600 to-cyan-500', founderId: me,
    members: [{ deviceId: me, role: 'founder', displayName: 'Aras Prüf' }, { deviceId: PETRA, role: 'member', displayName: 'Petra Lang' }],
    posts: [], channels: [], rooms: [], customRoles: [], createdAt: new Date().toISOString(), visibility: 'private', fsk: 0,
  };
  localStorage.setItem('aregoland_spaces', JSON.stringify([space]));
  document.getElementById(HOST_ID)?.remove();
  const root = document.getElementById('root');
  if (root) root.style.display = 'none';
  const host = document.createElement('div');
  host.id = HOST_ID;
  host.style.cssText = 'position:fixed;inset:0;z-index:10;overflow:auto;';
  document.body.appendChild(host);
  createRoot(host).render(React.createElement(RoomTaskManagerSection, {
    spaceId: space.id,
    spaceName: HOUSE,
    myDeviceId: me,
    members: [{ deviceId: me, displayName: 'Aras Prüf', role: 'founder' }, { deviceId: PETRA, displayName: 'Petra Lang', role: 'member' }],
    customRoleNames: [],
    canCreate: true,
    viewerRole: 'founder',
  }));
  await new Promise((r) => setTimeout(r, 300));
}
