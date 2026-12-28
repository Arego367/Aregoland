import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { checkHouseHeartbeat, checkStrangerHeartbeat, checkFskHeartbeat, WHOAMI_BRAKE_WAIT_MS } from '@/app/lib/testmode/virtual-accounts';
import { VIRTUAL_SERVER, virtualWorld } from '@/app/lib/testmode/scenario-shared';

/**
 * 6.22: the standing house's founder sends the public heartbeat and the house
 * stands active in the directory; another signer is refused; the FSK sign of
 * life of a house without an approval comes back `not_approved`.
 */
export default scenarioOf({
  id: 'connection.house-heartbeat',
  texts: {
    title: 'Lebenszeichen des Prüfhauses',
    steps: {
      world: 'Szenario-Konten anmelden',
      heartbeat: 'Gründer meldet das Haus, es steht im Verzeichnis',
      stranger: 'Fremder hält das Haus nicht am Leben',
      fsk: 'FSK-Lebenszeichen ohne Freigabe abgelehnt',
    },
  },
  // 4397: plus one braked /whoami waited out (WHOAMI_BRAKE_WAIT_MS).
  timeoutMs: 60_000 + WHOAMI_BRAKE_WAIT_MS,
  async run(ctx) {
    const w = await virtualWorld(ctx);
    if (!w) return;
    try {
      await ctx.step('heartbeat', () => checkHouseHeartbeat(VIRTUAL_SERVER, w));
      await ctx.step('stranger', () => checkStrangerHeartbeat(VIRTUAL_SERVER, w));
      await ctx.step('fsk', () => checkFskHeartbeat(VIRTUAL_SERVER, w));
    } finally {
      w.close();
    }
  },
});
