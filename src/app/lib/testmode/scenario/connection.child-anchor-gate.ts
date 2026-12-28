import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { getTestBridge } from '@/app/lib/testmode/app-bridge';
import { fetchChildAccountAnchor, type ChildAccountAnchorResult } from '@/app/lib/child-account-anchor';
import { askLinkedChildren, askUntilAnswered } from '@/app/lib/account-truth';
import { partners } from '@/app/lib/testmode/peer';

/**
 * 2952mz (card 2.5.20): the child's account anchor — the key to replacing a
 * child's phone — opens only for its guardian. Asked for every partner that is
 * not this account's child, the server refuses; a partner that is this
 * account's child is not asked (a read would stand in the child's history).
 */
export default scenarioOf({
  id: 'connection.child-anchor-gate',
  texts: {
    title: 'Kontoschlüssel eines Kindes nur für Verwalter',
    steps: {
      partners: 'Fremde Konten bestimmen',
      refused: 'Server gibt nichts heraus',
    },
  },
  timeoutMs: 60_000,
  async run(ctx) {
    const { identity } = getTestBridge();
    const strangers = await ctx.step('partners', async () => {
      const list = await partners();
      // 3593: asked again on „nothing reliable", like askOwnAccount (3569);
      // 3936: once for all partners, each ask bounded
      const misses: string[] = [];
      const mine = await askUntilAnswered(() => askLinkedChildren(identity, (cause) => misses.push(cause)), [1500, 4000]);
      if (mine === null) throw new Error(`der Server sagt nicht, welche Kinder dieses Konto hat (${misses.length}× gefragt: ${misses.join('; ')})`);
      return list.map((p) => p.deviceId).filter((id) => !mine.includes(id));
    });
    await ctx.step('refused', async () => {
      for (const id of strangers) {
        // 4122: a no-answer is asked again, like the partners step — a deploy
        // restarting the server drops a single ask (red right before every
        // device's run-start on the new build)
        const r: ChildAccountAnchorResult = (await askUntilAnswered(async () => {
          const ask = await fetchChildAccountAnchor(id);
          return !ask.ok && ask.errorCode === 'network' ? null : ask;
        }, [1500, 4000])) ?? { ok: false, errorCode: 'network', status: 0 };
        if (r.ok) throw new Error('der Kontoschlüssel eines fremden Kontos wurde herausgegeben');
        if (r.errorCode === 'network' || r.errorCode === 'no_identity') throw new Error(`keine Antwort (${r.errorCode})`);
      }
    });
  },
});
