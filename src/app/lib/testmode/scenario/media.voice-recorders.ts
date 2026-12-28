import { scenarioOf } from '@/app/lib/testmode/scenarios';
import i18n from '@/i18n/i18n';
import { VOICE_AUDIO_CONSTRAINTS, voiceRecorderMime } from '@/app/lib/voice-recorder';
import { resolveMediaDuration } from '@/app/lib/media-duration';
import { recordedFile } from '@/app/lib/mp4-length';
import { mendsADoubledHeader, playsToItsEnd } from '@/app/lib/testmode/recording-end-check';

/**
 * 5438c (card 4 4.63, card 6 6.24, card 12 12.4): the voice recorders of the
 * 1:1 chat (`ChatScreen` `startRecording`), the house chat (`SpacesScreen`
 * `startRecording`) and the diary (`useVoiceRecorder`) open the microphone the
 * same way since 5438 — `getUserMedia({ audio: VOICE_AUDIO_CONSTRAINTS })` and
 * `new MediaRecorder(stream, { mimeType: voiceRecorderMime() })`, `start()`
 * without a slice. `type` — this engine records the type they ask for (Linux
 * WebKitGTK offers only MP4; the house chat asked WebM there until 5438);
 * `record` — 3.5 s that way hand back bytes of that type (WebKitGTK gave 0
 * bytes from a microphone without a sample rate before the wish). The test
 * benches' microphones are silent, so only bytes at all are asked, not the
 * 1000-byte bound. `length` — the file (`recordedFile`) shows the length that
 * was recorded; the Linux app's header named its first second or two (7130).
 * `end` — it plays to its end, and a doubled fragment header is mended (7178).
 * Nothing is stored or sent; the microphone is let go.
 */
const VOICE_CHECK_MS = 3_500;

export default scenarioOf({
  id: 'media.voice-recorders',
  texts: {
    title: 'Sprachnachricht und Sprachnotiz aufnehmen',
    steps: {
      type: 'Aufnahmeformat dieses Geräts',
      record: 'Mikrofon öffnen und kurz aufnehmen',
      length: 'Aufnahme zeigt ihre wirkliche Länge',
      end: 'Aufnahme spielt bis zu ihrem Ende',
      words: 'Texte der Aufnahme',
    },
  },
  timeoutMs: 30_000,
  async run(ctx) {
    const mime = voiceRecorderMime();
    await ctx.step('type', async () => {
      if (typeof MediaRecorder === 'undefined') throw new Error('this WebView has no MediaRecorder');
      if (!MediaRecorder.isTypeSupported(mime)) throw new Error(`this engine does not record ${mime}, the type the recorders ask for`);
    });
    const file = await ctx.step('record', async () => {
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: VOICE_AUDIO_CONSTRAINTS });
      } catch (err) {
        throw new Error(`the microphone did not open: ${err instanceof Error ? err.name : String(err)}`);
      }
      try {
        const recorder = new MediaRecorder(stream, { mimeType: mime });
        const fileOf = recordedFile(recorder);
        const chunks: Blob[] = [];
        recorder.ondataavailable = (e) => { if (e.data.size > 0) chunks.push(e.data); };
        const stopped = new Promise<void>((resolve) => { recorder.onstop = () => resolve(); });
        recorder.start();
        await new Promise((resolve) => setTimeout(resolve, VOICE_CHECK_MS));
        recorder.stop();
        await stopped;
        const blob = await fileOf(chunks, mime);
        const rate = stream.getAudioTracks()[0]?.getSettings().sampleRate ?? 0;
        if (blob.size === 0) throw new Error(`${VOICE_CHECK_MS / 1000} s of recording in ${mime} handed back no bytes at all (microphone rate ${rate})`);
        const took = (recorder.mimeType || mime).split(';')[0];
        if (took !== mime.split(';')[0]) throw new Error(`the recorder took ${took}, asked was ${mime}`);
        return blob;
      } finally {
        stream.getTracks().forEach((track) => track.stop());
      }
    });
    await ctx.step('length', async () => {
      const url = URL.createObjectURL(file);
      const el = new Audio();
      el.preload = 'metadata';
      try {
        const seconds = await new Promise<number>((resolve, reject) => {
          const timer = setTimeout(() => reject(new Error('the audio element read no length within 8 s')), 8_000);
          el.onloadedmetadata = () => { clearTimeout(timer); void resolveMediaDuration(el).then(resolve); };
          el.onerror = () => { clearTimeout(timer); reject(new Error(`this device cannot read its own recording (media error ${el.error?.code ?? '?'})`)); };
          el.src = url;
        });
        const spoken = VOICE_CHECK_MS / 1000;
        if (!(seconds > spoken - 1 && seconds < spoken + 1.5)) throw new Error(`a voice message of ${spoken} s shows ${seconds} s`);
      } finally {
        el.onloadedmetadata = null;
        el.onerror = null;
        el.removeAttribute('src');
        URL.revokeObjectURL(url);
      }
    });
    await ctx.step('end', async () => {
      await playsToItsEnd(file, 'the recording', 8_000);
      await mendsADoubledHeader(file, VOICE_CHECK_MS / 1000);
    });
    await ctx.step('words', async () => {
      for (const key of ['chat.recording.cancel', 'chat.recording.running', 'spaces.recording', 'spaces.recordingNotKept', 'spaces.sendLineDownRecording', 'diary.voiceAria', 'diary.voiceRetry', 'diary.voiceTooShort']) {
        const text = i18n.t(key);
        if (!text || text === key) throw new Error(`no text for ${key}`);
      }
    });
  },
});
