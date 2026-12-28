import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { lineReadThroughout, smallPictures } from '@/app/lib/testmode/call-figures-check';
import { buildIceServers } from '@/app/lib/turn-credentials';

const LINES = 10;

/**
 * 7156 (card 4 4.126): reading a call's figures never ends the page, neither
 * while a line's pictures arrive nor when the line closes before the figures
 * are gathered (call-figures-check.ts).
 */
export default scenarioOf({
  id: 'calls.figures-read',
  texts: {
    title: 'Anruf: Messwerte lesen beendet die App nicht',
    steps: {
      arriving: 'Messwerte lesen, während die Bilder ankommen',
      closing: 'Auflegen, während Messwerte gelesen werden',
    },
  },
  timeoutMs: 180_000,
  async run(ctx) {
    const servers = await buildIceServers();
    const pictures = smallPictures();
    let reads = 0;
    const lines = async (closeWhileReading: boolean) => {
      for (let n = 1; n <= LINES; n++) {
        try {
          reads += await lineReadThroughout(pictures.streams, servers, closeWhileReading, ctx.signal);
        } catch (e) {
          throw new Error(`Leitung ${n} von ${LINES}: ${e instanceof Error ? e.message : String(e)}`);
        }
      }
    };
    try {
      await ctx.step('arriving', () => lines(false));
      await ctx.step('closing', () => lines(true));
      ctx.figures?.({ figureReads: reads });
    } finally {
      pictures.stop();
    }
  },
});
