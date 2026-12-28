import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { snapshotPots } from '@/app/lib/sync-engine';
import { alwaysGroupIds, groupForPot } from '@/app/lib/restore-choice';

/**
 * 5818 (card 2.7.16): the reconnect question's rows, in this device's own
 * bundle. Every pot the sync engine registered here stands in a named row — a
 * known pot under „Aus einer neueren App-Fassung" never reaches a person who
 * leaves that row unticked (3505h: the houses; 5818: the Nest invites) — and
 * the pots every own device must hold are basics. Read only.
 */
export default scenarioOf({
  id: 'connection.restore-groups',
  texts: {
    title: 'Wiederherstellungsfrage ordnet jeden Topf einer Zeile zu',
    steps: {
      registered: 'Angemeldete Töpfe lesen',
      named: 'Jeder Topf steht in einer benannten Zeile',
      basics: 'Häuser und Nest-Einladungen kommen immer mit',
    },
  },
  timeoutMs: 30_000,
  async run(ctx) {
    const pots = await ctx.step('registered', async () => {
      const names = [...snapshotPots().keys()].sort();
      if (names.length < 50) throw new Error(`nur ${names.length} Töpfe angemeldet — die Anmelde-Kette lief auf diesem Gerät nicht durch`);
      return names;
    });
    await ctx.step('named', async () => {
      const unnamed = pots.filter((p) => groupForPot(p) === 'other');
      if (unnamed.length) throw new Error(`diese Töpfe stehen unter „Aus einer neueren App-Fassung": ${unnamed.join(', ')}`);
    });
    await ctx.step('basics', async () => {
      const always = new Set(alwaysGroupIds());
      // 5287: the contacts always come too (Aras 5287ab).
      const missing = ['own_identities', 'own_house', 'nest_endpoints', 'nest_invite', 'nest_invite_sent', 'contact', 'contact_category', 'identity_contact', 'person_removed'].filter((p) => !always.has(groupForPot(p)));
      if (missing.length) throw new Error(`diese Töpfe kommen nicht immer mit: ${missing.join(', ')}`);
    });
  },
});
