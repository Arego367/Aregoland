import { scenarioOf } from '@/app/lib/testmode/scenarios';
import i18n from '@/i18n/i18n';
import { cameraConstraints, grabPhotoFrame } from '@/app/lib/camera-capture';
import { PHOTO_MAX_EDGE } from '@/app/lib/moments';
import { newNonce, partnerContact, pictureArrivalNote, RECEIPT_RELOAD_WAIT_MS, RECEIPT_WAIT_MS, sendTestPicture, testFileName, waitForReceipt } from '@/app/lib/testmode/peer';

/**
 * 5365l (CEO 5365l, card 4 4.74): the chat's camera — Plus › Kamera opens the
 * shared viewfinder (`CameraViewfinder`) on `cameraConstraints('photo')`, the
 * shutter takes the frame with `grabPhotoFrame` and the photo goes to the
 * contact through `fanOutFile`, the 1:1 chat's send path. `open` — video
 * only, no microphone; `shot` — the frame at most PHOTO_MAX_EDGE, a JPEG, the
 * camera let go; `partner`, `send`, `receipt` — the photo goes out and the
 * partner confirms it. What goes out is the frame drawn down to 64 px: the
 * test webcams stand in a home, and a recognisable room is no test datum.
 */
const CHAT_CAMERA_SENT_EDGE = 64;

export default scenarioOf({
  id: 'media.chat-camera',
  texts: {
    title: 'Chat: Foto mit der Kamera senden',
    steps: {
      open: 'Kamera öffnen',
      shot: 'Foto aufnehmen',
      partner: 'Partnergerät finden',
      send: 'Foto senden',
      receipt: 'Partner bestätigt das Foto',
    },
  },
  timeoutMs: 40_000 + RECEIPT_WAIT_MS + RECEIPT_RELOAD_WAIT_MS,
  async run(ctx) {
    let stream: MediaStream | null = null;
    let jpeg = '';
    try {
      await ctx.step('open', async () => {
        try {
          stream = await navigator.mediaDevices.getUserMedia(cameraConstraints('photo'));
        } catch (err) {
          throw new Error(`the camera did not open (${err instanceof Error ? err.name : String(err)}): ${i18n.t('chat.camera.openFailed')}`);
        }
        if (stream.getAudioTracks().length > 0) throw new Error('the chat camera opened the microphone too');
      });
      await ctx.step('shot', async () => {
        const video = document.createElement('video');
        video.muted = true;
        video.playsInline = true;
        video.srcObject = stream;
        await video.play().catch(() => undefined);
        const until = Date.now() + 8_000;
        while (!video.videoWidth && Date.now() < until) await new Promise((resolve) => setTimeout(resolve, 100));
        const frame = grabPhotoFrame(video);
        if (!frame) throw new Error('the viewfinder showed no frame in 8 s');
        if (Math.max(frame.width, frame.height) > PHOTO_MAX_EDGE) throw new Error(`the photo is ${frame.width}×${frame.height}, above ${PHOTO_MAX_EDGE}`);
        const small = document.createElement('canvas');
        const scale = CHAT_CAMERA_SENT_EDGE / Math.max(frame.width, frame.height);
        small.width = Math.max(1, Math.round(frame.width * scale));
        small.height = Math.max(1, Math.round(frame.height * scale));
        small.getContext('2d')?.drawImage(frame, 0, 0, small.width, small.height);
        const url = small.toDataURL('image/jpeg', 0.85);
        if (!url.startsWith('data:image/jpeg;base64,')) throw new Error('the frame gave no JPEG');
        jpeg = url.split(',')[1];
      });
    } finally {
      (stream as MediaStream | null)?.getTracks().forEach((track) => track.stop());
    }
    const p = await ctx.step('partner', () => partnerContact());
    const nonce = newNonce();
    const name = testFileName('media.chat-camera', nonce);
    await ctx.step('send', () => sendTestPicture(p.deviceId, name, jpeg, 'image/jpeg'));
    await ctx.step('receipt', async () => {
      try {
        await waitForReceipt(p, nonce, ctx.signal, `${p.role} hat das Kamerafoto nicht bestätigt`);
      } catch (err) {
        if (ctx.signal.aborted) throw err;
        throw new Error(`${err instanceof Error ? err.message : String(err)}${await pictureArrivalNote(p.deviceId, [name])}`);
      }
    });
  },
});
