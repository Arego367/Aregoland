/**
 * 7126: who agreed to a recording sees that it runs and can end it, and the sign
 * goes when nothing is recorded any more. Part of `calls.recording`.
 *
 * In the video view the sign stays when the controls hide.
 *
 * The real call window with the real recording hook, voice and video; the other
 * side is played by the check, which hands over its signals and takes ours. This
 * side's recording gets no sound and no picture, so it can never start: that is
 * the case of a recording that did not begin.
 *
 * 7139: then this side reads that nothing was recorded. A saved recording says
 * where it lies, but only where the app learns it (the Linux, Android, iPhone
 * and Mac app, 7169); a few bytes stand in for the recording there and stay in the download folder.
 */
import { createElement } from 'react';
import { createPortal, flushSync } from 'react-dom';
import i18n from '@/i18n/i18n';
import type { CallRecordingActions } from '@/app/hooks/useCallRecording';
import { callRecordingChatLeft, keepCallRecording, useCallRecordingResults } from '@/app/lib/call-recording-file';
import { getShellInfo, hasTauriAndroidShell, invokeNativePlugin } from '@/app/lib/native/bridge';
import type { CallSignal } from '@/app/lib/p2p-manager';
import { drawnPicture } from '@/app/lib/testmode/drawn-picture';
import { breathe, probeRoot } from '@/app/lib/testmode/probe-root';
import { isTauri } from '@/app/lib/tauri-bridge';

const WAIT_MS = 5000;
const CHAT = 'testlauf-aufnahme';

/** Whether this app's shell says how a save ended: one that cannot refuses at once. */
export async function shellTellsEnds(): Promise<boolean> {
  if (!isTauri()) return false;
  // Nothing is open under this name: a shell that saves drops nothing, an older one refuses.
  if (hasTauriAndroidShell()) return invokeNativePlugin('save_drop', { id: 'testlauf' }).then(() => true, () => false);
  const { invoke } = await import('@tauri-apps/api/core');
  return Promise.race([
    invoke('download_ended', { url: 'testlauf:' }).then(() => true, () => false),
    new Promise<boolean>((r) => setTimeout(() => r(true), 1000)),
  ]);
}

