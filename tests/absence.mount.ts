/**
 * Test helper for `absence.spec.ts` (cover sheet 1827). Lives under tests/ (not
 * src/) but is served and transformed by the Vite dev server, so the bare
 * import names (react, @/…) resolve as in the app. Only the dev server loads it.
 */
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import ProfileScreen from '@/app/components/ProfileScreen';
import ChatScreen from '@/app/components/ChatScreen';
import i18n from '@/i18n/i18n';

export const ME = 'a1a1a1a1a1a1a1a1a1a1a1a1';
export const KARIN = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const ROOM = [ME, KARIN].sort().join(':');

let root: Root | null = null;

function freshHost(id: string): HTMLElement {
  root?.unmount();
  root = null;
  document.getElementById(id)?.remove();
  const host = document.createElement('div');
  host.id = id;
  // The app's own screen (onboarding, boot) is not part of this test and stands
  // high: it goes away, so the host can sit low and a dialog stands over it as
  // in the app.
  const appRoot = document.getElementById('root');
  if (appRoot) appRoot.style.display = 'none';
  host.style.cssText = 'position:fixed;inset:0;z-index:1;overflow:auto;background:var(--background);';
  document.body.appendChild(host);
  return host;
}

function seedPeople(): void {
  localStorage.setItem('aregoland_identity', JSON.stringify({ deviceId: ME, displayName: 'Aras Test' }));
  localStorage.setItem('aregoland_contacts', JSON.stringify([{ deviceId: KARIN, displayName: 'Karin Wilkat' }]));
  localStorage.setItem('aregoland_contact_categories', JSON.stringify({ [KARIN]: ['family'] }));
}

/** Mein Profil with the given profile stored. */
export async function mountProfile(profile: Record<string, unknown>): Promise<void> {
  await i18n.changeLanguage('de');
  seedPeople();
  localStorage.setItem('aregoland_profile', JSON.stringify(profile));
  const host = freshHost('absence-host');
  const noop = () => {};
  root = createRoot(host);
  root.render(React.createElement(ProfileScreen, { onBack: noop, onOpenQRCode: noop, onOpenSettings: noop, onOpenHelp: noop }));
  await new Promise((r) => setTimeout(r, 300));
}

/** The stored profile's absences, as the save left them. */
export function storedAbsences(): unknown {
  try { return JSON.parse(localStorage.getItem('aregoland_profile') ?? '{}').absences ?? null; } catch { return null; }
}

/**
 * Karin's chat on my side, with her shared absence and the given history.
 * `sent` collects what the screen handed to the send path.
 */
export async function mountChat(absences: unknown[], history: unknown[]): Promise<void> {
  await i18n.changeLanguage('de');
  seedPeople();
  localStorage.setItem('aregoland_shared_contact_profiles', JSON.stringify({
    [KARIN]: { displayName: 'Karin Wilkat', absences, updatedAt: '2026-10-01T10:00:00.000Z' },
  }));
  localStorage.setItem(`aregoland_msg_${ROOM}`, JSON.stringify(history));
  localStorage.removeItem('aregoland_absence_line_hidden');
  (window as unknown as { __sent: unknown[] }).__sent = [];
  const host = freshHost('absence-host');
  const noop = () => {};
  const asyncNoop = async () => false as const;
  const props = {
    chatId: KARIN, chatName: 'Karin Wilkat', chatAvatar: '', isGroup: false,
    roomId: ROOM, onBack: noop,
    p2pStatus: 'connected', p2pError: null,
    sendP2PMessage: async (text: string, msgId: string, _at?: number, _re?: unknown, callback?: boolean) => {
      (window as unknown as { __sent: unknown[] }).__sent.push({ text, msgId, callback: !!callback });
      return 'pending' as const;
    },
    sendP2PFile: asyncNoop, sendP2PEdit: asyncNoop,
    sendP2PDelete: async (msgId: string) => { (window as unknown as { __sent: unknown[] }).__sent.push({ deleted: msgId }); return true; },
    sendP2PChatClear: asyncNoop,
    registerMessageHandler: noop, unregisterMessageHandler: noop,
    registerStatusHandler: noop, unregisterStatusHandler: noop,
    registerEditHandler: noop, unregisterEditHandler: noop,
    registerDeleteHandler: noop, unregisterDeleteHandler: noop,
    registerClearHandler: noop, unregisterClearHandler: noop,
    sendCallSignal: asyncNoop, connectCallRoom: noop,
    registerCallSignalHandler: noop, unregisterCallSignalHandler: noop,
    setActiveCallRooms: noop, getCallChannelSecurity: () => null,
  };
  root = createRoot(host);
  root.render(React.createElement(ChatScreen as never, props as never));
  await new Promise((r) => setTimeout(r, 400));
}

export function sent(): unknown[] {
  return (window as unknown as { __sent: unknown[] }).__sent;
}
