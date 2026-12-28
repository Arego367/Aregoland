import { scenarioOf } from '@/app/lib/testmode/scenarios';
import i18n from '@/i18n/i18n';
import { momentPickKind } from '@/app/lib/picked-file-type';
import { canvasBlob } from '@/app/lib/canvas-blob';
import { cameraConstraints, cameraRecorderMime, cameraRefusalKey, grabPhotoFrame } from '@/app/lib/camera-capture';
import { PHOTO_MAX_EDGE } from '@/app/lib/moments';
import { hasCamera } from '@/app/lib/testmode/scenario-shared';

/**
 * 5365 (card 11 11.9, card 4 4.74): „Neuer Moment" › „Aufnehmen" › Foto / Video
 * on a device without a camera app, and the chat's camera — the app's own
 * viewfinder (`CameraViewfinder`, `useCameraCapture`). `here` — the device
 * names a camera (`hasVideoInput`, the menu's condition; a Firefox window
 * without the focus gets no list, 7009, so `hasCamera` asks the camera then);
 * `photo` — the
 * camera opens with video only, the shown frame comes back at most
 * PHOTO_MAX_EDGE and a moment takes it as a photo, the camera is let go;
 * `video` — camera and microphone open, 1.5 s recorded in this engine's type
 * hand back bytes a moment takes as a video; `refusal` — each refusal name
 * gets its sentence (design 5365f). Nothing is stored or sent.
 */
/**
 * 6436: on kind (emulator, its page 57–75 % busy, 6435) the video step went
 * red twice as „no bytes“ and once as a bare „timed out“. Each piece of it now
 * waits on its own and names itself with how late a 100 ms timer fired then
 * (a busy page), and the recording starts only once the camera shows a frame.
 */
async function cameraPiece6436<T>(what: string, work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      void timerLag6436().then((lag) => reject(new Error(`${what} did not come (${ms / 1000} s waited); a 100 ms timer fired after ${lag} ms`)));
    }, ms);
  });
  try {
    return await Promise.race([work, late]);
  } finally {
    clearTimeout(timer);
  }
}

function timerLag6436(): Promise<number> {
  const asked = Date.now();
  return new Promise<number>((ok) => setTimeout(() => ok(Date.now() - asked), 100));
}

