/**
 * The scenarios themselves (3461e). One list for every device; what a device
 * runs of it decides `runnableScenarios` (scenarios.ts). A new function adds
 * its scenario here (plan 3461a point 6).
 */

import type { Scenario } from '@/app/lib/testmode/scenarios';
import { apiUrl } from '@/app/lib/server-base';
import { getTestBridge } from '@/app/lib/testmode/app-bridge';
import { sendContactRequest } from '@/app/lib/contact-pairing';
import { loadContacts } from '@/app/auth/contacts';
import { loadCalendarEvents, saveCalendarEvents } from '@/app/lib/calendar-events-store';
import type { CalendarEvent } from '@/app/types';
import type { ShareableName } from '@/app/lib/shareable-name';
import { CHAT_EVENTS, hasReceipt, isContact, newNonce, partnerContact, partners, sendTestPicture, sendText, testFileName, testText, waitFor } from '@/app/lib/testmode/peer';

const serverVersion: Scenario = {
  id: 'connection.server-version',
  category: 'connection',
  needs: [],
  steps: ['request', 'answer'],
  timeoutMs: 20_000,
  async run(ctx) {
    const res = await ctx.step('request', () =>
      fetch(apiUrl('/version'), { cache: 'no-store', signal: ctx.signal }),
    );
    await ctx.step('answer', async () => {
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = (await res.json()) as { buildCommit?: unknown };
      if (typeof body.buildCommit !== 'string' || !body.buildCommit) throw new Error('no buildCommit in the answer');
    });
  },
};

/**
 * 3461g: the test devices know each other — every partner role's account is a
 * contact. Sends a request where one is missing; the partner's device accepts
 * it by itself (partner-half.ts).
 */
const contacts: Scenario = {
  id: 'connection.contacts',
  category: 'connection',
  needs: [],
  steps: ['partners', 'request', 'mutual'],
  timeoutMs: 120_000,
  async run(ctx) {
    const list = await ctx.step('partners', () => partners());
    const missing = list.filter((p) => !isContact(p.deviceId));
    await ctx.step('request', async () => {
      const { identity } = getTestBridge();
      for (const p of missing) {
        const r = await sendContactRequest(identity, p.deviceId);
        if (!r.ok) throw new Error(`Anfrage an ${p.role}: ${r.reason ?? 'failed'}`);
      }
    });
    await ctx.step('mutual', () =>
      waitFor(
        () => list.every((p) => isContact(p.deviceId)),
        ['aregoland-contacts-changed', ...CHAT_EVENTS],
        90_000,
        ctx.signal,
        `kein Kontakt mit ${list.filter((p) => !loadContacts().some((c) => c.deviceId === p.deviceId)).map((p) => p.role).join(', ')}`,
      ));
  },
};

/** 3461g: a text to a partner device, which answers it — sent and arrived. */
const chatText: Scenario = {
  id: 'chat.text',
  category: 'chat',
  needs: [],
  steps: ['partner', 'send', 'receipt'],
  timeoutMs: 120_000,
  async run(ctx) {
    const p = await ctx.step('partner', () => partnerContact());
    const nonce = newNonce();
    await ctx.step('send', () => sendText(p.deviceId, testText('chat.text', nonce)));
    await ctx.step('receipt', () =>
      waitFor(() => hasReceipt(p.deviceId, nonce), CHAT_EVENTS, 90_000, ctx.signal, `${p.role} hat nicht geantwortet`));
  },
};

/** 3461bl: a picture to a partner device, which answers it — sent, carried, arrived. */
const picture: Scenario = {
  id: 'media.picture',
  category: 'media',
  needs: [],
  steps: ['partner', 'send', 'receipt'],
  timeoutMs: 150_000,
  async run(ctx) {
    const p = await ctx.step('partner', () => partnerContact());
    const nonce = newNonce();
    await ctx.step('send', () => sendTestPicture(p.deviceId, testFileName('media.picture', nonce)));
    await ctx.step('receipt', () =>
      waitFor(() => hasReceipt(p.deviceId, nonce), CHAT_EVENTS, 120_000, ctx.signal, `${p.role} hat das Bild nicht bestätigt`));
  },
};

/**
 * 3461bm: an appointment with the partner as invitee — the partner's device
 * accepts it, then it is called off and the partner confirms the cancel came.
 * The own test appointment is gone again at the end.
 */
const calendarInvite: Scenario = {
  id: 'calendar.invite',
  category: 'calendar',
  needs: [],
  steps: ['partner', 'invite', 'accepted', 'cancel', 'cancelSeen'],
  timeoutMs: 240_000,
  async run(ctx) {
    const p = await ctx.step('partner', () => partnerContact());
    const { identity } = getTestBridge();
    const nonce = newNonce();
    const id = `testlauf-${nonce}`;
    const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
    const ev: CalendarEvent = {
      id,
      title: testText('calendar.invite', nonce),
      date: tomorrow,
      startTime: '12:00',
      duration: '30min',
      reminder: 'none',
      reminders: [],
      color: 'blue',
      organizerDeviceId: identity.deviceId,
      invitees: [{ deviceId: p.deviceId, displayName: p.role as ShareableName, status: 'pending' }],
      updatedAt: new Date().toISOString(),
    } as CalendarEvent;
    const removeOwn = () => saveCalendarEvents(loadCalendarEvents().filter((e) => e.id !== id));
    try {
      await ctx.step('invite', async () => {
        saveCalendarEvents([...loadCalendarEvents(), ev]);
        window.dispatchEvent(new CustomEvent('aregoland-send-calendar-invite', { detail: { event: ev, inviteeDeviceIds: [p.deviceId] } }));
      });
      await ctx.step('accepted', () =>
        waitFor(
          () => loadCalendarEvents().find((e) => e.id === id)?.invitees?.[0]?.status === 'accepted',
          ['aregoland-calendar-events-changed'],
          90_000,
          ctx.signal,
          `${p.role} hat den Termin nicht angenommen`,
        ));
      await ctx.step('cancel', async () => {
        window.dispatchEvent(new CustomEvent('aregoland-send-calendar-invite-cancel', {
          detail: { eventId: id, inviteeDeviceIds: [p.deviceId], origin: 'deleted', senderDeviceId: identity.deviceId, deletedAt: new Date().toISOString() },
        }));
        removeOwn();
      });
      await ctx.step('cancelSeen', () =>
        waitFor(() => hasReceipt(p.deviceId, `${nonce}c`), CHAT_EVENTS, 90_000, ctx.signal, `${p.role} hat die Absage nicht bestätigt`));
    } finally {
      removeOwn();
    }
  },
};

export const SCENARIO_CATALOG: readonly Scenario[] = [serverVersion, contacts, chatText, picture, calendarInvite];
