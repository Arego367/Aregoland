import { scenarioOf } from '@/app/lib/testmode/scenarios';

/**
 * 5988bv (card 4 4.72, 11 11.9): picked media lose their place before they
 * leave, by the core's cleaner. `place` — a JPEG, PNG, WebP, HEIC, MP4 and MP3
 * with a place inside come out without it, with their content, name and type,
 * the photo still upright; `broken` — a cut-off photo or video is refused, not
 * sent as it is; `document` — a PDF goes on untouched. Every file is built in
 * memory; nothing is stored or sent.
 */
export default scenarioOf({
  id: 'media.clean-picked',
  texts: {
    title: 'Ausgewählte Medien ohne Ort und Gerätedaten',
    steps: {
      place: 'Foto, Video und Ton verlieren den Ort und behalten ihren Inhalt',
      broken: 'Ein beschädigtes Foto oder Video geht nicht hinaus',
      document: 'Ein Dokument bleibt, wie es ist',
    },
  },
  timeoutMs: 20_000,
  async run(ctx) {
    const check = await import('@/app/lib/testmode/media-clean-check');
    await ctx.step('place', check.checkPlaceGone);
    await ctx.step('broken', check.checkBrokenRefused);
    await ctx.step('document', check.checkDocumentUntouched);
  },
});