export async function checkRecordingSign(signal: AbortSignal): Promise<void> {
  const [{ default: CallOverlay }, { useCallRecording }] = await Promise.all([
    import('@/app/components/CallOverlay'), import('@/app/hooks/useCallRecording'),
  ]);
  const nothing = () => {};
  const activeSince = Date.now();
  const sent: string[] = [];
  let lineOpen = true;
  const send = async (s: CallSignal) => {
    if (lineOpen) sent.push(s.action);
    return lineOpen;
  };
  // Seen by the window alone: it brings the video view, the recording hook gets no stream.
  const camera = drawnPicture();
  let actions: CallRecordingActions | null = null;
  const Window = ({ callType }: { callType: 'audio' | 'video' }) => {
    const [recording, recordingActions] = useCallRecording(send, callType, null, null, 'Testlauf', CHAT);
    const recordingResults = useCallRecordingResults(CHAT);
    actions = recordingActions;
    return createElement(CallOverlay, {
      callState: 'active', activeSince, callType, contactName: 'Testlauf', contactAvatar: '',
      onAccept: nothing, onReject: nothing, onHangup: nothing, localStream: callType === 'video' ? camera.stream : null, remoteStream: null, soundEnabled: false,
      recording, recordingActions, recordingResults,
    });
  };
  const tells = await shellTellsEnds();
  const before = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const { root, done } = probeRoot(signal);
  try {
    for (const callType of ['audio', 'video'] as const) {
      const name = callType === 'audio' ? 'Sprachanruf' : 'Videoanruf';
      await breathe(signal);
      sent.length = 0;
      lineOpen = true;
      flushSync(() => root.render(createPortal(createElement(Window, { key: callType, callType }), document.body)));
      const call = [...document.body.children].filter((el) => el.matches('.inset-visible')).pop();
      if (!call) throw new Error(`${name}: das Anruf-Fenster steht nicht da`);

      const button = (key: string) => [...call.querySelectorAll<HTMLElement>('button')]
        .find((el) => (el.getAttribute('aria-label') ?? el.textContent ?? '').trim() === i18n.t(key));
      const sign = () => [...call.querySelectorAll('span')]
        .find((el) => new RegExp(`^${i18n.t('call.recording')} \\d+:\\d\\d$`).test((el.textContent ?? '').trim()));
      const signSeen = () => {
        const el = sign();
        if (!el) return false;
        for (let up: Element | null = el; up; up = up.parentElement) if (Number(getComputedStyle(up).opacity) < 0.9) return false;
        const box = el.getBoundingClientRect();
        return box.width > 0 && box.top >= 0 && box.left >= 0 && box.right <= window.innerWidth;
      };
      const running = () => !!sign() && !!button('call.recordStop');
      const idle = () => !sign() && !!button('call.recordStart');
      const until = async (ok: () => boolean, wrong: string, ms = WAIT_MS) => {
        for (const end = Date.now() + ms; !ok();) {
          signal.throwIfAborted();
          if (Date.now() > end) throw new Error(`${name}: ${wrong} (gesendet: ${sent.join(', ') || 'nichts'})`);
          await new Promise((r) => setTimeout(r, 50));
        }
      };
      const tap = async (key: string) => {
        await until(() => !!button(key), `„${i18n.t(key)}“ steht nicht da`);
        button(key)?.click();
      };
      const arrives = (action: CallSignal['action']) => flushSync(() => actions?.handleRecordingSignal(action));
      const agree = async () => {
        arrives('record-request');
        await tap('call.recordConsentAccept');
      };

      // A yes that cannot leave: nothing is recorded, the question stands again.
      lineOpen = false;
      await agree();
      await until(() => idle() && !!button('call.recordConsentAccept'), 'die Zustimmung ging nicht hinaus, und die Frage steht nicht wieder da');
      lineOpen = true;
      await tap('call.recordConsentAccept');
      await until(() => running() && sent.includes('record-accept'), 'wer zugestimmt hat, sieht die laufende Aufnahme nicht');

      // The stop holds the sign until it is on its way.
      lineOpen = false;
      await tap('call.recordStop');
      await new Promise((r) => setTimeout(r, 300));
      if (!running()) throw new Error(`${name}: das Zeichen ging, bevor das Beenden die Gegenseite erreichen konnte`);
      lineOpen = true;
      await until(() => idle() && sent.includes('record-stop'), 'die Aufnahme lässt sich vom Aufgenommenen nicht beenden');

      // The other side ends it.
      await agree();
      await until(running, 'bei der zweiten Aufnahme fehlt das Zeichen');
      if (callType === 'video') {
        // The controls hide after 3 s without a tap; the sign stays seen.
        if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
        await until(() => !!call.querySelector('[data-controls-hidden]'), 'die Bedienleiste blendet sich nicht aus', 2 * WAIT_MS);
        await new Promise((r) => setTimeout(r, 600));
        if (!signSeen()) throw new Error(`${name}: mit der Bedienleiste verschwindet auch das Zeichen der laufenden Aufnahme`);
      }
      arrives('record-stop');
      await until(idle, 'die Gegenseite hat beendet, und das Zeichen bleibt');

      // This side asks, the other agrees, the recorder cannot start: the other side hears it.
      sent.length = 0;
      await tap('call.recordStart');
      await until(() => sent.includes('record-request'), 'die Bitte um die Aufnahme ging nicht hinaus');
      arrives('record-accept');
      await until(() => idle() && sent.includes('record-stop'), 'die Aufnahme begann nicht, und die Gegenseite erfährt es nicht');
      const says = (text: string) => {
        const box = call.querySelector('[data-call-recording-result]');
        return !!box && Number(getComputedStyle(box).opacity) > 0.9 && (box.textContent ?? '').includes(text);
      };
      const empty = i18n.t('call.recordingEmptyInCall');
      await until(() => says(empty), 'die Aufnahme ist leer, und wer aufnehmen wollte, liest es nicht');

      if (tells) {
        void keepCallRecording(CHAT, 'call-Testlauf.txt', Promise.resolve(new Blob(['Testlauf'], { type: 'text/plain' })));
        const [head] = i18n.t(getShellInfo()?.platform === 'ios' ? 'call.recordingSavedInFiles' : 'call.recordingSaved', { folder: '\n' }).split('\n');
        await until(() => says(head) && !!button('call.recordingOpenFolder'), 'die Datei ist gespeichert, und es steht nicht da, wo sie liegt', 2 * WAIT_MS);
      }
      flushSync(() => root.render(null));
    }
  } finally {
    callRecordingChatLeft(CHAT);
    done();
    camera.stop();
    before?.focus({ preventScroll: true });
  }
}
