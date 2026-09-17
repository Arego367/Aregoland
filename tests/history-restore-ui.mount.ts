/**
 * Test-Helfer zu `history-restore-ui.spec.ts` (Aufgabe 901). Wie
 * `chat-theme-roles.mount.ts`: liegt unter tests/, wird nur vom Vite-Dev-Server
 * ausgeliefert und transformiert — so lösen sich `react`/`@/…` wie im echten
 * App-Code auf.
 *
 * Baut die Lage nach, um die es geht: Anna hat ihr Gerät zurückgesetzt und
 * fragt in UNSEREM Chat nach unserem gemeinsamen Verlauf. Der ChatScreen wird
 * ECHT gemountet — die Frage muss IN DIESEM CHAT stehen, mit Ja und Nein.
 */
import React from 'react';
import { createRoot } from 'react-dom/client';
import ChatScreen from '@/app/components/ChatScreen';
import { applyTheme, loadTheme } from '@/app/lib/theme';
import {
  noteIncomingRestoreRequest,
  getIncomingRestoreRequest,
  loadRestoreGrant,
} from '@/app/lib/history-restore';
import i18n from '@/i18n/i18n';

const ME = 'aa'.repeat(16);
const ANNA = 'bb'.repeat(16);
export const TEST_ROOM = [ME, ANNA].sort().join(':');

/** Baut Kontakt + gemeinsamen Verlauf + die eingetroffene Frage auf. */
function seed(): void {
  // Reste eines vorigen Durchgangs weg — vor allem die Nein-Notiz: nach einem
  // „Nein" hält die Ruhezeit denselben Chat 24 h still (genau so gewollt), der
  // zweite Durchgang käme sonst gar nicht mehr zur Frage.
  for (const key of Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i) as string) /* not Object.keys: behind the device vault (0.88) that lists sealed names */) {
    if (key.startsWith('aregoland_history_restore')) localStorage.removeItem(key);
  }
  // BEWUSST keine Identität hinterlegen: Die Frage im Chat hängt an der
  // Room-Id, am Kontakt und am vorhandenen Verlauf — nicht an Schlüsseln. Eine
  // hier eingesetzte Schein-Identität ohne privaten Schlüssel würde die
  // rundherum laufende echte App beim nächsten Signieren werfen lassen; das
  // wäre Lärm aus der Test-Kulisse, nicht aus der Sache.
  localStorage.setItem(
    'aregoland_contacts',
    JSON.stringify([{ deviceId: ANNA, displayName: 'Anna', addedAt: '2026-01-01T00:00:00.000Z' }]),
  );
  localStorage.setItem(
    'aregoland_msg_' + TEST_ROOM,
    JSON.stringify([
      { id: 'm1', text: 'Hallo!', sender: 'me', timestamp: '10:01', status: 'sent', type: 'text' },
      { id: 'm2', text: 'Hi', sender: 'them', timestamp: '10:02', status: 'sent', type: 'text' },
    ]),
  );
  noteIncomingRestoreRequest({
    requestId: 'r-ui-1',
    canonicalRoomId: TEST_ROOM,
    transportRoomId: TEST_ROOM,
    fromDeviceId: ANNA,
    fromName: 'Anna',
  });
}

/** Mountet den Chat mit offener Rückhol-Frage. */
export async function mountRestoreChat(): Promise<{ mounted: boolean; hasRequest: boolean }> {
  // Card 0.31: Ohne gemerkte Wahl startet die App in der Sprachwahl — ganz ohne
  // Sprachdatei. Dieser Prüfstand misst deutsche Texte, also fordert er Deutsch
  // ausdrücklich an; sonst stünden hier die Notbehelfe aus den Schlüsselnamen.
  await i18n.changeLanguage('de');
  applyTheme(loadTheme());
  seed();

  document.getElementById('chat-host')?.remove();
  const host = document.createElement('div');
  host.id = 'chat-host';
  host.style.cssText = 'position:fixed;inset:0;z-index:9999;';
  document.body.appendChild(host);

  const noop = () => {};
  const asyncNoop = async () => false as const;
  const props = {
    chatId: ANNA, chatName: 'Anna', chatAvatar: '', isGroup: false,
    roomId: TEST_ROOM, onBack: noop,
    p2pStatus: 'connected', p2pError: null,
    sendP2PMessage: asyncNoop, sendP2PFile: asyncNoop, sendP2PEdit: asyncNoop,
    sendP2PDelete: asyncNoop, sendP2PChatClear: asyncNoop,
    registerMessageHandler: noop, unregisterMessageHandler: noop,
    registerStatusHandler: noop, unregisterStatusHandler: noop,
    registerEditHandler: noop, unregisterEditHandler: noop,
    registerDeleteHandler: noop, unregisterDeleteHandler: noop,
    registerClearHandler: noop, unregisterClearHandler: noop,
    sendCallSignal: asyncNoop, connectCallRoom: asyncNoop,
    registerCallSignalHandler: noop, unregisterCallSignalHandler: noop,
    setActiveCallRooms: noop, getCallChannelSecurity: () => null,
    showToast: noop,
  };

  createRoot(host).render(React.createElement(ChatScreen as never, props as never));
  await new Promise((r) => setTimeout(r, 300));
  return { mounted: !!document.getElementById('chat-host'), hasRequest: !!getIncomingRestoreRequest(TEST_ROOM) };
}

/** Was nach dem Antippen im Speicher steht — Zustimmung erteilt oder nicht. */
export function readRestoreState(): { open: boolean; granted: boolean } {
  return {
    open: !!getIncomingRestoreRequest(TEST_ROOM),
    granted: !!loadRestoreGrant(TEST_ROOM),
  };
}
