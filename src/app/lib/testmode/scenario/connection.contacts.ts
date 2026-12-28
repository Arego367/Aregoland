import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { getTestBridge } from '@/app/lib/testmode/app-bridge';
import { sendContactRequest } from '@/app/lib/contact-pairing';
import { isAccountUnverified } from '@/app/lib/child-lock';
import { loadContacts } from '@/app/auth/contacts';
import { getContactOutboxForTarget } from '@/app/lib/contact-outbox';
import { loadContactRequests } from '@/app/lib/contact-requests';
import { isScriptRole } from '@/app/lib/testmode/script-roles';
import { CHAT_EVENTS, isContact, partners, waitFor } from '@/app/lib/testmode/peer';

/**
 * 3479: a partner is asked at most once in this time — the request's own
 * resend carries it on, and every round asking anew filled the target's
 * hourly pot on the server until the request itself came back refused.
 */
export const CONTACT_ASK_GAP_MS = 10 * 60_000;

const askedAt = new Map<string, number>();

/**
 * 3461g: the test devices know each other — every partner role's account is a
 * contact. Sends a request where one is missing; the partner's device accepts
 * it by itself (partner-half.ts).
 */
export default scenarioOf({
  id: 'connection.contacts',
  texts: {
    title: 'Partner-Geräte als Kontakte',
    steps: {
      partners: 'Partner-Geräte holen',
      request: 'Kontakt anfragen',
      mutual: 'Partner nimmt an',
    },
  },
  timeoutMs: 120_000,
  async run(ctx) {
    const list = await ctx.step('partners', () => partners());
    const missing = list.filter((p) => !isContact(p.deviceId));
    await ctx.step('request', async () => {
      // 3461ec: a level-0 account asks nobody (441i) — say so instead of a bare „failed".
      if (missing.length && isAccountUnverified()) {
        throw new Error('das Testkonto steht auf Stufe 0 und darf niemanden um Kontakt bitten (Einstellungen → FSK-Stufe → Deine Stufe)');
      }
      const { identity } = getTestBridge();
      const now = Date.now();
      for (const p of missing) {
        if (now - (askedAt.get(p.deviceId) ?? 0) < CONTACT_ASK_GAP_MS) continue;
        const r = await sendContactRequest(identity, p.deviceId);
        if (!r.ok) throw new Error(`Anfrage an ${p.role}: ${r.reason ?? 'failed'}`);
        askedAt.set(p.deviceId, now);
      }
    });
    // 5346e: a script role is asked, but not waited for — its browser is off
    // between device checks (`connection.pair-rooms`, `partnerContact` leave it
    // out too); the request waits in the outbox until its script runs, and the
    // script's own `setup` waits for the contact. elternteil sat red 13 days on
    // skript-kind's silence here.
    const awaited = list.filter((p) => !isScriptRole(p.role));
    await ctx.step('mutual', async () => {
      try {
        await waitFor(
          () => awaited.every((p) => isContact(p.deviceId)),
          ['aregoland-contacts-changed', ...CHAT_EVENTS],
          90_000,
          ctx.signal,
          'kein Kontakt',
        );
      } catch (err) {
        if (ctx.signal.aborted) throw err;
        // 3461eu: which half of each pair is missing, read when the wait ends.
        const open = awaited.filter((p) => !loadContacts().some((c) => c.deviceId === p.deviceId));
        throw new Error(`kein Kontakt mit ${open.map((p) => `${p.role} (${pairHalf(p.deviceId)})`).join(', ')} (90 s gewartet)`);
      }
    });
  },
});

/**
 * 3461eu: where a pair stands that did not become a contact — the request
 * still lies in this device's outbox (no key learned, or not delivered), the
 * partner's own request lies here unanswered, or it went out and nothing came back.
 */
export function pairHalf(deviceId: string): string {
  if (getContactOutboxForTarget(deviceId).some((i) => i.kind === 'contact-request')) {
    return 'Anfrage liegt noch im eigenen Ausgang: kein Schlüssel gelernt oder nicht zugestellt';
  }
  if (loadContactRequests().some((r) => r.deviceId === deviceId)) {
    return 'seine Anfrage liegt hier unbeantwortet';
  }
  return 'Anfrage zugestellt, keine Antwort';
}
