import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { deriveRoomId } from '@/app/auth/share';
import { getSignalingMux } from '@/app/lib/signaling-mux';
import { getTestBridge } from '@/app/lib/testmode/app-bridge';
import { VIRTUAL_SERVER } from '@/app/lib/testmode/scenario-shared';
import { freshAccount, goOnline } from '@/app/lib/testmode/virtual-accounts';

/**
 * 7197ak (card 6 6.24): a house chat post waits for a member whose app is open
 * but has no line to the author. The house's chat wakes only who asked for it,
 * so the author's line says `pair_wait` in the pair room and the server knocks
 * at the open app: no push, nothing for a closed app. The author is made up
 * for the run and speaks from a line of its own:
 *  - `unseated`: a line that does not sit in the pair room makes nobody knock;
 *  - `opens`: from its seat the app here comes into the room within seconds.
 */
const COMES_MS = 10_000;
const STAYS_AWAY_MS = 3_000;

export default scenarioOf({
  id: 'house.open-app-knock',
  texts: {
    title: 'Was auf ein Mitglied mit offener App wartet, kommt sofort',
    steps: {
      unseated: 'Wer nicht im gemeinsamen Raum sitzt, kann nicht anklopfen',
      opens: 'Wartet dort etwas, kommt die offene App in Sekunden dazu',
    },
  },
  timeoutMs: 60_000,
  async run(ctx) {
    const { manager, identity } = getTestBridge();
    const author = await freshAccount();
    const room = deriveRoomId(identity.deviceId, author.id);
    const { ws } = await goOnline(VIRTUAL_SERVER, author, undefined, 'side');
    const say = (frame: Record<string, unknown>) => ws.send(JSON.stringify(frame));
    /** `true` once the server says that the other side sits in the room, or `false` after `ms`. */
    const comes = (ms: number, begin: () => void) => new Promise<boolean>((resolve, reject) => {
      const end = (then: () => void) => {
        clearTimeout(timer);
        ws.removeEventListener('message', heard);
        ctx.signal.removeEventListener('abort', stop);
        then();
      };
      const heard = (ev: MessageEvent) => {
        let msg: { type?: unknown; room?: unknown; gegenseite?: unknown; reason?: unknown };
        try { msg = JSON.parse(String(ev.data)); } catch { return; }
        if (msg.room !== room) return;
        if (msg.type === 'join_rejected') end(() => reject(new Error(`der Server ließ den Absender nicht in den Raum (${String(msg.reason)})`)));
        else if (msg.type === 'joined' && msg.gegenseite !== true) say({ type: 'pair_wait', room });
        else if (msg.gegenseite === true) end(() => resolve(true));
      };
      const stop = () => end(() => reject(new Error('abgebrochen')));
      const timer = setTimeout(() => end(() => resolve(false)), ms);
      ws.addEventListener('message', heard);
      ctx.signal.addEventListener('abort', stop);
      begin();
    });
    try {
      await ctx.step('unseated', async () => {
        await comes(STAYS_AWAY_MS, () => say({ type: 'pair_wait', room }));
        if (getSignalingMux().hasRoom(room)) throw new Error('die App kam in den Raum, obwohl der Absender nicht darin sitzt');
      });
      await ctx.step('opens', async () => {
        if (!(await comes(COMES_MS, () => say({ type: 'join', roomId: room })))) throw new Error(`die offene App kam in ${COMES_MS / 1000} s nicht in den Raum`);
      });
    } finally {
      ws.close();
      manager.disconnect(room);
    }
  },
});
