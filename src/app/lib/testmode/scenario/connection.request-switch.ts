import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { apiUrl } from '@/app/lib/server-base';
import { getTestBridge } from '@/app/lib/testmode/app-bridge';
import { signData } from '@/app/auth/crypto';
import { getSigningKey } from '@/app/auth/identity';
import { proofHeaders } from '@/app/lib/proof-headers';
import { isSelfDeterminedLevel } from '@/app/lib/child-lock';
import { serverFsk, fetchUntilAnswered } from '@/app/lib/testmode/scenario-shared';

/**
 * 2952mz (card 4.30): the switches for contact requests live on the server.
 * They read back; below 12 the server refuses to switch one on
 * (`fsk_zu_niedrig`), from 12 it takes what it already holds — nothing is ever
 * changed: a value nobody chose is sent as „never chosen" (6660w; the route of
 * the one old switch would set both).
 */
export default scenarioOf({
  id: 'connection.request-switch',
  texts: {
    title: 'Schalter für Kontakt-Anfragen am Server',
    steps: {
      read: 'Stellung vom Server lesen',
      gate: 'Server prüft die Stufe',
    },
  },
  // 3942: the read asked up to three times, then the level (three whoami
  // asks, up to 26.5 s, and the stall probe). 4060: the read and the switch
  // POST each bounded to three asks of ROOT_SITE_ASK_MS and the probe.
  timeoutMs: 90_000,
  async run(ctx) {
    const { identity } = getTestBridge();
    const held = await ctx.step('read', async () => {
      // 3941: a short network gap (iOS „Load failed", the evening the iPhone's
      // whole HTTP line stood still) is no finding about the switch — the read
      // is asked again after a pause, signed afresh (3632, 3873). 4060: a read
      // that hung without an answer held the step for the whole run (iPhone,
      // 29.10) — it is given up and asked again like the other reads.
      const res = await fetchUntilAnswered(apiUrl(`/contact-request-policy/${encodeURIComponent(identity.deviceId)}`), '/contact-request-policy', async () => {
        const timestamp = Date.now();
        const signature = await signData(getSigningKey(identity), `contact-request-policy|${identity.deviceId}|${timestamp}`);
        return { headers: proofHeaders({ signature, timestamp, publicKeyJwk: identity.publicKeyJwk }), cache: 'no-store' };
      }, ctx.signal);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as { accept?: unknown; chosen?: unknown; link?: unknown; link_chosen?: unknown };
      for (const k of ['accept', 'chosen', 'link', 'link_chosen'] as const) {
        if (typeof data[k] !== 'boolean') throw new Error(`keine Schalterstellung in der Antwort (${k}: ${JSON.stringify(data[k] ?? null)})`);
      }
      const word = (chosen: unknown, on: unknown) => (chosen ? (on ? '1' : '0') : '-');
      return { house: word(data.chosen, data.accept), link: word(data.link_chosen, data.link) };
    });
    await ctx.step('gate', async () => {
      const young = !isSelfDeterminedLevel(await serverFsk(identity));
      // below 12 the switch is off, and „on" is what the server must refuse
      const { house, link } = young ? { house: '1', link: '-' } : held;
      // 4060: the same position again changes nothing, so a hung POST is asked again, signed afresh
      const res = await fetchUntilAnswered(apiUrl('/contact-request-policy/state'), 'POST /contact-request-policy/state', async () => {
        const timestamp = Date.now();
        const signature = await signData(getSigningKey(identity), `contact-request-state|${identity.deviceId}|${house}|${link}|-|${timestamp}`);
        return {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ deviceId: identity.deviceId, house, link, houses: '-', signature, timestamp, publicKeyJwk: identity.publicKeyJwk ?? null }),
        };
      }, ctx.signal);
      const error = ((await res.json().catch(() => ({}))) as { error?: unknown }).error;
      if (young) {
        if (res.ok) throw new Error('unter 12 nahm der Server „Anfragen aus Häusern: an" an');
        if (error !== 'fsk_zu_niedrig') throw new Error(`unter 12 abgelehnt, aber mit ${String(error ?? res.status)} statt fsk_zu_niedrig`);
      } else if (!res.ok) {
        throw new Error(`die eigene Stellung wurde nicht angenommen (${String(error ?? res.status)})`);
      }
    });
  },
});
