import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { dropLocal, readLocal, writeLocal } from '@/app/lib/local-store';
import { isTileReachable } from '@/app/lib/tile-gate';
import { START_SCREEN_KEY, savedStartScreen, saveStartScreen, startScreenAtBoot } from '@/app/lib/start-screen';
import { RUN_MARK_KEY, SPOT_KEY, forgetSpot, readSpot, rememberScreen } from '@/app/lib/ui-restore';

/**
 * 4872 (card 0.17, 2.4.35): after a restart the app opens what the setting
 * „Startseite" names, never the last place. The remembered place carries the
 * mark of the run that wrote it (sessionStorage — it survives a reload, not a
 * new process); a place from another run is dropped and the setting decides,
 * a place from this run (a reload) comes back. Everything is put back as it
 * was; nothing leaves the device.
 */
export default scenarioOf({
  id: 'connection.start-after-restart',
  texts: {
    title: 'Neustart: Startseite statt letzter Stelle',
    steps: {
      mark: 'Letzte Stelle trägt das Zeichen dieses Laufs',
      reload: 'Neu laden im selben Lauf bringt die Stelle zurück',
      restart: 'Nach einem Neustart gilt die Einstellung',
    },
  },
  timeoutMs: 10_000,
  async run(ctx) {
    const spotBefore = readLocal(SPOT_KEY);
    const startBefore = savedStartScreen();
    try {
      await ctx.step('mark', async () => {
        rememberScreen({ screen: 'menschen' });
        let mark: string | null = null;
        try { mark = sessionStorage.getItem(RUN_MARK_KEY); } catch { /* no sessionStorage: no mark */ }
        if (!mark) throw new Error('no run mark in sessionStorage — the place could never come back after a reload');
        const stored = JSON.parse(readLocal(SPOT_KEY) ?? '{}') as { run?: string; screen?: string };
        if (stored.screen !== 'menschen') throw new Error(`remembered „menschen", stored ${String(stored.screen)}`);
        if (stored.run !== mark) throw new Error('the remembered place does not carry this run\'s mark');
      });
      await ctx.step('reload', async () => {
        const spot = readSpot();
        if (spot?.screen !== 'menschen') throw new Error(`a reload in the same run opens ${spot?.screen ?? 'the setting'}, not the place „menschen"`);
      });
      await ctx.step('restart', async () => {
        if (!saveStartScreen('calendar')) throw new Error('the start screen „calendar" did not land in the store');
        writeLocal(SPOT_KEY, JSON.stringify({ screen: 'menschen', at: Date.now(), run: 'an-earlier-run' }));
        const spot = readSpot();
        if (spot !== null) throw new Error(`a place from an earlier run came back after a restart: ${spot.screen}`);
        if (readLocal(SPOT_KEY) !== null) throw new Error('the place from an earlier run was not cleared');
        writeLocal(SPOT_KEY, JSON.stringify({ screen: 'menschen', at: Date.now() }));
        if (readSpot() !== null) throw new Error('a place without a run mark (written before 4872) came back');
        const atBoot = startScreenAtBoot(isTileReachable);
        const want = isTileReachable('calendar') ? 'calendar' : 'dashboard';
        if (atBoot.screen !== want) throw new Error(`the restart opens ${atBoot.screen}, the setting says ${want}`);
      });
    } finally {
      if (spotBefore === null) forgetSpot();
      else { writeLocal(SPOT_KEY, spotBefore); readSpot(); }
      if (startBefore === null) dropLocal(START_SCREEN_KEY);
      else saveStartScreen(startBefore);
    }
  },
});
