import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { loadIdentity, type UserIdentity } from '@/app/auth/identity';
import { houseClosed, layHouseClosed } from '@/app/lib/house-closed';
import { sendOnHouseLine } from '@/app/lib/house-line';
import { houseRoomsHeld } from '@/app/lib/house-rooms';
import { signalingWsUrl } from '@/app/lib/server-base';
import { attachSpaceSocketAuth } from '@/app/lib/space-socket-auth';
import { getTestBridge } from '@/app/lib/testmode/app-bridge';
import { partners } from '@/app/lib/testmode/peer';
import { TESTHAUS_FOUNDER_ROLE } from '@/app/lib/testmode/roles-api';
import { houseLineAnswer, standingTesthaus, testhausHas, testhausLine } from '@/app/lib/testmode/scenario-shared';
import { memberHasDevice, memberRoleList } from '@/app/lib/spaces-domain';

/**
 * 7197ai (card 6 6.123): every room of a house hangs on membership, and the
 * rooms are at the house's node (5530ac); since 5530a our server has none.
 *  - `stranger`: a line that has proven who it is is refused at our server at a
 *    chat, a meta and an MLS room with `house_on_node` — the word for every
 *    house name, so it says nothing about whether the house exists;
 *  - `bans`: the question whom a house has banned (`/space-ban/closed`) is not
 *    answered to somebody outside it;
 *  - `member`: our server gives the same word at the member's own house; a member of the standing Testhaus is let into a channel it may
 *    read (`joined`) on the line to the house's node, and a room of
 *    another house is refused there as `unknown_room`.
 */
const ANSWER_MS = 15_000;
/** Our server's word at every room of a house (5530a). */
const REFUSED = 'join_rejected house_on_node';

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
      stranger: 'Unser Server führt keine Räume eines Hauses und sagt nicht, ob es das Haus gibt',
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
      const wrong = rooms.map((room, i) => `${room.split(':')[0]}: ${said[i]}`).filter((_, i) => said[i] !== REFUSED);
      if (wrong.length) throw new Error(`statt „${REFUSED}" sagte der Server ${wrong.join(', ')}`);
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
      await testhausLine(house.id, ctx.signal);
      const ask = async (room: string) => {
        const held = houseRoomsHeld().includes(room);
        const answer = await houseLineAnswer(house.id, (f) => f.room === room && (f.type === 'joined' || f.type === 'join_rejected'),
          () => sendOnHouseLine(house.id, { type: 'room_join', room }), ANSWER_MS, ctx.signal, 'die Antwort auf den Raumeintritt');
        if (!held && answer.type === 'joined') sendOnHouseLine(house.id, { type: 'room_leave', room });
        return answer.type === 'joined' ? 'joined' : String(answer.reason);
      };
      const ours = await knock(`space-chat:${house.id}:${channel.id}`, loadIdentity(), ctx.signal);
      if (ours !== REFUSED) throw new Error(`unser Server sagte zum Kanal „${ours}" statt „${REFUSED}"`);
      const said = await ask(`space-chat:${house.id}:${channel.id}`);
      if (said !== 'joined') throw new Error(`der Knoten ließ dieses Mitglied nicht in „${channel.name}" (${said})`);
      const other = await ask(`space-chat:${nowhere}:ch-testlauf`);
      if (other !== 'unknown_room') throw new Error(`der Knoten sagte zum Raum eines fremden Hauses „${other}" statt „unknown_room"`);
      const closed = await houseClosed(house.id, null);
      if (closed !== false) throw new Error(closed === null ? 'der Server sagte dem Mitglied nicht, wer gesperrt ist' : 'der Server hält dieses Gerät für gesperrt');
    });
  },
});
