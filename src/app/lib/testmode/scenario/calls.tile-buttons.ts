import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { getTestBridge } from '@/app/lib/testmode/app-bridge';
import { servingPartnerCall, setOwnCall } from '@/app/lib/testmode/partner-half';
import { pollFor } from '@/app/lib/testmode/scenario-shared';

/**
 * 6755 (card 6 6.25, card 11 11.12): the buttons on the tiles of the house and
 * group call can be reached whole in any window (call-tiles-check.ts), with 3,
 * 4, 5, 8 and 12 people, video and voice. `free` — no call runs here, the
 * drawn screen would take its sound route; `sheets` — what the call's own buttons
 * open lies over the call window, not behind it (6963); `low` — a phone held sideways or in
 * split screen, the big picture stays while the others scroll, and in the lowest windows the
 * bar has one row with a menu (6864); `narrow`, `upright` — the other two shapes; `still` — a redraw does not slide the scrolled tiles back.
 */
export default scenarioOf({
  id: 'calls.tile-buttons',
  texts: {
    title: 'Haus- und Gruppenanruf – Knöpfe auf den Feldern',
    steps: {
      free: 'Kein anderer Anruf läuft',
      sheets: '„Teilnehmer hinzufügen“ und „Fragen“ liegen über dem Anruf',
      low: 'Handy quer oder mit geteiltem Bildschirm: jeder Knopf ganz da, die Leiste in einer Reihe, das große Bild bleibt stehen',
      narrow: 'Schmales Fenster: jeder Knopf ganz da',
      upright: 'Handy hochkant: jeder Knopf ganz da',
      still: 'Geschobene Felder bleiben, wo sie sind',
    },
  },
  timeoutMs: 540_000,
  async run(ctx) {
    const { calls, houseCall } = getTestBridge();
    const check = await import('@/app/lib/testmode/call-tiles-check');
    try {
      await ctx.step('free', async () => {
        const quiet = await pollFor(async () => !servingPartnerCall() && !calls.inCall() && (houseCall?.now()?.state ?? 'idle') === 'idle', 240_000, ctx.signal);
        if (!quiet) throw new Error('es läuft durchgehend ein anderer Anruf (240 s gewartet)');
        setOwnCall('calling', null);
      });
      await ctx.step('sheets', () => check.checkSheetsOverCall(ctx.signal));
      await ctx.step('low', async () => {
        await check.checkTileButtons(ctx.signal, [844, 390]);
        await check.checkTileButtons(ctx.signal, [568, 320]);
        // 6864: a phone browser sideways with its bar shown.
        await check.checkTileButtons(ctx.signal, [796, 282]);
        await check.checkTileButtons(ctx.signal, [667, 280]);
        // Split screen on a phone: low and narrow, the others in one column.
        await check.checkTileButtons(ctx.signal, [360, 400]);
        await check.checkTileButtons(ctx.signal, [440, 420]);
        // 6864: its smaller part.
        await check.checkTileButtons(ctx.signal, [360, 320]);
        await check.checkTileButtons(ctx.signal, [360, 240]);
        await check.checkTileButtons(ctx.signal, [320, 320]);
      });
      await ctx.step('narrow', () => check.checkTileButtons(ctx.signal, [320, 568]));
      await ctx.step('upright', () => check.checkTileButtons(ctx.signal, [390, 844]));
      await ctx.step('still', async () => {
        const slid = await check.checkTilesStayScrolled(ctx.signal);
        ctx.figures?.({ tilesSlideMeasured: slid === null ? null : 1 });
      });
    } finally {
      setOwnCall(null);
    }
  },
});
