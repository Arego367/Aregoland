/**
 * 7131: every recording holds its last moment. On Linux now and then a file was
 * empty or ended 0.4 s early, so one recording proves nothing: this makes many
 * in a row. Part of `calls.recording`.
 *
 * Each take records a quiet tone that turns loud shortly before the stop, with
 * the app's own recorder. The file is decoded, and the loud part must be in it.
 * That measures the end alone, however long a device needs to start recording.
 */
import { recordCall } from '@/app/lib/call-recorder';

const WITH_PICTURE = 12;
const SOUND_ONLY = 8;
const QUIET_MS = 800;
const LOUD_MS = 600;
/** So much of the loud part must be there: a device's way into the file takes some of it. */
const LEAST_LOUD_MS = 350;
const DECODE_WAIT_MS = 5000;
const QUIET = 0.02;
const LOUD = 0.6;

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The file's sound. The Linux app's decoder now and then never answers, with whole files too: asked anew, it does. */
async function soundOf(file: Blob): Promise<AudioBuffer> {
  for (let tries = 1; ; tries++) {
    const answer = new OfflineAudioContext(1, 1, 44_100).decodeAudioData(await file.arrayBuffer());
    const sound = await Promise.race([answer, pause(DECODE_WAIT_MS)]);
    if (sound) return sound as AudioBuffer;
    if (tries === 3) throw new Error('no answer');
  }
}

/** How long the loud part of the file lasts. */
async function loudMs(file: Blob): Promise<number> {
  const sound = await soundOf(file);
  const samples = sound.getChannelData(0);
  const window = Math.round(sound.sampleRate / 50);
  let loud = 0;
  for (let at = 0; at + window <= samples.length; at += window) {
    let peak = 0;
    for (let i = at; i < at + window; i++) peak = Math.max(peak, Math.abs(samples[i]));
    if (peak > (QUIET + LOUD) / 2) loud++;
  }
  return loud * 20;
}

/** Many short recordings in a row, with a picture and without; none may be empty or lack its end. */
export async function checkManyRecordings(signal: AbortSignal): Promise<void> {
  // A page may play sound without a tap only while it holds the microphone, as in a call.
  const microphone = await navigator.mediaDevices.getUserMedia({ audio: true });
  const ctx = new AudioContext();
  const tone = ctx.createOscillator();
  const level = ctx.createGain();
  const out = ctx.createMediaStreamDestination();
  tone.connect(level).connect(out);
  level.gain.value = QUIET;
  tone.start();
  const bad: string[] = [];
  let made = 0;
  try {
    await Promise.race([ctx.resume(), pause(5000)]);
    if (ctx.state !== 'running') throw new Error(`der Ton für die Aufnahmen startet nicht (${ctx.state})`);
    for (; made < WITH_PICTURE + SOUND_ONLY && !signal.aborted; made++) {
      const picture = made < WITH_PICTURE;
      const name = `Nr. ${made + 1} ${picture ? 'mit Bild' : 'nur Ton'}`;
      const recorder = recordCall(out.stream, null, picture);
      await pause(QUIET_MS);
      level.gain.value = LOUD;
      await pause(LOUD_MS);
      const file = await recorder.stop();
      level.gain.value = QUIET;
      if (!file) { bad.push(`${name}: leer`); continue; }
      const loud = await loudMs(file).catch(() => -1);
      if (loud < 0) bad.push(`${name}: ohne lesbaren Ton, ${file.size} Bytes`);
      else if (loud < LEAST_LOUD_MS) bad.push(`${name}: vom Ende nur ${loud} von ${LOUD_MS} ms`);
    }
  } finally {
    tone.stop();
    void ctx.close();
    microphone.getTracks().forEach((t) => t.stop());
  }
  if (bad.length) throw new Error(`${bad.length} von ${made} Aufnahmen sind nicht vollständig (${bad.slice(0, 4).join('; ')})`);
}
