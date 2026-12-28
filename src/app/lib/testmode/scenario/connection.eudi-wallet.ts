import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { getTestBridge } from '@/app/lib/testmode/app-bridge';
import { askUntilAnswered } from '@/app/lib/account-truth';
import { eudiSandboxReady, readEudiSandboxStatus, startEudiSandbox } from '@/app/lib/eudi-sandbox';

/**
 * 2.4.13c (4945k): the EU wallet round trip against the federal sandbox, as
 * far as a device gets without a wallet — the server says it can run it
 * (`/eudi/sandbox/info` ready: lever and access certificate; in the test world
 * that is dev), a signed start gives a transaction with an `openid4vp://` link
 * for the wallet, and asking after it reads „pending". No wallet answers, so
 * the transaction runs out by itself after 10 minutes; nothing is raised. The
 * proof with a real wallet stays the human point P107.
 */
export default scenarioOf({
  id: 'connection.eudi-wallet',
  texts: {
    title: 'EU-Wallet-Bestätigung startet',
    steps: {
      ready: 'Server kann mit der EU-Wallet bestätigen',
      start: 'Bestätigung starten',
      pending: 'Bestätigung wartet auf die Wallet',
    },
  },
  // 6012: room for the asks once more after a phone's short network gap.
  timeoutMs: 30_000,
  async run(ctx) {
    const { identity } = getTestBridge();
    await ctx.step('ready', async () => {
      if (!(await eudiSandboxReady())) throw new Error('the server cannot run the EU wallet round trip (/eudi/sandbox/info not ready)');
    });
    const tx = await ctx.step('start', async () => {
      // 6012: the iPhone's start fetch failed without reaching the server
      // (3599: a phone's short network gap is no refusal) — asked once more.
      // A lost answer leaves an extra open round trip at most; it runs out by
      // itself and the count limit is read as an answer below.
      const s = (await askUntilAnswered(async () => {
        const answer = await startEudiSandbox(identity);
        return !answer.ok && answer.errorCode === 'offline' ? null : answer;
      }, [1500, 4000])) ?? { ok: false as const, errorCode: 'offline' };
      // At most 3 open round trips per device (10 min, eudi-sandbox.js): a
      // fourth run in that window is refused by count — the door still answers.
      if (!s.ok && s.errorCode === 'too_many_open') return null;
      if (!s.ok) throw new Error(`the round trip did not start (${s.errorCode})`);
      return s.transactionId;
    });
    await ctx.step('pending', async () => {
      if (tx === null) return;
      // 6012: „unknown" is also what a failed fetch reads — asked once more.
      const st = (await askUntilAnswered(async () => {
        const answer = await readEudiSandboxStatus(tx);
        return answer.state === 'unknown' ? null : answer;
      }, [1500, 4000])) ?? { state: 'unknown' as const };
      if (st.state !== 'pending') throw new Error(`the open round trip reads ${st.state}, not pending`);
    });
  },
});
