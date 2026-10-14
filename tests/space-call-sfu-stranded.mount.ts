/**
 * Test-Helfer zu `space-call-sfu-lost.spec.ts` (3278). Mountet das ECHTE
 * `SpaceCallOverlay` in einem laufenden Anruf mit neun Teilnehmern ohne Bild —
 * einmal mit, einmal ohne die Karte „Bild und Ton sind abgebrochen". Vorbild:
 * `app-toast.mount.ts`.
 */
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import SpaceCallOverlay from '@/app/components/SpaceCallOverlay';
import i18n from '@/i18n/i18n';

export const HOST_ID = 'space-call-sfu-stranded-host';

let root: Root | null = null;
/** Wie oft „Neu beitreten" angekommen ist. */
export let rejoins = 0;

export async function mountStranded(sfuStranded: boolean): Promise<void> {
  rejoins = 0;
  await i18n.changeLanguage('de');
  for (const id of ['root', 'boot-splash']) {
    const el = document.getElementById(id);
    if (el) el.style.display = 'none';
  }
  root?.unmount();
  document.getElementById(HOST_ID)?.remove();
  const host = document.createElement('div');
  host.id = HOST_ID;
  document.body.appendChild(host);
  root = createRoot(host);
  const others = ['AC-B', 'AC-C', 'AC-D', 'AC-E', 'AC-F', 'AC-G', 'AC-H', 'AC-I']
    .map((deviceId) => ({ deviceId, stream: null, screenStream: null }));
  root.render(React.createElement(SpaceCallOverlay, {
    callState: 'active',
    mediaType: 'audio',
    spaceName: 'Haus Test',
    participants: others,
    localStream: null,
    localScreenStream: null,
    moderatorIds: [],
    myDeviceId: 'AC-A',
    isScreenSharing: false,
    sfuStranded,
    onRejoin: () => { rejoins++; },
    getDisplayName: (id: string) => id,
    onLeave: () => {},
    onToggleMic: () => true,
    onToggleCamera: () => true,
    onSwitchCamera: () => {},
    onToggleScreenShare: () => {},
    onMuteRemote: () => {},
    onKick: () => {},
  }));
  await new Promise((resolve) => setTimeout(resolve, 150));
}
