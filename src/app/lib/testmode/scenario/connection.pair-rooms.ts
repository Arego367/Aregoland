import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { getTestBridge } from '@/app/lib/testmode/app-bridge';
import { chatPeerId, loadPersistedChats } from '@/app/lib/chats';
import { deriveRoomId } from '@/app/auth/share';
import { isScriptRole } from '@/app/lib/testmode/script-roles';
import { isContact, partners, waitFor } from '@/app/lib/testmode/peer';

/**
 * 2955iu (card 4.73): every partner that is a contact is reachable — it has
 * its chat (the start connections read only the chats), and the pair room of
 * the two stands connected.
 */
export default scenarioOf({
  id: 'connection.pair-rooms',
  texts: {
    title: 'Partner erreichbar',
    steps: {
      partners: 'Partner-Kontakte holen',
      chats: 'Chat mit jedem Partner',
      rooms: 'Verbindung zu jedem Partner steht',
    },
  },
  timeoutMs: 120_000,
  async run(ctx) {
    const list = await ctx.step('partners', async () => {
      // 3522bs: a script role's browser is off between device checks — no line to wait for.
      const own = (await partners()).filter((p) => isContact(p.deviceId) && !isScriptRole(p.role));
      if (!own.length) throw new Error('kein Partner-Gerät ist Kontakt (erst „Kontakte“ unter Verbindung)');
      return own;
    });
    await ctx.step('chats', async () => {
      const chats = loadPersistedChats().filter((c) => !c.isGroup);
      const missing = list.filter((p) => !chats.some((c) => chatPeerId(c) === p.deviceId));
      if (missing.length) throw new Error(`kein Chat mit ${missing.map((p) => p.role).join(', ')}`);
    });
    await ctx.step('rooms', async () => {
      const { manager, identity } = getTestBridge();
      const room = (p: { deviceId: string }) => deriveRoomId(identity.deviceId, p.deviceId);
      try {
        await waitFor(() => list.every((p) => manager.getStatus(room(p)) === 'connected'), [], 90_000, ctx.signal, 'Pair-Room steht nicht');
      } catch (err) {
        if (ctx.signal.aborted) throw err;
        const open = list.filter((p) => manager.getStatus(room(p)) !== 'connected');
        // 4138: where each open line's build stands — a 'handshake' alone said nothing.
        const notes = await Promise.all(open.map(async (p) => `${p.role} (${manager.getStatus(room(p))}: ${await manager.pairLineNote(room(p))})`));
        throw new Error(`Pair-Room nicht verbunden mit ${notes.join('; ')} (90 s gewartet)`);
      }
    });
  },
});
