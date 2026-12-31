import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { whenCards } from '@/app/lib/core/app-core';
import { circleAct } from '@/app/lib/core/circle-core';
import { applyGroupAreasFromWire, mayChangeGroupAreas } from '@/app/lib/group-area-gate';
import {
  applyIncomingGroupAreaConfig, CONFIG_KEY, enabledGroupAreas, groupAreaOrder, HIDDEN_KEY, isDefaultGroupAreaOrder, ORDER_KEY,
  setGroupAreaHidden, setGroupAreaOrder, visibleGroupAreas, type GroupAreaKey,
} from '@/app/lib/group-areas';
import { MEMBERS_KEY } from '@/app/lib/menschen-group-members';
import { withStores } from '@/app/lib/testmode/own-stores';

/**
 * 6791cx (card 11 11.17): the areas of a group card. `owner` — only the owner's
 * state is taken, also when it rides on a group packet; `newer` — an older one
 * and one from the future change nothing; `seen` — switched on or with content,
 * and not hidden by me; `order` — my own order, and the usual one leaves no
 * record; `leave` — nothing of the group stays. A made-up group in stores that
 * hold nothing else; nothing leaves the device.
 */
const GROUP = 'testlauf-bereiche-schalten';
const [OWNER, MEMBER] = ['testlauf-gruender', 'testlauf-mitglied'];

export default scenarioOf({
  id: 'family.group-area-switch',
  texts: {
    title: 'Gruppen-Bereiche: ein- und ausschalten',
    steps: {
      owner: 'Bereiche schaltet nur der Gründer der Gruppe',
      newer: 'Der neuere Stand gilt, ein alter ändert nichts',
      seen: 'Zu sehen ist, was eingeschaltet ist oder Inhalt hat und nicht ausgeblendet wurde',
      order: 'Die eigene Reihenfolge gilt, bis man sie zurücksetzt',
      leave: 'Nach dem Verlassen bleibt nichts zurück',
    },
  },
  timeoutMs: 15_000,
  async run(ctx) {
    await whenCards();
    const members = JSON.stringify({ [GROUP]: [
      { deviceId: OWNER, displayName: 'Testlauf Gründer', role: 'owner' },
      { deviceId: MEMBER, displayName: 'Testlauf Mitglied', role: 'member' },
    ] });
    const inGroup = <T>(f: () => T): T => withStores([[MEMBERS_KEY, members], [CONFIG_KEY, null], [HIDDEN_KEY, null], [ORDER_KEY, null]], f);
    const at = (minutes: number) => new Date(Date.now() + minutes * 60_000).toISOString();
    const state = (enabled: GroupAreaKey[], minutes: number) => ({ groupId: GROUP, enabled, updatedAt: at(minutes), setBy: OWNER });
    const on = () => enabledGroupAreas(GROUP).join();
    const expect = (what: string, got: string, want: string) => { if (got !== want) throw new Error(`${what}: „${got}“ statt „${want}“`); };

    await ctx.step('owner', async () => inGroup(() => {
      expect('schalten dürfen Gründer, Mitglied, Fremder', [OWNER, MEMBER, 'testlauf-fremd'].map((d) => mayChangeGroupAreas(GROUP, d)).join(), 'true,false,false');
      if (applyGroupAreasFromWire(GROUP, state(['polls'], -2), MEMBER)) throw new Error('der Stand eines Mitglieds wird übernommen');
      expect('nach dem Stand des Mitglieds', on(), '');
      if (!applyGroupAreasFromWire(GROUP, state(['events', 'tasks'], -2), OWNER)) throw new Error('der Stand des Gründers wird nicht übernommen');
      expect('nach dem Stand des Gründers', on(), 'events,tasks');
    }));
    await ctx.step('newer', async () => inGroup(() => {
      applyIncomingGroupAreaConfig(state(['events'], -5), OWNER);
      if (applyIncomingGroupAreaConfig(state(['polls'], -10), OWNER)) throw new Error('ein älterer Stand wird übernommen');
      if (applyIncomingGroupAreaConfig(state(['polls'], 60 * 24 * 365), OWNER)) throw new Error('ein Stand aus der Zukunft wird übernommen');
      expect('nach dem alten Stand', on(), 'events');
      applyIncomingGroupAreaConfig(state(['lists'], -1), OWNER);
      expect('nach dem neueren Stand', on(), 'lists');
    }));
    await ctx.step('seen', async () => inGroup(() => {
      const seen = () => visibleGroupAreas(GROUP, { moments: true, polls: false }).join();
      expect('ohne einen Schalter', seen(), 'moments');
      applyIncomingGroupAreaConfig(state(['events', 'tasks'], -1), OWNER);
      expect('mit zwei Schaltern', seen(), 'events,tasks,moments');
      setGroupAreaHidden(GROUP, 'tasks', true);
      setGroupAreaHidden(GROUP, 'moments', true);
      expect('nach dem Ausblenden', seen(), 'events');
      expect('eingeschaltet bleibt', on(), 'events,tasks');
      setGroupAreaHidden(GROUP, 'tasks', false);
      expect('nach dem Einblenden', seen(), 'events,tasks');
    }));
    await ctx.step('order', async () => inGroup(() => {
      const usual = groupAreaOrder(GROUP);
      applyIncomingGroupAreaConfig(state(['events', 'tasks'], -1), OWNER);
      setGroupAreaOrder(GROUP, ['tasks']);
      expect('meine Reihenfolge', visibleGroupAreas(GROUP, {}).join(), 'tasks,events');
      expect('kein Bereich fehlt', String(groupAreaOrder(GROUP).length), String(usual.length));
      setGroupAreaOrder(GROUP, usual);
      if (!isDefaultGroupAreaOrder(GROUP) || localStorage.getItem(ORDER_KEY)?.includes(GROUP)) throw new Error('die übliche Reihenfolge bleibt als eigene gespeichert');
    }));
    await ctx.step('leave', async () => inGroup(() => {
      applyIncomingGroupAreaConfig(state(['events'], -1), OWNER);
      setGroupAreaHidden(GROUP, 'events', true);
      setGroupAreaOrder(GROUP, ['tasks']);
      // The core's part alone: the adapter would tell the own devices about a group nobody has.
      circleAct('areaSwitches', { op: 'remove', id: GROUP, applying: true });
      const left = [CONFIG_KEY, HIDDEN_KEY, ORDER_KEY].filter((key) => localStorage.getItem(key)?.includes(GROUP));
      if (left.length > 0) throw new Error(`es bleibt zurück: ${left.join(', ')}`);
    }));
  },
});
