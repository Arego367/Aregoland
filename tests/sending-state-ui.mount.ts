/**
 * Test-Helfer zu `sending-state-ui.spec.ts` (1834, Card 0.89, Baustein 0.1.68).
 * Liegt unter tests/, wird vom Vite-Dev-Server ausgeliefert — Vorbild
 * `select-menu.mount.ts`.
 *
 * Gemountet werden die ECHTEN Bausteine mit den ECHTEN Lesern: das Zeichen
 * hinter der Uhrzeit (`SendingSign`), das Halte-Menü mit `openOnTap`, die
 * Termin- und die Antwort-Zeile (`SendingLine`). Der Speicher wird vorher so
 * belegt, wie ihn Vormerken und Quittung hinterlassen — über die echten
 * Schreib-Griffe, nicht als nachgebautes JSON, wo es die Griffe gibt.
 */
import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { RotateCw, AlertCircle, Reply } from 'lucide-react';
import i18n from '@/i18n/i18n';
import { AppContextMenu, type AppMenuAction } from '@/app/components/AppMenu';
import SendingSign from '@/app/components/SendingSign';
import { AnswerSendingLine, InvitationSendingLine } from '@/app/components/SendingLine';
import { useSendingRead } from '@/app/hooks/use-sending-state';
import { readChatSendingStates, type ChatSendingStates } from '@/app/lib/sending-read';
import { savePendingMessage, savePendingFile, endPendingMessageTrying, endPendingFileTrying } from '@/app/lib/chats';
import { noteSendingReached } from '@/app/lib/sending-ledger';
import { addCalendarPending, endCalendarPendingTrying } from '@/app/lib/calendar-invitations';
import type { CalendarEvent } from '@/app/types';

export const HOST_ID = 'sending-state-ui-host';
const ICH = 'a1a1a1a1a1a1a1a1a1a1a1a1';
const ANNA = 'b1b1b1b1b1b1b1b1b1b1b1b1';
const BEN = 'c1c1c1c1c1c1c1c1c1c1c1c1';
const ORGA = 'd1d1d1d1d1d1d1d1d1d1d1d1';
const raum = (a: string, b: string) => [a, b].sort().join(':');

const fired: string[] = [];

const EMPTY: ChatSendingStates = { states: new Map(), bytesGone: new Set(), nextChangeAt: null };
const IDS = ['m-uhr', 'm-haken', 'm-x', 'm-kippt', 'f-weg', 'm-unbekannt'];

function Bubbles() {
  const [ids] = useState(IDS);
  const read = useSendingRead<ChatSendingStates>('bubbles', (now) => readChatSendingStates(ids, now), EMPTY);
  return React.createElement('div', { style: { display: 'flex', flexDirection: 'column', gap: 12, padding: 16, width: 360 } },
    ids.map((id) => {
      const state = read.states.get(id) ?? null;
      const actions: AppMenuAction[] = [
        ...(state !== 'not-delivered' ? [] : read.bytesGone.has(id)
          ? [{ id: 'gone', label: i18n.t('chat.delivery.fileGone'), disabledLabel: i18n.t('chat.delivery.fileGone'), disabled: true, icon: AlertCircle }]
          : [{ id: 'resend', label: i18n.t('chat.actions.resend'), icon: RotateCw, onClick: () => fired.push(`resend:${id}`) }]),
        { id: 'reply', label: i18n.t('chat.actions.reply'), icon: Reply, onClick: () => fired.push(`reply:${id}`) },
      ];
      return React.createElement(AppContextMenu, { key: id, actions, openOnTap: state === 'not-delivered' },
        React.createElement('div', { 'data-bubble': id, className: 'bg-accent text-accent-fg rounded-2xl px-4 py-2' },
          id === 'm-x' ? React.createElement('img', { alt: 'Bild', width: 40, height: 40, src: 'data:image/gif;base64,R0lGODlhAQABAAAAACw=', onClick: () => fired.push('image') }) : null,
          React.createElement('p', null, id),
          React.createElement('div', { className: 'flex items-center justify-end gap-1 mt-1 opacity-80' },
            React.createElement('span', { className: 'text-[10px]' }, '12:00'),
            React.createElement(SendingSign, { state }),
          ),
        ),
      );
    }),
  );
}

