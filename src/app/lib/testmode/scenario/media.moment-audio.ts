import { scenarioOf } from '@/app/lib/testmode/scenarios';
import i18n from '@/i18n/i18n';
import { momentPickKind, pickedFileMime } from '@/app/lib/picked-file-type';
import { stripMediaMetadata } from '@/app/lib/media-metadata';
import { resolveMediaDuration } from '@/app/lib/media-duration';
import { TEST_OPUS_PLACE, TEST_OPUS_SOUND, testOpusWithPlace, testWavDataUrl } from '@/app/lib/testmode/audio-samples';
import { decideMomentMediaReceive } from '@/app/lib/moment-media-receive';

/**
 * 5230 (card 11 11.9 „Audio — the third medium", P125): an audio in a moment
 * on this device, without a person. `pick` — a voice file without a type is
 * known by its ending (.opus, .m4a, .mp3) and a moment takes it as audio; a
 * PDF, a ZIP and a file nobody can name are refused, .webm stays video;
 * `strip` — a messenger's Opus voice message loses its place and device in the
 * door every moment goes through, its sound and its pages stay; `length` — a
 * 1.5 s WAV gives its length the way an audio tile reads it („0:02");
 * `receive` — an audio within the value comes on mobile data even when videos
 * may not, above the value it waits like a video; `words` — the sheet's menu,
 * the refusal and the player have their text. Every file is built in memory;
 * nothing is stored or sent.
 */
export default scenarioOf({
  id: 'media.moment-audio',
  timeoutMs: 20_000,
  async run(ctx) {
    await ctx.step('pick', async () => {
      for (const name of ['Sprachnachricht.opus', 'Oma.m4a', 'Lied.mp3']) {
        const mime = pickedFileMime({ type: '', name });
        if (momentPickKind(mime) !== 'audio') throw new Error(`${name} without a type reads as ${mime || 'nothing'}, a moment does not take it as audio`);
      }
      for (const name of ['Rechnung.pdf', 'Fotos.zip', 'ohne-endung']) {
        const mime = pickedFileMime({ type: '', name });
        if (momentPickKind(mime) !== null) throw new Error(`${name} reads as ${mime} and a moment would take it`);
      }
      if (momentPickKind(pickedFileMime({ type: '', name: 'Clip.webm' })) !== 'video') throw new Error('a .webm is no longer a video');
    });
    await ctx.step('strip', async () => {
      const raw = new File([testOpusWithPlace()], 'Sprachnachricht.opus', { type: 'audio/ogg' });
      const out = new Uint8Array(await (await stripMediaMetadata(raw)).arrayBuffer());
      const text = new TextDecoder('latin1').decode(out);
      if (text.includes(TEST_OPUS_PLACE) || text.includes('DEVICE=Pixel')) throw new Error('the voice message still carries its place and device after the strip');
      if (!text.includes('OpusHead') || !text.includes(TEST_OPUS_SOUND)) throw new Error('the strip took the head or the sound of the voice message');
    });
    await ctx.step('length', async () => {
      const el = new Audio();
      el.preload = 'metadata';
      try {
        const seconds = await new Promise<number>((resolve, reject) => {
          const timer = setTimeout(() => reject(new Error('the audio element read no length within 8 s (no loadedmetadata)')), 8_000);
          el.onloadedmetadata = () => { clearTimeout(timer); void resolveMediaDuration(el).then(resolve); };
          el.onerror = () => { clearTimeout(timer); reject(new Error(`this device cannot read a WAV (media error ${el.error?.code ?? '?'})`)); };
          el.src = testWavDataUrl(1.5);
        });
        if (!(seconds > 1.3 && seconds < 1.7)) throw new Error(`a 1.5 s audio read as ${seconds} s`);
      } finally {
        el.onloadedmetadata = null;
        el.onerror = null;
        el.removeAttribute('src');
      }
    });
    await ctx.step('receive', async () => {
      const MB = 1024 * 1024;
      const small = decideMomentMediaReceive({ kind: 'audio', bytes: 5 * MB }, { cellular: true, limit: 200 * MB, videoOnCellular: false });
      const big = decideMomentMediaReceive({ kind: 'audio', bytes: 300 * MB }, { cellular: false, limit: 200 * MB, videoOnCellular: false });
      if (small !== 'take' || big !== 'size') throw new Error(`a small audio on mobile data: ${small}, one above the value: ${big}`);
    });
    await ctx.step('words', async () => {
      for (const key of ['kreis.composePick', 'kreis.composePickPhotoVideo', 'kreis.composePickAudio', 'kreis.composeRemoveAudio', 'kreis.momentFileNotFit', 'kreis.momentAudioFailed', 'kreis.momentAudioAria']) {
        const text = i18n.t(key, { author: 'Test' });
        if (!text || text === key) throw new Error(`no text for ${key}`);
      }
    });
  },
});
