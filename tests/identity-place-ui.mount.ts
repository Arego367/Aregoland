/**
 * Test helper for `identity-place-ui.spec.ts` (3301 U4): mounts the REAL Post
 * list (MenschenScreen) and the REAL incoming-call banner over a laid store —
 * a profile „Lena B." in Haus „Sonnenweg", a conversation of it with Jonas and
 * one of the main profile with Mama.
 */
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import i18n from '@/i18n/i18n';
import MenschenScreen from '@/app/components/MenschenScreen';
import IncomingCallBanner from '@/app/components/IncomingCallBanner';
import { NAV, IDENTITY, NOOP } from './ui-standard-audit.base';

export const HOST_ID = 'identity-place-host';
let root: Root | null = null;

export async function mountPlaces(opts: { hidden?: boolean; locked?: boolean } = {}): Promise<void> {
  localStorage.clear();
  await i18n.changeLanguage('de');
  const T0 = '2026-10-01T00:00:00.000Z';
  localStorage.setItem('aregoland_identity', JSON.stringify(IDENTITY));
  localStorage.setItem('aregoland_identities', JSON.stringify([
    { id: 'pia', deviceIds: ['AC-PIA'], alId: 'AL-3HX9TP', nickname: 'Lena B.', avatar: null, createdAt: T0, hidden: !!opts.hidden, updatedAt: T0 },
  ]));
  localStorage.setItem('aregoland_identity_bindings', JSON.stringify([{ identityId: 'pia', kind: 'haus', ref: 'space-sonnenweg' }]));
  localStorage.setItem('aregoland_spaces', JSON.stringify([{ id: 'space-sonnenweg', name: 'Sonnenweg', founderId: 'AC-F', members: [], createdAt: T0 }]));
  const now = Date.now();
  localStorage.setItem('aregoland_chats', JSON.stringify([
    { id: 'AC-JONAS@pia', name: 'Jonas Weber', avatarUrl: '', isGroup: false, lastMessage: 'Bringst du die Leiter mit?', time: '10:42', sortKey: now, unreadCount: 1, roomId: 'r1', identityId: 'pia', peerId: 'AC-JONAS' },
    { id: 'AC-MAMA', name: 'Mama', avatarUrl: '', isGroup: false, lastMessage: 'Ruf mal an', time: '09:15', sortKey: now - 1000, unreadCount: 0, roomId: 'r2' },
  ]));
  let host = document.getElementById(HOST_ID);
  if (!host) {
    host = document.createElement('div');
    host.id = HOST_ID;
    document.body.innerHTML = '';
    document.body.appendChild(host);
  }
  root?.unmount();
  root = createRoot(host);
  root.render(React.createElement(React.Fragment, null,
    React.createElement(MenschenScreen, { ...NAV, identity: IDENTITY } as never),
    React.createElement(IncomingCallBanner, {
      incomingCall: { roomId: 'call-1', chatId: 'AC-SVENJA@pia', identityId: 'pia', chatName: 'Svenja K.', chatAvatar: '', callType: 'audio', soundEnabled: false, vibrationEnabled: false },
      onAccept: NOOP, onReject: NOOP, onRejectWithMessage: NOOP, locked: !!opts.locked,
    }),
  ));
}

/**
 * 3301di: the REAL chat head with the props App really passes — `chatId` the
 * plain PEER (`chatPeerId`), `roomId` the pair room of the identity this side
 * of the conversation is (the profile's own device id for a profile chat).
 */
export async function mountChatHead(opts: { profileRoom?: boolean; hidden?: boolean } = {}): Promise<void> {
  await mountPlaces({ hidden: opts.hidden });
  const { writeIdentityKeys } = await import('@/app/lib/identities/keys');
  writeIdentityKeys({ identityId: 'pia', deviceId: 'AC-PIA', publicKeyJwk: { kty: 'EC' }, privateKeyJwk: { kty: 'EC', d: 'x' }, eudiHash: 'h', profileRoot: 'AC-PIA', accountSecret: null } as never);
  const ChatScreen = (await import('@/app/components/ChatScreen')).default;
  const noop = () => {};
  const asyncNoop = async () => false as const;
  const peer = opts.profileRoom ? 'AC-JONAS' : 'AC-MAMA';
  const mine = opts.profileRoom ? 'AC-PIA' : IDENTITY.deviceId;
  const props = {
    chatId: peer, chatName: opts.profileRoom ? 'Jonas Weber' : 'Mama', chatAvatar: '', isGroup: false,
    roomId: [mine, peer].sort().join(':'), onBack: noop,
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
  root?.unmount();
  root = createRoot(document.getElementById(HOST_ID)!);
  root.render(React.createElement(ChatScreen as never, props as never));
}
