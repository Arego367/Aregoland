import { scenarioOf } from '@/app/lib/testmode/scenarios';
import {
  CHILD_CALL_VOTES_KEY, CHILD_ROOM_LIKES_KEY, CHILD_SPACE_SEARCH_KEY, CHILD_STRANGERS_KEY, CHILD_WORLD_MODE_KEY, isSelfDeterminedLevel,
} from '@/app/lib/child-lock';
import { actCard, CoreCard, queryCard, whenCards } from '@/app/lib/core/app-core';
import { guardianLockFactsOf } from '@/app/lib/guardian-locks';
import { notifyTierOf } from '@/app/lib/guardian-notify-tier';
import type { GuardianApplyResult } from '@/app/lib/guardian-settings';
import { withStores } from '@/app/lib/testmode/own-stores';

/**
 * 6791cx (card 2 2.5.21): from 12 on a child decides for itself. `level` — the
 * line lies at 12; `orders` — an order of the guardian is acknowledged and
 * changes nothing, in every category, below 12 it holds; `values` — what the
 * guardian set earlier no longer locks or closes anything; `notices` — nothing
 * is told to the guardian any more, and the stricter of the two known levels
 * decides. The core is asked with made-up facts, so this account's own level
 * and settings stay as they are. The server's refusal needs a child of 12 with
 * a guardian and is checked by hand.
 */
const CLOSED = [
  [CHILD_STRANGERS_KEY, 'false'], [CHILD_SPACE_SEARCH_KEY, 'false'], [CHILD_CALL_VOTES_KEY, 'false'], [CHILD_ROOM_LIKES_KEY, 'false'], [CHILD_WORLD_MODE_KEY, 'off'],
] as const;

export default scenarioOf({
  id: 'family.child-from-twelve',
  texts: {
    title: 'Ab 12 entscheidet das Kind selbst',
    steps: {
      level: 'Die Grenze liegt bei 12',
      orders: 'Was der Verwalter einstellt, ändert ab 12 nichts mehr',
      values: 'Was er früher eingestellt hat, sperrt ab 12 nichts mehr',
      notices: 'Ab 12 erfährt der Verwalter nichts mehr',
    },
  },
  timeoutMs: 15_000,
  async run(ctx) {
    await whenCards();
    const lists = queryCard<{ categories: string[] }>(CoreCard.Account, { guardianApply: { q: 'lists' } });
    const lock = <T>(question: Record<string, unknown>) => queryCard<T>(CoreCard.Account, { guardianLock: question });

    await ctx.step('level', async () => {
      const got = [0, 6, 11, 12, 16, 18].map(isSelfDeterminedLevel).join();
      if (got !== 'false,false,false,true,true,true') throw new Error(`selbst entscheiden mit 0, 6, 11, 12, 16, 18: ${got}`);
    });
    await ctx.step('orders', async () => {
      const order = (kategorie: string, payload: string, self: boolean) =>
        actCard<{ result: GuardianApplyResult; effect: unknown }>(CoreCard.Account, { guardianApply: { op: 'apply', kategorie, payload, facts: { self } } });
      const values = () => JSON.stringify(CLOSED.map(([key]) => localStorage.getItem(key)));
      withStores(CLOSED.map(([key]) => [key, null] as const), () => {
        const before = values();
        for (const kategorie of lists.categories) {
          const { result, effect } = order(kategorie, kategorie === 'world' ? 'off' : 'false', true);
          if (!result.applied || result.changed || !result.ignored || effect) throw new Error(`${kategorie} ab 12: ${JSON.stringify({ result, effect })}`);
        }
        if (values() !== before) throw new Error('eine Einstellung wurde ab 12 geschrieben');
        const below = order('space_search', 'false', false).result;
        if (!below.applied || !below.changed || values() === before) throw new Error(`unter 12 greift die Einstellung nicht: ${JSON.stringify(below)}`);
      });
    });
    await ctx.step('values', async () => {
      withStores(CLOSED, () => {
        const gates = (self: boolean) => ['strangers', 'spaceSearch', 'callVotes', 'roomLikes', 'worldMode'].map((gate) => String(lock({ q: 'gate', gate, child: true, self }))).join();
        if (gates(false) !== 'true,true,true,true,off') throw new Error(`unter 12: ${gates(false)}`);
        if (gates(true) !== 'false,false,false,false,on') throw new Error(`ab 12 sperrt noch etwas: ${gates(true)}`);
        const locked = (self: boolean) => {
          const facts = guardianLockFactsOf({ child: true, self, locked: !self, quiet: { enabled: true, windows: [] }, hidden: 1, fskMethod: 'parent' });
          return lists.categories.filter((kategorie) => lock<boolean>({ q: 'locked', kategorie, facts }));
        };
        if (!locked(false).includes('space_search')) throw new Error('unter 12 steht keine Sperre an der Haus-Suche');
        if (locked(true).length > 0) throw new Error(`ab 12 noch gesperrt: ${locked(true).join(', ')}`);
      });
    });
    await ctx.step('notices', async () => {
      const tiers = ([[6, 6], [12, 12], [18, 6], [12, null], [null, null]] as const).map(([local, server]) => notifyTierOf(local, server)).join();
      if (tiers !== 'wake,none,wake,none,wake') throw new Error(`Bescheid an den Verwalter: ${tiers}`);
    });
  },
});
