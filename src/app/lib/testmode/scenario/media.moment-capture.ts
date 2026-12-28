import { scenarioOf } from '@/app/lib/testmode/scenarios';
import i18n from '@/i18n/i18n';
import { openVoiceRecorder } from '@/app/lib/voice-recorder';
import { momentPickKind } from '@/app/lib/picked-file-type';

/**
 * 5196 (card 11 11.9): „Moment teilen" › „Aufnehmen" › Sprachnachricht on this
 * device — the microphone opens, a short recording comes back as an audio the
 * moment takes (`momentPickKind` says `audio`), and the microphone is let go
 * again; a cancelled one keeps nothing. Needs the microphone capability; a
 * refused permission is red with the sentence the sheet shows. Nothing is
 * stored or sent: the recording stays in this step's memory.
 */
export default scenarioOf({
  id: 'media.moment-capture',
  texts: {
    title: 'Moment: Sprachnachricht aufnehmen',
    steps: {
      record: 'Mikrofon öffnen und kurz aufnehmen',
      cancel: 'Abgebrochene Aufnahme bleibt nicht',
      words: 'Texte von Aufnehmen',
    },
  },
  timeoutMs: 20_000,
  async run(ctx) {
    await ctx.step('record', async () => {
      // 5376: the test benches' microphones are virtual and silent (Linux VM:
      // „KZ Testmikrofon", a null source) — 1.5 s of silence is under the
      // chat's 1000-byte bound there, so this step only asks for bytes at all.
      const recorder = await openVoiceRecorder(1);
      if (!recorder) throw new Error(`the microphone did not open: ${i18n.t('kreis.composeMicError')}`);
      await new Promise((resolve) => setTimeout(resolve, 1_500));
      const blob = await recorder.stop();
      if (!blob) throw new Error('1.5 s of recording handed back no bytes at all');
      if (momentPickKind(blob.type) !== 'audio') throw new Error(`the recording is ${blob.type || 'without a type'}, a moment does not take it as audio`);
    });
    await ctx.step('cancel', async () => {
      const recorder = await openVoiceRecorder();
      if (!recorder) throw new Error(`the microphone did not open: ${i18n.t('kreis.composeMicError')}`);
      recorder.cancel();
      const after = await recorder.stop();
      if (after) throw new Error('a cancelled recording still handed back an audio');
    });
    await ctx.step('words', async () => {
      for (const key of ['kreis.composeCapture', 'kreis.composeCapturePhoto', 'kreis.composeCaptureVideo', 'kreis.composeCaptureVoice', 'kreis.composeStopRecording', 'kreis.composeMicError', 'chat.recording.cancel', 'chat.recording.running']) {
        const text = i18n.t(key);
        if (!text || text === key) throw new Error(`no text for ${key}`);
      }
    });
  },
});
