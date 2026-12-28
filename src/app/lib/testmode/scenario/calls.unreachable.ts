import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { getTestBridge } from '@/app/lib/testmode/app-bridge';
import { pageHidden, servingPartnerCall, setOwnCall } from '@/app/lib/testmode/partner-half';
import { SpaceCallManager } from '@/app/lib/space-call-manager';
import { HouseCallWire } from '@/app/lib/testmode/house-call-wire';
import { newNonce } from '@/app/lib/testmode/peer';
import { HOUSE_CALL_WAIT_MS } from '@/app/lib/testmode/scenario-shared';

/**
 * 6818 (card 6 6.25, card 11 11.12): two who are in a house or group call and
 * find no way to each other. Two calls of this page (house-call-wire.ts), the
 * addresses of both held back. Steps: both stay in each other's list the whole
 * time and each call says `unreachable` · both call windows showed the turning
 * circle after five seconds, with a sentence for the screen reader · the
 * addresses go through again: the line comes to stand by itself, both say
 * `connected`, the circle goes · where the circle lies on the tiles
 * (call-tiles-check.ts).
 */
const UNREACHABLE_WITHIN_MS = 120_000; // about 65 s: a first line and three more

const REACHED_AGAIN_WITHIN_MS = 90_000; // the pause between two tries, one running try, the line itself

export default scenarioOf({
  id: 'calls.unreachable',
  texts: {
    title: 'Haus- und Gruppen-Anruf – zwei erreichen sich nicht',
    steps: {
      free: 'Mikrofon frei',
      unreachable: 'Beide bleiben im Anruf und gelten als nicht erreichbar',
      circle: 'Nach fünf Sekunden dreht sich auf beiden Seiten der Kreis',
      again: 'Ist ein Weg da, verbinden sie sich von selbst',
      place: 'Der Kreis verdeckt weder Name noch Knöpfe',
    },
  },
  timeoutMs: 330_000,
  async run(ctx) {
    const { calls } = getTestBridge();
    const { checkMissingCircle, watchCallWindow } = await import('@/app/lib/testmode/call-tiles-check');
    await ctx.step('free', async () => {
      const giveUp = Date.now() + HOUSE_CALL_WAIT_MS;
      while (servingPartnerCall() || calls.inCall() || pageHidden()) {
        if (Date.now() >= giveUp || ctx.signal.aborted) {
          throw new Error(`das Mikrofon wurde nicht frei (${Math.round(HOUSE_CALL_WAIT_MS / 1000)} s gewartet: ${pageHidden() ? 'App im Hintergrund' : 'ein Partner-Anruf läuft'})`);
        }
        await new Promise((r) => setTimeout(r, 2000));
      }
      setOwnCall('calling', null);
    });
    const wire = new HouseCallWire(`testlauf-${newNonce()}`);
    const errors: string[] = [];
    const engine = () => new SpaceCallManager({
      onStateChange: () => {}, onParticipantsChange: () => {}, onLocalStream: () => {},
      onError: (e) => { errors.push(e.code); },
      onModeratorsChange: () => {}, onKicked: () => {}, onMutedByModerator: () => {}, onScreenShareChange: () => {},
    }, wire.open);
    const [idA, idB] = ['testlauf-a', 'testlauf-b'];
    const a = engine();
    const b = engine();
    const lineTo = (m: SpaceCallManager, id: string) => m.getParticipants().find((p) => p.deviceId === id)?.line ?? null;
    const say = () => `A sieht B: ${lineTo(a, idB) ?? 'nicht in der Liste'}, B sieht A: ${lineTo(b, idA) ?? 'nicht in der Liste'} ${errors.join(', ')}`;
    const windows: { who: string; other: string; view: Awaited<ReturnType<typeof watchCallWindow>>; listedAt: number; shownAt: number; says: string }[] = [];
    const lookAtWindows = () => windows.forEach((w) => {
      const says = w.view.says();
      if (!w.listedAt && lineTo(w.who === 'A' ? a : b, w.other)) w.listedAt = Date.now();
      if (says && !w.shownAt) w.shownAt = Date.now();
      w.says = says ?? '';
    });
    /** Both lines say `want`; from the moment both were listed, nobody goes missing. */
    const both = async (want: string, ms: number) => {
      let listed = false;
      for (const end = Date.now() + ms; Date.now() < end && !ctx.signal.aborted;) {
        lookAtWindows();
        const [ab, ba] = [lineTo(a, idB), lineTo(b, idA)];
        if (ab === want && ba === want) return;
        if (ab && ba) listed = true;
        else if (listed) throw new Error(`jemand verschwand aus dem Anruf, obwohl beide noch drin sind (${say()})`);
        await new Promise((r) => setTimeout(r, 100));
      }
      throw new Error(`nach ${Math.round(ms / 1000)} s nicht auf beiden Seiten „${want}“ (${say()})`);
    };
    try {
      await ctx.step('unreachable', async () => {
        wire.noWay = true;
        for (const [who, m, me, other] of [['A', a, idA, idB], ['B', b, idB, idA]] as const) {
          windows.push({ who, other, view: await watchCallWindow(ctx.signal, me, () => m.getParticipants()), listedAt: 0, shownAt: 0, says: '' });
        }
        await a.join(wire.spaceId, idA, 'audio', wire.e2ee(idA));
        await b.join(wire.spaceId, idB, 'audio', wire.e2ee(idB));
        await both('unreachable', UNREACHABLE_WITHIN_MS);
      });
      await ctx.step('circle', async () => {
        for (const { who, other, listedAt, shownAt, says } of windows) {
          if (!says) throw new Error(`${who} sieht keinen Kreis am Feld der Person ohne Verbindung`);
          if (!says.includes(other)) throw new Error(`${who}: der Satz für den Vorleser nennt die Person nicht („${says}“)`);
          if (shownAt - listedAt < 4_500) throw new Error(`${who}: der Kreis kam schon nach ${((shownAt - listedAt) / 1000).toFixed(1)} s`);
        }
      });
      await ctx.step('again', async () => {
        wire.noWay = false;
        await both('connected', REACHED_AGAIN_WITHIN_MS);
        await new Promise((r) => setTimeout(r, 300));
        lookAtWindows();
        const still = windows.filter((w) => w.says).map((w) => w.who);
        if (still.length) throw new Error(`verbunden, aber der Kreis steht noch da (${still.join(' und ')})`);
      });
      await ctx.step('place', () => checkMissingCircle(ctx.signal));
    } finally {
      windows.forEach((w) => w.view.done());
      for (const m of [b, a]) {
        if (m.getState() !== 'idle') await m.leave().catch(() => {});
        m.destroy();
      }
      setOwnCall(null);
    }
  },
});
