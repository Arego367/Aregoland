import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { selectSpaceWakeTargets } from '@/app/lib/space-wake';
import { admitSpaceSync } from '@/app/lib/space-sync-admission';
import { syncLeavesGatedFieldsOpen } from '@/app/lib/space-sync-gated-hold';
import { newNonce } from '@/app/lib/testmode/peer';
import { testhausInput, testhausRows } from '@/app/lib/testmode/scenario-shared';

/**
 * 4008a (card 6.141, part 2c): the house sync's line on this device's core —
 * the start module the app ships. Whom a house event wakes (important first,
 * „Stumm" never, at most the house's two calls, never oneself), what may come
 * into a house (a member yes; a stranger and a sync without an authenticated
 * sender no) and the founder-only fields of a newer sync (a member without
 * the right holds the house version back). Nothing is stored, sent or
 * woken — the decisions only.
 * 6525: on the standing Testhaus (card 6.73) — its id and its rows as this
 * device holds them: `wake` gives this device's row and three others each a
 * wake setting for this call only (nobody's own setting is read or changed),
 * `admit` takes a sync from a real member of the house (the founder, or a
 * member when this device is the founder) against its roster. The stranger
 * and the sync without a sender stay made up: the house has neither to give.
 */
export default scenarioOf({
  id: 'house.line',
  texts: {
    title: 'Haus-Leitung: Wecken, Einlass, Gründerfelder',
    steps: {
      wake: 'Wecken: Wichtiges zuerst, „Stumm“ nie, höchstens zwei Geräte, nie man selbst',
      admit: 'Einlass: ein Mitglied darf, ein Fremder und ein Sync ohne Absender nicht',
      gated: 'Gründerfelder: ein Mitglied ohne Recht hält die Hausversion zurück',
    },
  },
  timeoutMs: 20_000,
  async run(outer) {
    const th = await testhausInput(outer, 'house.line', ['wake', 'admit', 'gated']);
    if (!th) return;
    const { ctx, sp } = th;
    await ctx.step('wake', async () => {
      const [alle, stumm, erwaehnung] = testhausRows(th, 3);
      const house = {
        id: sp.id,
        members: [
          { deviceId: th.me, wake: 'all' as const },
          { deviceId: alle, wake: 'all' as const },
          { deviceId: stumm, wake: 'muted' as const },
          { deviceId: erwaehnung, wake: 'mentions' as const },
        ],
      };
      const picked = selectSpaceWakeTargets(house, th.me, { important: [stumm, erwaehnung, th.me], chat: [alle, stumm, erwaehnung] }, 0, 2);
      if (JSON.stringify(picked) !== JSON.stringify({ devices: [erwaehnung, alle], people: 2 })) {
        throw new Error(`falsch geweckt: ${JSON.stringify(picked)}`);
      }
    });
    await ctx.step('admit', async () => {
      const sender = th.me === th.founder ? th.member : th.founder;
      if (!sender) throw new Error('das Testhaus hat außer dem Gründer kein Mitglied, dessen Sync es nehmen könnte');
      const base = { spaceId: sp.id, myDeviceId: th.me, myAccountKeyJwk: null, localSpace: { members: sp.members, founderId: sp.founderId }, incomingMembers: undefined, hasOwnJoinIntent: false };
      const member = await admitSpaceSync({ ...base, senderDeviceId: sender });
      if (!member.ok) throw new Error(`das Mitglied wurde abgewiesen (${member.reason})`);
      const stranger = await admitSpaceSync({ ...base, senderDeviceId: `pruef-fremd-${newNonce()}` });
      if (stranger.ok || stranger.reason !== 'not-a-member') throw new Error(`ein Fremder kam herein (${stranger.reason})`);
      const nobody = await admitSpaceSync({ ...base, senderDeviceId: '' });
      if (nobody.ok || nobody.reason !== 'no-sender') throw new Error(`ein Sync ohne Absender kam herein (${nobody.reason})`);
    });
    await ctx.step('gated', async () => {
      const args = { local: { name: 'Haus' }, incoming: { name: 'Anders' }, strictlyNewer: true };
      if (!syncLeavesGatedFieldsOpen({ ...args, may: (f) => f !== 'identity' })) throw new Error('ein Mitglied ohne Recht hat den Namen samt Hausversion geändert');
      if (syncLeavesGatedFieldsOpen({ ...args, may: () => true })) throw new Error('der Gründer wurde beim Namen zurückgehalten');
    });
  },
});
