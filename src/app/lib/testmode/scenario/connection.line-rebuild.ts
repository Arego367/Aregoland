import { getSignalingMux } from '@/app/lib/signaling-mux';
import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { getTestBridge } from '@/app/lib/testmode/app-bridge';
import { deriveRoomId } from '@/app/auth/share';
import { isScriptRole } from '@/app/lib/testmode/script-roles';
import { CHAT_EVENTS, hasReceipt, isContact, newNonce, partners, sendText, testText, waitFor } from '@/app/lib/testmode/peer';

/**
 * 6674h (card 4.65): a pair line whose WebRTC breaks while the signaling line
 * lives is built anew by itself. `partner`: one whose pair room stands.
 * `rebuild`: this device closes the data channel — both sides see it close, as
 * after a network blip — and the renegotiation ladder must bring a NEW open
 * channel. `text`: the partner answers a text (`chat.text`, no own half).
 * `line`: the shared signaling line is closed with its close handler taken
 * off (WebKit closed a line without its close event, 6674); it must be
 * replaced and the pair room joined on the new one. The heartbeat (15 s) does
 * that, or a wake that comes first (a send, the 30-s heal tick) — both count.
 * `network` (7197): the network comes back while an attempt begun before still
 * connects: a fresh one goes out at once, not after its timeout and the backoff.
 */
const LINE_REBUILD_MS = 90_000;

const LINE_REPLACE_MS = 40_000;

export default scenarioOf({
  id: 'connection.line-rebuild',
  texts: {
    title: 'Getrennte Verbindung baut sich selbst neu auf',
    steps: {
      partner: 'Partner mit stehender Verbindung',
      rebuild: 'Getrennte Verbindung kommt von selbst wieder',
      text: 'Partner antwortet danach auf eine Nachricht',
      line: 'Still geschlossene gemeinsame Leitung wird ersetzt',
      network: 'Netz zurück: sofort ein frischer Verbindungsversuch',
    },
  },
  timeoutMs: 60_000 + LINE_REBUILD_MS + 90_000 + LINE_REPLACE_MS * 2 + 20_000,
  async run(ctx) {
    const { manager, identity } = getTestBridge();
    const mux = getSignalingMux();
    const { p, room } = await ctx.step('partner', async () => {
      const own = (await partners()).filter((x) => isContact(x.deviceId) && !isScriptRole(x.role))
        .map((x) => ({ p: x, room: deriveRoomId(identity.deviceId, x.deviceId) }));
      if (!own.length) throw new Error('kein Partner-Gerät ist Kontakt (erst „Kontakte“ unter Verbindung)');
      const standing = () => own.find((x) => manager.getStatus(x.room) === 'connected' && manager.pairChannel(x.room)?.readyState === 'open');
      await waitFor(() => !!standing(), [], 60_000, ctx.signal, 'zu keinem Partner steht eine direkte Verbindung');
      const found = standing();
      if (!found) throw new Error('die direkte Verbindung zum Partner fiel gleich wieder weg');
      return found;
    });
    await ctx.step('rebuild', async () => {
      const old = manager.pairChannel(room);
      if (!old) throw new Error(`die Verbindung zu ${p.role} fiel vor dem Trennen weg`);
      old.close();
      const stands = () => {
        const ch = manager.pairChannel(room);
        return !!ch && ch !== old && ch.readyState === 'open' && manager.getStatus(room) === 'connected';
      };
      try {
        await waitFor(stands, [], LINE_REBUILD_MS, ctx.signal, 'kein Neuaufbau');
      } catch (err) {
        if (ctx.signal.aborted) throw err;
        throw new Error(`die getrennte Verbindung zu ${p.role} kam nicht von selbst wieder (${LINE_REBUILD_MS / 1000} s gewartet; ${manager.getStatus(room)}: ${await manager.pairLineNote(room)})`);
      }
    });
    await ctx.step('text', async () => {
      const nonce = newNonce();
      await sendText(p.deviceId, testText('chat.text', nonce));
      await waitFor(() => hasReceipt(p.deviceId, nonce), CHAT_EVENTS, 90_000, ctx.signal, `${p.role} hat nach dem Neuaufbau nicht geantwortet`);
    });
    await ctx.step('line', async () => {
      await waitFor(() => mux.isRoomJoined(room), [], 15_000, ctx.signal, 'die gemeinsame Leitung steht nicht');
      const old = mux.lineSocket();
      if (!old) throw new Error('die gemeinsame Leitung fiel vor dem Schließen weg');
      old.onclose = null;
      old.close();
      try {
        await waitFor(() => mux.lineSocket() !== old && mux.isRoomJoined(room), [], LINE_REPLACE_MS, ctx.signal, 'keine neue Leitung');
      } catch (err) {
        if (ctx.signal.aborted) throw err;
        const now = mux.lineSocket();
        throw new Error(`die ohne Schließ-Ereignis geschlossene gemeinsame Leitung kam nicht wieder (${LINE_REPLACE_MS / 1000} s gewartet; ${now === old ? 'noch die alte' : 'neue'} Leitung, Zustand ${now?.readyState ?? 'keine'}, Raum ${mux.joinState(room)})`);
      }
    });
    await ctx.step('network', async () => {
      const old = mux.lineSocket();
      if (!old) throw new Error('die gemeinsame Leitung fiel vorher weg');
      const closed = new Promise<void>((resolve) => { old.onclose = () => resolve(); });
      old.close();
      await Promise.race([closed, new Promise((r) => setTimeout(r, 5_000))]);
      mux.wake();
      const hanging = mux.lineSocket();
      if (!hanging || hanging === old || hanging.readyState !== WebSocket.CONNECTING) throw new Error(`es gibt keinen laufenden Verbindungsversuch (Zustand ${hanging?.readyState ?? 'keine'})`);
      window.dispatchEvent(new Event('online'));
      if (mux.lineSocket() === hanging) throw new Error('der alte Verbindungsversuch blieb stehen');
      await waitFor(() => mux.isRoomJoined(room), [], LINE_REPLACE_MS, ctx.signal, 'nach „Netz zurück“ steht die gemeinsame Leitung nicht');
    });
  },
});