export default scenarioOf({
  id: 'media.moment-camera',
  texts: {
    title: 'Moment und Chat: Foto und Video mit der Kamera',
    steps: {
      here: 'Dieses Gerät hat eine Kamera',
      photo: 'Kamera öffnen und ein Foto aufnehmen',
      video: 'Kamera und Mikrofon öffnen und kurz filmen',
      refusal: 'Sätze, wenn die Kamera nicht aufgeht',
      words: 'Texte des Suchers',
    },
  },
  timeoutMs: 45_000,
  async run(ctx) {
    const live = async (stream: MediaStream): Promise<HTMLVideoElement> => {
      const video = document.createElement('video');
      video.muted = true;
      video.playsInline = true;
      video.srcObject = stream;
      await video.play().catch(() => undefined);
      const until = Date.now() + 8_000;
      while (!video.videoWidth && Date.now() < until) await new Promise((resolve) => setTimeout(resolve, 100));
      return video;
    };
    const open = async (mode: 'photo' | 'video'): Promise<MediaStream> => {
      try {
        return await navigator.mediaDevices.getUserMedia(cameraConstraints(mode));
      } catch (err) {
        throw new Error(`the camera did not open (${err instanceof Error ? err.name : String(err)}): ${i18n.t(cameraRefusalKey(err, mode))}`);
      }
    };
    await ctx.step('here', async () => {
      if (!(await hasCamera())) throw new Error('the device names no camera — the menu would offer no Foto/Video');
    });
    await ctx.step('photo', async () => {
      const stream = await open('photo');
      try {
        if (stream.getAudioTracks().length > 0) throw new Error('the photo camera opened the microphone too');
        const video = await live(stream);
        const canvas = grabPhotoFrame(video);
        if (!canvas) throw new Error('the viewfinder showed no frame in 8 s');
        if (Math.max(canvas.width, canvas.height) > PHOTO_MAX_EDGE) throw new Error(`the photo is ${canvas.width}×${canvas.height}, above ${PHOTO_MAX_EDGE}`);
        const asked = performance.now();
        const blob = canvasBlob(canvas, 'image/jpeg', 0.85);
        if (!blob || blob.size === 0) throw new Error('the frame gave no JPEG');
        // 7015: the photo is there right after the shutter — it waited 4 s for an idle moment of the page.
        const tookMs = Math.round(performance.now() - asked);
        if (tookMs > 2000) throw new Error(`the photo was there only ${tookMs} ms after the shutter`);
        if (momentPickKind(blob.type) !== 'photo') throw new Error(`the photo is ${blob.type}, a moment does not take it as a photo`);
      } finally {
        stream.getTracks().forEach((track) => track.stop());
      }
      if (stream.getTracks().some((track) => track.readyState !== 'ended')) throw new Error('the camera stayed on after closing');
    });
    await ctx.step('video', async () => {
      if (typeof MediaRecorder === 'undefined') throw new Error('this WebView has no MediaRecorder');
      const opening = open('video');
      const stream = await cameraPiece6436('the camera with microphone', opening, 10_000).catch((err: unknown) => {
        // A late open must not leave the camera on.
        void opening.then((late) => late.getTracks().forEach((track) => track.stop()), () => undefined);
        throw err;
      });
      const mime = cameraRecorderMime();
      try {
        if (stream.getAudioTracks().length === 0) throw new Error('the video camera did not open the microphone');
        const video = await live(stream);
        if (!video.videoWidth) throw new Error(`the video camera showed no frame in 8 s; a 100 ms timer fired after ${await timerLag6436()} ms`);
        let recorder: MediaRecorder;
        try { recorder = new MediaRecorder(stream, { mimeType: mime }); } catch { recorder = new MediaRecorder(stream); }
        const chunks: Blob[] = [];
        recorder.ondataavailable = (e) => { if (e.data.size > 0) chunks.push(e.data); };
        const stopped = new Promise<void>((resolve) => { recorder.onstop = () => resolve(); });
        const started = Date.now();
        recorder.start(250);
        await new Promise((resolve) => setTimeout(resolve, 1_500));
        const recordedMs = Date.now() - started;
        recorder.stop();
        await cameraPiece6436(`the recorder's stop after ${recordedMs} ms recorded`, stopped, 8_000);
        const type = (recorder.mimeType || mime).split(';')[0];
        const blob = new Blob(chunks, { type });
        if (blob.size === 0) throw new Error(`${recordedMs} ms of video in ${type} handed back no bytes at all (the camera showed ${video.videoWidth}×${video.videoHeight}; a 100 ms timer fired after ${await timerLag6436()} ms)`);
        if (momentPickKind(type) !== 'video') throw new Error(`the recording is ${type}, a moment does not take it as a video`);
      } finally {
        stream.getTracks().forEach((track) => track.stop());
      }
    });
    await ctx.step('refusal', async () => {
      const cases: Array<[string, 'photo' | 'video', string]> = [
        ['NotAllowedError', 'photo', 'kreis.cameraRefusedPhoto'],
        ['NotAllowedError', 'video', 'kreis.cameraRefusedVideo'],
        ['NotReadableError', 'video', 'kreis.cameraBusy'],
        ['NotFoundError', 'photo', 'kreis.cameraNotFound'],
      ];
      for (const [name, mode, key] of cases) {
        const got = cameraRefusalKey(new DOMException('test', name), mode);
        if (got !== key) throw new Error(`${name} (${mode}) gives ${got}, expected ${key}`);
      }
    });
    await ctx.step('words', async () => {
      for (const key of ['kreis.composeCapturePhoto', 'kreis.composeCaptureVideo', 'kreis.composeStopRecording', 'kreis.cameraStartRecording', 'kreis.cameraRefusedPhoto', 'kreis.cameraRefusedVideo', 'kreis.cameraBusy', 'kreis.cameraNotFound', 'chat.camera.capture', 'chat.recording.cancel', 'chat.recording.running', 'common.close']) {
        const text = i18n.t(key);
        if (!text || text === key) throw new Error(`no text for ${key}`);
      }
    });
  },
});
