import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { type FamilyRewardAward, type FamilySenderFacts, familySenderRole, rewardMine, rewardTargetList } from '@/app/lib/family-rewards';
import { actCard, CoreCard, queryCard, whenCards } from '@/app/lib/core/app-core';

/**
 * 4477xd (card 11 11.24): a confirmed done of the own child is one family
 * point, on web and native by the same rules. `who` — who may send one (and
 * pocket money): a guardian of the child on any of its devices; the child
 * itself is named as the child, a stranger with the check that held it;
 * `targets` — it goes to the child and its guardians; `mint` — one per task,
 * on a series one per day, none for somebody who is no child of mine;
 * `refused` — a foreign awarder, an id of another child and a point worth
 * more than one change nothing. A test child only, written through the core
 * directly — no own device hears of it, nothing leaves the device — and
 * dropped at the end.
 */
export default scenarioOf({
  id: 'family.point',
  texts: {
    title: 'Familien-Punkt: bestätigt gibt einen Punkt',
    steps: {
      who: 'Nur ein Verwalter des Kindes darf einen Punkt schicken',
      targets: 'Der Punkt geht an das Kind und seine Verwalter',
      mint: 'Ein Punkt je Aufgabe, bei einer Serie je Tag',
      refused: 'Ein fremder oder verfälschter Punkt ändert nichts',
      gone: 'Die Test-Punkte sind wieder weg',
    },
  },
  timeoutMs: 10_000,
  async run(ctx) {
    await whenCards();
    const child = 'testlauf-punkt-kind';
    const [me, other, other2, stranger] = ['ich', 'mit', 'mit-2', 'fremd'].map((x) => `testlauf-punkt-${x}`);
    const today = '2026-03-10';
    const actRewards = <T>(a: Record<string, unknown>): T => actCard<T>(CoreCard.Circle, { rewards: a });
    const points = () => (JSON.parse(queryCard<string>(CoreCard.Circle, { rewards: { q: 'load' } })) as FamilyRewardAward[]).filter((a) => a.childDeviceId === child);
    const mint = (id: string, occ: string | null, mine = true) => {
      const text = actRewards<{ award: string | null }>({ op: 'mint', child, task: JSON.stringify({ id, title: 'Testlauf' }), today: occ ?? today, occ, me, mine }).award;
      return text === null ? null : (JSON.parse(text) as FamilyRewardAward);
    };
    const take = (a: unknown) => actRewards<{ ok: boolean }>({ op: 'upsert', raw: JSON.stringify(a) }).ok;
    try {
      await ctx.step('who', async () => {
        const base: FamilySenderFacts = { line: true, me, child, sender: other, isChild: false, aliases: [child], linked: [child], guardians: [], round: [me, other], proven: [] };
        const is = (what: string, facts: Partial<FamilySenderFacts>, want: string) => {
          const said = familySenderRole({ ...base, ...facts });
          const got = said.role ?? said.why;
          if (got !== want) throw new Error(`${what}: ${got} statt ${want}`);
        };
        is('der zweite Verwalter', {}, 'guardian');
        is('sein zweites Gerät', { sender: other2, proven: [other] }, 'guardian');
        is('das Kind selbst', { sender: child }, 'child');
        is('ein Fremder', { sender: stranger }, 'round');
        is('ein nicht belegter Absender', { line: false }, 'line');
        is('ein fremdes Kind', { linked: [] }, 'child');
        if (familySenderRole({ ...base, linked: [] }).role !== null) throw new Error('für ein fremdes Kind hat der Absender eine Rolle');
        is('ohne Runde des Kindes', { round: undefined }, 'guardians');
        is('auf dem Gerät des Kindes', { me: child, isChild: true, linked: [], guardians: [other], round: undefined }, 'guardian');
      });
      await ctx.step('targets', async () => {
        const withRound = rewardTargetList(child, [me, other], false, []).join();
        if (withRound !== [child, me, other].join()) throw new Error(`der Punkt geht an ${withRound}`);
        const onChild = rewardTargetList(child, null, true, [other]).join();
        if (onChild !== [child, other].join()) throw new Error(`ohne Runde geht der Punkt an ${onChild}`);
        if (!rewardMine(me, child, true) || rewardMine(me, child, false)) throw new Error('wer einen Punkt gibt, stimmt nicht');
      });
      await ctx.step('mint', async () => {
        const first = mint('testlauf-punkt-a', null);
        if (first?.id !== `testlauf-punkt-a:${child}` || first.day !== today || first.points !== 1) throw new Error(`der Punkt ist ${JSON.stringify(first)}`);
        if (mint('testlauf-punkt-a', null)?.id !== first.id || points().length !== 1) throw new Error('noch einmal bestätigt gibt einen zweiten Punkt');
        for (const day of ['2026-03-08', '2026-03-09']) {
          if (mint('testlauf-punkt-serie', day)?.day !== day) throw new Error(`der Punkt der Serie steht nicht am ${day}`);
        }
        if (points().length !== 3) throw new Error(`${points().length} Punkte statt 3 (eine Aufgabe, zwei Tage einer Serie)`);
        if (mint('testlauf-punkt-b', null, false) !== null || points().length !== 3) throw new Error('jemand, der kein eigenes Kind ist, bekommt einen Punkt');
      });
      await ctx.step('refused', async () => {
        const here = points()[0];
        const later = new Date(Date.parse(here.updatedAt) + 1000).toISOString();
        if (take({ ...here, awardedBy: stranger, updatedAt: later })) throw new Error('ein anderer Verwalter hat den Punkt an sich gezogen');
        if (take({ ...here, id: 'testlauf-punkt-c:anderes-kind' })) throw new Error('ein Punkt mit der Kennung eines anderen Kindes wurde angenommen');
        if (!take({ ...here, id: `testlauf-punkt-d:${child}`, points: 99 })) throw new Error('ein Punkt eines Verwalters wurde nicht angenommen');
        if (points().some((a) => a.points !== 1)) throw new Error('ein Punkt zählt mehr als einen');
      });
    } finally {
      actRewards({ op: 'dropTest', child });
    }
    await ctx.step('gone', async () => {
      if (points().length !== 0) throw new Error(`${points().length} Test-Punkte liegen noch da`);
    });
  },
});
