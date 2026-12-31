import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { loadIdentity, type UserIdentity } from '@/app/auth/identity';
import { houseClosed, layHouseClosed } from '@/app/lib/house-closed';
import { hausIdentity } from '@/app/lib/identities/haus-identity';
import { signalingWsUrl } from '@/app/lib/server-base';
import { attachSpaceSocketAuth } from '@/app/lib/space-socket-auth';
import { getTestBridge } from '@/app/lib/testmode/app-bridge';
import { partners } from '@/app/lib/testmode/peer';
import { TESTHAUS_FOUNDER_ROLE } from '@/app/lib/testmode/roles-api';
import { standingTesthaus, testhausHas } from '@/app/lib/testmode/scenario-shared';
import { memberHasDevice, memberRoleList } from '@/app/lib/spaces-domain';

/**
 * 7197ai (card 6 6.123): every room of a house hangs on membership, asked at
 * the server's own door with a line of its own that has proven who it is.
 *  - `stranger`: a house nobody has is refused at its chat, its meta and its
 *    MLS room with the close `4001`, before any other word — the same answer a
 *    real house gives a stranger, so it says nothing about the house;
 *  - `bans`: the question whom a house has banned (`/space-ban/closed`) is not
 *    answered to somebody outside it;
 *  - `member`: a member of the standing Testhaus is let into a channel it may
 *    read (`joined`), over the same kind of line: the refusal above is no line
 *    that failed for another reason.
 */
const ANSWER_MS = 15_000;

/** What the door says to a proven line that asks for this room: `joined`, a refusal's type, or how the line was closed. */
function knock(room: string, identity: UserIdentity | null, signal: AbortSignal): Promise<string> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(signalingWsUrl());
    let asked = false;
    const end = (say: () => void) => {
      clearTimeout(timer);
      signal.removeEventListener('abort', stop);
      ws.onmessage = ws.onclose = null;
      try { ws.close(); } catch { /* closed already */ }
      say();
    };
    const stop = () => end(() => reject(new Error('abgebrochen')));
    const timer = setTimeout(() => end(() => reject(new Error(asked ? 'der Server antwortete nicht auf den Raumeintritt' : 'die Anmeldung am Server kam nicht zustande'))), ANSWER_MS);
    signal.addEventListener('abort', stop);
    const auth = attachSpaceSocketAuth(ws, identity, () => {
      asked = true;
      ws.send(JSON.stringify({ type: 'join', roomId: room }));
    });
    ws.onmessage = (ev) => {
      let msg: { type?: unknown; reason?: unknown };
      try { msg = JSON.parse(String(ev.data)); } catch { return; }
      if (auth(msg) || !asked) return;
      if (msg.type === 'joined' || msg.type === 'join_rejected' || msg.type === 'channel_access_denied') {
        end(() => resolve(msg.type === 'join_rejected' ? `join_rejected ${String(msg.reason)}` : String(msg.type)));
      }
    };
    ws.onclose = (ev) => end(() => (asked ? resolve(`zu ${ev.code}`) : reject(new Error('die Leitung ging vor der Anmeldung zu'))));
  });
}

export default scenarioOf({
  id: 'house.channel-door',
  texts: {
    title: 'In die Kanäle eines Hauses kommt nur, wer dazugehört',
    steps: {
      stranger: 'Ein Fremder kommt an keinen Raum des Hauses und erfährt nicht, ob es das Haus gibt',
      bans: 'Wen ein Haus gesperrt hat, erfährt ein Fremder nicht',
      member: 'Ein Mitglied kommt in den Kanal',
    },
  },
  timeoutMs: 60_000,
  async run(ctx) {
    const nowhere = `testlauf-haus-${crypto.randomUUID()}`;
    await ctx.step('stranger', async () => {
      const rooms = [`space-chat:${nowhere}:ch-testlauf`, `space-meta:${nowhere}`, `space-mls:${nowhere}`];
      const said = await Promise.all(rooms.map((room) => knock(room, loadIdentity(), ctx.signal)));
      const wrong = rooms.map((room, i) => `${room.split(':')[0]}: ${said[i]}`).filter((_, i) => said[i] !== 'zu 4001');
      if (wrong.length) throw new Error(`statt „zu 4001" sagte der Server ${wrong.join(', ')}`);
    });
    await ctx.step('bans', async () => {
      try {
        const answer = await houseClosed(nowhere, null);
        if (answer !== null) throw new Error('der Server gab einem Fremden Auskunft über die Sperren eines Hauses');
      } finally {
        await layHouseClosed(nowhere, null);
      }
    });
    const { identity } = getTestBridge();
    const founder = ctx.role === TESTHAUS_FOUNDER_ROLE ? identity.deviceId : (await partners()).find((p) => p.role === TESTHAUS_FOUNDER_ROLE)?.deviceId;
    const house = founder ? standingTesthaus(founder) : null;
    if (!house || !testhausHas(house.id, identity.deviceId)) {
      ctx.skip('member', `not a member of ${TESTHAUS_FOUNDER_ROLE}'s Testhaus yet — house.testhaus takes it in`);
      return;
    }
    await ctx.step('member', async () => {
      const mine = house.members.find((m) => memberHasDevice(m, identity.deviceId));
      const roles = mine ? memberRoleList(mine) : [];
      const channel = (house.channels ?? []).find((c) => c.public === true || c.readRoles.some((r) => roles.includes(r)));
      if (!channel) throw new Error('im Testhaus steht kein Kanal, den dieses Gerät lesen darf');
      const said = await knock(`space-chat:${house.id}:${channel.id}`, hausIdentity(house.id), ctx.signal);
      if (said !== 'joined') throw new Error(`der Server ließ dieses Mitglied nicht in „${channel.name}" (${said})`);
      const closed = await houseClosed(house.id, null);
      if (closed !== false) throw new Error(closed === null ? 'der Server sagte dem Mitglied nicht, wer gesperrt ist' : 'der Server hält dieses Gerät für gesperrt');
    });
  },
});
