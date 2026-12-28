import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { getTestBridge } from '@/app/lib/testmode/app-bridge';
import type { ChildScheduleConfig } from '@/app/types';
import { getScheduleSummary as careSummary6178 } from '@/app/lib/school-schedule';
import { type TestRoleName } from '@/app/lib/testmode/roles-api';
import { isMyChild } from '@/app/lib/guardian-children';
import { ensureStandingChild, STANDING_CHILD_WAIT_MS } from '@/app/lib/testmode/standing-child';
import { getVerwalter } from '@/app/auth/identity';
import i18n from '@/i18n/i18n';
import { shortId } from '@/app/lib/diagnostics';
import { filterChildConfigsForRecipient as careFor6178, localChildDataAudience, type ChildDataAudience, memberHasDevice, type SpaceMember } from '@/app/lib/spaces-domain';
import { newNonce, partners } from '@/app/lib/testmode/peer';
import { pollFor, partnerSaid, testhausInput, testhausDiag, linkedChildRows } from '@/app/lib/testmode/scenario-shared';

/**
 * 6178, 6527 (card 6.45): who receives a child's care times (OGS, Hort, bus).
 * A guardian's device hands a config only to the child itself, the child's
 * guardians and its own other devices — never to the founder, an admin or
 * any other member who is no guardian of that child, never to a stranger
 * (3404, GDPR Art. 5(1)(c), 25(2), 8). And which care blocks count: a pair
 * only with start and end, the bus with one of its times.
 * Asked of the standing Testhaus (card 6.73): kind's care times among its real
 * members, elternteil the real guardian. On elternteil and on kind the
 * audience is the device's own (`localChildDataAudience`, what both send paths
 * use), so the real family link decides; every other device vouches for no
 * guardian — asked with its own audience it hands elternteil nothing — and the
 * guardian's view is then stated for the call. The co-guardian and the
 * stranger stay made up: kind has one guardian, and the house holds no
 * stranger. The config lives in the call only — nothing stored or sent.
 * 6779: elternteil links kind first when the server does not list it (a role
 * set up anew has a new account without a guardian, standing-child.ts); until
 * then kind skips, as a role that is no member of the Testhaus does.
 */
