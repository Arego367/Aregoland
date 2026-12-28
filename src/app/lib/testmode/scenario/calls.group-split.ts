import { scenarioOf } from '@/app/lib/testmode/scenarios';

/**
 * 5087 (card 11 11.12, card 6 6.25): the group call's split for 3 and 4
 * people with the own tile (5058). `split` asks the one pure function
 * `groupCallSplit` every case of the design sheet: 3 shown = two columns with
 * the first other on top, 4 shown = four equal fields, me hidden with 2 others
 * = one column, with 3 others = the first on top; no split with 2, from 5 on,
 * under a big shared screen and in the house call (`ownTile` off).
 * `remembered` writes the device's choice both ways, reads it back and puts
 * the old value back.
 */
export default scenarioOf({
  id: 'calls.group-split',
  texts: {
    title: 'Gruppenanruf – Aufteilung mit eigenem Bild',
    steps: {
      split: 'Eigenes Feld bei 3, 4, ab 5 und unter einem geteilten Bildschirm, zu zweit keines; beim Teilen rückt es nach vorn',
      remembered: '„Mich ausblenden“ bleibt auf dem Gerät',
    },
  },
  timeoutMs: 15_000,
  async run(ctx) {
    const view = await import('@/app/lib/group-call-self-view');
    await ctx.step('split', async () => {
      const of = (totalParticipants: number, over: { ownTile?: boolean; videoLayout?: boolean; bigScreenShare?: boolean; selfHidden?: boolean } = {}) =>
        view.groupCallSplit({ ownTile: true, videoLayout: true, bigScreenShare: false, selfHidden: false, totalParticipants, ...over });
      const want = (name: string, got: ReturnType<typeof of>, split: boolean, showOwnTile: boolean, cols: 1 | 2, firstSpans: boolean) => {
        if (got.split !== split || !got.ownField || got.showOwnTile !== showOwnTile || got.cols !== cols || got.firstSpans !== firstSpans) {
          throw new Error(`${name}: ${JSON.stringify(got)}`);
        }
      };
      // 6752: the house video call (no `ownTile`) splits like the circle's call, video or voice.
      for (const [call, over] of [
        ['Gruppe, Video', {}],
        ['Gruppe, Sprache', { videoLayout: false }],
        ['Haus, Video', { ownTile: false }],
      ] as const) {
        want(`${call}: drei mit mir`, of(3, over), true, true, 2, true);
        want(`${call}: vier mit mir`, of(4, over), true, true, 2, false);
        want(`${call}: drei, ich ausgeblendet`, of(3, { ...over, selfHidden: true }), true, false, 1, false);
        want(`${call}: vier, ich ausgeblendet`, of(4, { ...over, selfHidden: true }), true, false, 2, true);
      }
      // 6752: the own field without the split — speaker grid and the row under a big shared screen.
      for (const ownTile of [true, false]) {
        const call = ownTile ? 'Gruppe' : 'Haus';
        for (const [name, count, bigScreenShare] of [
          ['fünf', 5, false],
          ['acht', 8, false],
          ['zwei, großer geteilter Bildschirm', 2, true],
          ['drei, großer geteilter Bildschirm', 3, true],
          ['fünf, großer geteilter Bildschirm', 5, true],
        ] as const) {
          want(`${call}: ${name}`, of(count, { ownTile, bigScreenShare }), false, true, 2, false);
          want(`${call}: ${name}, ich ausgeblendet`, of(count, { ownTile, bigScreenShare, selfHidden: true }), false, false, 2, false);
        }
      }
      for (const [name, got] of [
        ['zwei, Gruppe', of(2)],
        ['zwei, Haus', of(2, { ownTile: false })],
        ['drei, Haus-Sprachanruf', of(3, { ownTile: false, videoLayout: false })],
        ['fünf, Haus-Sprachanruf', of(5, { ownTile: false, videoLayout: false })],
        ['fünf, Gruppen-Sprachanruf', of(5, { videoLayout: false })],
        ['drei, Gruppen-Sprachanruf mit großem geteilten Bildschirm', of(3, { videoLayout: false, bigScreenShare: true })],
      ] as const) {
        if (got.split || got.ownField || got.showOwnTile) throw new Error(`${name} bekam ein eigenes Feld: ${JSON.stringify(got)}`);
      }
      // 6752h: the tiles follow a new order on the page, and a moved picture keeps running.
      const { checkTileOrder } = await import('@/app/lib/testmode/tile-order');
      const moved = await checkTileOrder(ctx.signal);
      ctx.figures?.({ movedPicturePlaying: moved === null ? null : 1 });
    });
    await ctx.step('remembered', async () => {
      const before = view.loadGroupCallSelfHidden();
      try {
        if (!view.saveGroupCallSelfHidden(true)) throw new Error('„ausgeblendet" wurde nicht gespeichert');
        if (!view.loadGroupCallSelfHidden()) throw new Error('„ausgeblendet" kam nicht zurück');
        if (!view.saveGroupCallSelfHidden(false)) throw new Error('„eingeblendet" wurde nicht gespeichert');
        if (view.loadGroupCallSelfHidden()) throw new Error('„eingeblendet" kam nicht zurück');
      } finally {
        view.saveGroupCallSelfHidden(before);
      }
    });
  },
});
