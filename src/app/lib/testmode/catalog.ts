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

export const SCENARIO_CATALOG: readonly Scenario[] = [serverVersion, contacts, chatText, picture];
