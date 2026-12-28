import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { serverHttpBase } from '@/app/lib/server-base';
import { sealMessage, solveWork } from '@/app/lib/support-outside';
import { fetchOutsideChallenge, sendOutsideMessage } from '@/app/lib/support-outside-net';
import { askUntilAnswered } from '@/app/lib/account-truth';
import { httpProbe } from '@/app/lib/testmode/virtual-accounts';
import { ROOT_SITE_ASK_MS, VIRTUAL_SERVER } from '@/app/lib/testmode/scenario-shared';

/**
 * 3480 (card 2.3.10): „Schreib uns“ without the app — the whole way of the
 * public form from this device: the task and key, sealed in this WebView,
 * the work solved, sent. Sent WITH the trap field filled: the server checks
 * the task, the proof and the envelope exactly as for a person and then drops
 * it (support-outside.js) — so a round, on dev or live, never lays a message
 * in front of Aras. Holding and fetching are the smoke's
 * (signaling-server/support-outside.smoke.mjs).
 */
export default scenarioOf({
  id: 'connection.support-outside',
  texts: {
    title: '„Schreib uns“ ohne App',
    steps: {
      challenge: 'Aufgabe und Schlüssel holen',
      seal: 'Nachricht versiegeln',
      work: 'Aufgabe lösen',
      send: 'Senden',
    },
  },
  timeoutMs: 90_000,
  async run(ctx) {
    const base = serverHttpBase();
    // 3933: the iPhone's HTTP standing still (26.10, as 3916) held the one
    // ask for its 20 s and turned red with a bare „no answer". The task is a
    // read — asked again after a pause like the live-root reads, and a stall
    // that stays is named with the health probe.
    const c = await ctx.step('challenge', async () => {
      const r = await askUntilAnswered(async () => {
        const one = await fetchOutsideChallenge(base, ROOT_SITE_ASK_MS);
        return one === 0 ? null : one;
      }, [1500, 4000]);
      if (r === null) throw new Error(`no answer (3× in ${ROOT_SITE_ASK_MS / 1000} s); ${await httpProbe(VIRTUAL_SERVER, 3_000)}`);
      if (typeof r === 'number') throw new Error(`HTTP ${r}`);
      return r;
    });
    const sealed = await ctx.step('seal', () => sealMessage(c.key, { text: `Testlauf ${new Date().toISOString()}`, reply: '' }));
    const nonce = await ctx.step('work', () => solveWork(c.challenge, sealed, c.bits, { signal: ctx.signal }));
    await ctx.step('send', async () => {
      const r = await sendOutsideMessage(base, { challenge: c.challenge, nonce, sealed, website: 'testlauf' });
      if (r.status !== 202) throw new Error(`HTTP ${r.status}${r.error ? ` ${r.error}` : ''}${r.cause ? ` (${r.cause})` : ''}`);
    });
  },
});