export async function mountSendingStateUi(): Promise<void> {
  fired.length = 0;
  await i18n.changeLanguage('de');
  for (const id of ['root', 'boot-splash']) {
    const el = document.getElementById(id);
    if (el) el.style.display = 'none';
  }
  localStorage.setItem('aregoland_identity', JSON.stringify({ deviceId: ICH, keyType: 'jwk' }));
  localStorage.removeItem('aregoland_sending_ledger');
  localStorage.removeItem('aregoland_delivery_queue');

  const r = raum(ICH, ANNA);
  // in Zustellung: vorgemerkt, Auftrag läuft.
  savePendingMessage(r, 'm-uhr', 'Uhr');
  // zugestellt: vorgemerkt, die Quittung räumt den Auftrag und trägt „erreicht" ein.
  savePendingMessage(r, 'm-haken', 'Haken');
  noteSendingReached('chat:m-haken', ANNA, 'm-haken');
  // nicht zugestellt: vorgemerkt, Frist abgelaufen.
  savePendingMessage(r, 'm-x', 'X');
  endPendingMessageTrying(r, 'm-x', Date.now() - 1);
  // kippt von selbst: die Frist endet in 1,5 s — ohne dass jemand schreibt.
  savePendingMessage(r, 'm-kippt', 'Kippt');
  endPendingMessageTrying(r, 'm-kippt', Date.now() + 1500);
  // Datei, deren Bytes auf diesem Gerät weg sind.
  await savePendingFile(r, { msgId: 'f-weg', fileName: 'a.jpg', fileMime: 'image/jpeg' });
  await endPendingFileTrying(r, 'f-weg', Date.now() - 1);

  // Termin an Anna und Ben: Anna hat quittiert, Bens Einladung endete.
  const ev: CalendarEvent = {
    id: 'ev-1', title: 'Elternabend', date: '2026-09-20', startTime: '19:30', duration: 60,
    reminder: 'none', color: 'blue',
    invitees: [
      { deviceId: ANNA, displayName: 'Anna', status: 'pending' },
      { deviceId: BEN, displayName: 'Ben', status: 'pending' },
    ],
  } as unknown as CalendarEvent;
  addCalendarPending(raum(ICH, ANNA), { kind: 'invite', eventId: 'ev-1', invite: { _t: 'calendar_invite', eventId: 'ev-1' } as never, ackId: 'ack-anna' });
  addCalendarPending(raum(ICH, BEN), { kind: 'invite', eventId: 'ev-1', invite: { _t: 'calendar_invite', eventId: 'ev-1' } as never, ackId: 'ack-ben' });
  noteSendingReached('invite:ev-1', ANNA, 'ack-anna');
  endCalendarPendingTrying(raum(ICH, BEN), 'invite', 'ev-1', Date.now() - 1);
  // Antwort auf eine Einladung: unterwegs.
  addCalendarPending(raum(ICH, ORGA), { kind: 'rsvp', eventId: 'ev-2', rsvp: { _t: 'calendar_rsvp', eventId: 'ev-2' } as never, ackId: 'ack-rsvp' });

  window.addEventListener('aregoland-send-calendar-invite', (e) => {
    fired.push(`invite:${((e as CustomEvent).detail?.inviteeDeviceIds ?? []).join(',')}`);
  });

  document.getElementById(HOST_ID)?.remove();
  const host = document.createElement('div');
  host.id = HOST_ID;
  document.body.appendChild(host);
  createRoot(host).render(
    React.createElement('div', null,
      React.createElement(Bubbles),
      React.createElement('div', { 'data-invitation': '' }, React.createElement(InvitationSendingLine, { event: ev, myDeviceId: ICH })),
      React.createElement('div', { 'data-answer': 'ev-2' }, React.createElement(AnswerSendingLine, { eventId: 'ev-2', organizerDeviceId: ORGA })),
      React.createElement('div', { 'data-answer': 'ev-none' }, React.createElement(AnswerSendingLine, { eventId: 'ev-none', organizerDeviceId: ORGA })),
    ),
  );
  await new Promise((resolve) => setTimeout(resolve, 300));
}

export function readFired(): string[] {
  return [...fired];
}
