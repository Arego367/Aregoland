import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { getTestBridge } from '@/app/lib/testmode/app-bridge';
import { shouldDropFromUnknown } from '@/app/lib/menschen-unknown';

/**
 * 6760 (card 6 6.25, card 4 4.12): a guest and a member of a house call who
 * are no contacts get each other's call key through the line's sender gate.
 * `peers` — who counts while a call runs here: on a member's device its guests,
 * on the guest's device everyone the server names in the call (6760f: a real
 * call machine reads the join frame, no offer has opened yet), nobody once it
 * is over; `sender`
 * — with „Nachrichten von Unbekannten" off such a person is let in as a call
 * peer, before and after the call he is a stranger (skipped where strangers
 * may write: nothing is dropped there); `key` — of a call peer the call key
 * passes and a message does not; `late` (7197) — the key is not given up while
 * the line cannot take it, and ends with the call or a rotated key. Made-up ids; the call state is set and
 * cleared in one go, and left alone while a real house call runs here.
 */
export default scenarioOf({
  id: 'calls.guest-key',
  texts: {
    title: 'Haus-Anruf – Gast und Mitglied ohne Kontakt',
    steps: {
      peers: 'Nur wer im laufenden Anruf ist, zählt',
      sender: 'Das Tor für Unbekannte erkennt ihn',
      key: 'Der Anruf-Schlüssel kommt durch, sonst nichts',
      late: 'Der Schlüssel geht auch nach langer Funkstille noch hinaus',
    },
  },
  timeoutMs: 45_000,
  async run(ctx) {
    const guestLine = await import('@/app/lib/house-call-guest');
    const { senderFrameFate, senderVerdict } = await import('@/app/lib/p2p-manager');
    const { SpaceCallMachine } = await import('@/app/lib/space-call-machine');
    const { identity } = getTestBridge();
    const spaceId = `testlauf-haus-${Date.now().toString(36)}`;
    const [B, E] = [`testlauf-b-${spaceId}`, `testlauf-e-${spaceId}`];
    const roomOf = (peer: string) => [identity.deviceId, peer].sort().join(':');
    // The guest's call right after the server's answer: B is named, no line to him stands.
    const guestCall = new SpaceCallMachine();
    guestCall.act({ e: 'join', spaceId, deviceId: E, mediaType: 'audio', e2ee: true });
    guestCall.act({ e: 'frame', frame: { type: 'space_call_joined', spaceId, participants: [B, E], guestIds: [E], moderatorIds: [B] } });
    /** Asks in the call of a member (guest E in it) or of the guest (member B in it); no await in between. */
    const during = <T,>(asGuest: boolean, ask: () => T): T => {
      if (guestLine.houseCallRunning()) throw new Error('auf diesem Gerät läuft gerade ein Haus-Anruf');
      try {
        guestLine.setActiveHouseCall({ spaceId, guestIds: [E], asGuest });
        if (asGuest) guestLine.setGuestCallRoster(guestCall.read());
        return ask();
      } finally {
        guestLine.setActiveHouseCall(null);
      }
    };
    await ctx.step('peers', async () => {
      const seen = () => [B, E].map(guestLine.isRunningHouseCallLinePeer).join();
      const member = during(false, seen);
      const guest = during(true, seen);
      if (member !== 'false,true') throw new Error(`beim Mitglied zählen (Mitglied, Gast): ${member}`);
      if (guest !== 'true,false') throw new Error(`beim Gast zählen (Mitglied, er selbst): ${guest}`);
      if (seen() !== 'false,false') throw new Error('nach dem Anruf zählt noch jemand');
    });
    if (!shouldDropFromUnknown(E, identity.deviceId)) {
      ctx.skip('sender', 'strangers may write to this device, nothing is dropped');
    } else {
      await ctx.step('sender', async () => {
        const ask = (peer: string) => () => senderVerdict(roomOf(peer), identity.deviceId);
        const got = [ask(E)(), during(false, ask(E)), during(true, ask(B)), during(false, ask(B)), ask(E)()].join();
        if (got !== 'stranger,callPeer,callPeer,stranger,stranger') throw new Error(`das Tor sagt: ${got}`);
      });
    }
    await ctx.step('key', async () => {
      const key = JSON.stringify({ _t: 'group_call_key', channelId: `call:${spaceId}`, senderDeviceId: E, keyBase64: 'AA==', generatedAt: '' });
      const ring = JSON.stringify({ _t: 'group_call_ring' });
      const got = [
        senderFrameFate('callPeer', 'group_call_key', key), senderFrameFate('callPeer', 'group_call_ring', ring),
        senderFrameFate('callPeer', 'msg', 'Hallo'), senderFrameFate('stranger', 'group_call_key', key),
      ].join();
      if (got !== 'pass,ackRing,ack,ack') throw new Error(`Schlüssel, Klingeln, Nachricht, Schlüssel eines Fremden: ${got}`);
    });
    await ctx.step('late', async () => {
      const { sendCallKeyUntilThere } = await import('@/app/lib/call-key-send');
      /** A line that takes nothing for `deaf` tries, in a call that ends as told; what was tried and what got out. */
      const run = async (expected: number, deaf: number, end: { callAt?: number; rotatedAt?: number } = {}) => {
        let tries = 0, out = 0, waiting = 0;
        sendCallKeyUntilThere({
          stillActive: () => tries !== end.callAt, stale: () => tries === end.rotatedAt, connected: () => out > 0,
          send: async () => { tries += 1; if (tries <= deaf) return false; out += 1; return true; },
          repeating: true, onWaiting: () => { waiting += 1; }, pauses: { quick: 5, calm: 5, repeat: 5 },
        });
        // A hidden window runs one timer a second.
        const until = Date.now() + 25_000;
        while (tries < expected && Date.now() < until) await new Promise((r) => setTimeout(r, 50));
        await new Promise((r) => setTimeout(r, 1_500));
        return `${tries}/${out}/${waiting}`;
      };
      const got = (await Promise.all([run(15, 14), run(13, 99, { callAt: 13 }), run(12, 99, { rotatedAt: 12 })])).join();
      if (got !== '15/1/1,13/0/1,12/0/1') throw new Error(`Versuche/hinaus/gemeldet bei später Leitung, beendetem Anruf, neuem Schlüssel: ${got}`);
    });
  },
});