export default scenarioOf({
  id: 'house.child-care-times',
  texts: {
    title: 'Haus: Betreuungszeiten je Kind',
    steps: {
      guardian: 'Das Kind, seine Verwalter und die eigenen Geräte des Verwalters bekommen die Betreuungszeiten',
      others: 'Gründer, Admins, andere Mitglieder und Fremde ohne Vormundschaft bekommen sie nicht',
      summary: 'OGS und Hort zählen nur mit Beginn und Ende, der Bus mit einer seiner Zeiten',
      words: 'Die Texte des Betreuungszeiten-Fensters sind da',
    },
  },
  timeoutMs: STANDING_CHILD_WAIT_MS + 90_000,
  async run(outer) {
    const steps = ['guardian', 'others', 'summary', 'words'];
    const th = await testhausInput(outer, 'house.child-care-times', steps);
    if (!th) return;
    const { ctx, sp } = th;
    const list = await partners();
    const rowOf = (role: TestRoleName): string | null => {
      const id = ctx.role === role ? th.me : list.find((p) => p.role === role)?.deviceId;
      return (id && sp.members.find((m) => memberHasDevice(m, id))?.deviceId) || null;
    };
    const K = rowOf('kind');
    const G = rowOf('elternteil');
    if (!K || !G) {
      for (const step of steps) ctx.skip(step, `${!K ? 'kind' : 'elternteil'} is not a member of the Testhaus yet — house.testhaus takes it in`);
      return;
    }
    const parent = list.find((p) => p.role === 'elternteil')?.deviceId;
    if (ctx.role === 'kind' && !(parent && getVerwalter().includes(parent))) {
      for (const step of steps) ctx.skip(step, 'elternteil is not the guardian of this device yet — its own house.child-care-times links it');
      return;
    }
    const G2 = `pruef-verwalter-${newNonce()}`;
    const members = [...sp.members, { deviceId: G2, role: 'member' } as unknown as SpaceMember];
    const config = {
      id: `pruef-betreuung-${newNonce()}`, childId: K, spaceId: sp.id,
      ogsStart: '12:00', ogsEnd: '15:00', busArrival: '07:40',
      updatedBy: G, updatedAt: new Date().toISOString(),
    } as ChildScheduleConfig;
    const own = localChildDataAudience(sp);
    const vouches = ctx.role === 'elternteil' || ctx.role === 'kind';
    // elternteil's view with a co-guardian it knows.
    const stated = { members, myDeviceId: G, guardiansOf: (c: string) => new Set(c === K ? [G, G2] : []) };
    const gets = (id: string, audience: ChildDataAudience) => careFor6178([config], id, audience).length === 1;
    await ctx.step('guardian', async () => {
      if (ctx.role === 'elternteil') {
        const { identity } = getTestBridge();
        const child = list.find((p) => p.role === 'kind')?.deviceId ?? K;
        const linked = await ensureStandingChild('kind', child, {
          identity, signal: ctx.signal, said: partnerSaid, poll: pollFor,
          listed: async (id) => (await linkedChildRows(identity)).some((r) => r.child_id === id),
        });
        if (linked) testhausDiag('kind-linked', sp.id);
        // Its own row always passes below as „my own device": the link itself is asked here.
        if (!isMyChild(K)) throw new Error('kind ist mit elternteil verknüpft, gilt auf diesem Gerät aber nicht als eigenes Kind');
      }
      if (!gets(K, stated)) throw new Error('das Kind bekommt seine eigenen Betreuungszeiten nicht');
      if (!gets(G2, stated)) throw new Error('ein zweiter Verwalter des Kindes bekommt die Betreuungszeiten nicht');
      if (!gets(G, stated)) throw new Error('das eigene Gerät des Verwalters bekommt die Betreuungszeiten nicht');
      if (!vouches) return;
      if (!gets(K, own)) throw new Error('mit der echten Verknüpfung dieses Geräts bekommt kind seine Betreuungszeiten nicht');
      if (!gets(G, own)) throw new Error('mit der echten Verknüpfung dieses Geräts bekommt elternteil die Betreuungszeiten von kind nicht');
    });
    await ctx.step('others', async () => {
      const bystanders = sp.members.map((m) => m.deviceId).filter((id) => id && id !== K && id !== G);
      if (!bystanders.includes(sp.founderId)) throw new Error('der Gründer steht nicht in der Mitgliederliste des Testhauses');
      for (const id of [...bystanders, `pruef-fremd-${newNonce()}`]) {
        const who = id === sp.founderId ? 'der Gründer' : id.startsWith('pruef-fremd-') ? 'ein Fremder' : `ein anderes Mitglied (${shortId(id)})`;
        if (gets(id, stated)) throw new Error(`${who} ohne Vormundschaft bekommt die Betreuungszeiten des Kindes`);
        // This device's own row is „my own device" in its own audience.
        if (id !== th.me && gets(id, own)) throw new Error(`${who} bekommt die Betreuungszeiten mit der echten Verknüpfung dieses Geräts`);
      }
      if (!vouches && gets(G, own)) throw new Error('dieses Gerät kennt elternteil nicht als Verwalter und gibt ihm doch die Betreuungszeiten');
    });
    await ctx.step('summary', async () => {
      const s = careSummary6178(config);
      if (!s.ogs || s.hort || !s.bus) throw new Error(`die Betreuungs-Blöcke lesen sich als ${JSON.stringify(s)}, nicht OGS + Bus`);
      const half = careSummary6178({ ...config, ogsEnd: undefined, busArrival: undefined, hortStart: '13:00' } as ChildScheduleConfig);
      if (half.ogs || half.hort || half.bus) throw new Error(`ein halbes Paar zählt als Block: ${JSON.stringify(half)}`);
    });
    await ctx.step('words', async () => {
      for (const key of ['spaces.childScheduleTitle', 'spaces.childScheduleEditTitle', 'spaces.childScheduleOgs', 'spaces.childScheduleHort', 'spaces.childScheduleBus', 'spaces.childScheduleValOgsPair']) {
        const text = i18n.t(key);
        if (!text || text === key) throw new Error(`kein Text für ${key}`);
      }
    });
  },
});
