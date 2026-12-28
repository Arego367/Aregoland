import { scenarioOf } from '@/app/lib/testmode/scenarios';
import i18n from '@/i18n/i18n';
import { decideMomentMediaReceive, loadVideoOnCellular } from '@/app/lib/moment-media-receive';

/**
 * 3613: „Videos in Momenten auch über mobile Daten laden" — the rule the
 * switch sets, decided as on this device, and the words of the switch and of
 * the bar after „Video laden". The stored switch is only read: turning it
 * here would release held videos on a real device.
 */
export default scenarioOf({
  id: 'media.moment-video-cellular',
  timeoutMs: 10_000,
  async run(ctx) {
    await ctx.step('rule', async () => {
      const MB = 1024 * 1024;
      const off = decideMomentMediaReceive({ kind: 'video', bytes: 5 * MB }, { cellular: true, limit: 200 * MB, videoOnCellular: false });
      const on = decideMomentMediaReceive({ kind: 'video', bytes: 5 * MB }, { cellular: true, limit: 200 * MB, videoOnCellular: true });
      const big = decideMomentMediaReceive({ kind: 'video', bytes: 300 * MB }, { cellular: true, limit: 200 * MB, videoOnCellular: true });
      if (off !== 'cellular' || on !== 'take' || big !== 'size') throw new Error(`off ${off}, on ${on}, above the value ${big}`);
      if (typeof loadVideoOnCellular() !== 'boolean') throw new Error('the stored switch does not read');
    });
    await ctx.step('words', async () => {
      for (const key of ['settings.autoFetch.videoCellular', 'kreis.momentMediaAskedBar']) {
        const text = i18n.t(key);
        if (!text || text === key) throw new Error(`no text for ${key}`);
      }
    });
  },
});
