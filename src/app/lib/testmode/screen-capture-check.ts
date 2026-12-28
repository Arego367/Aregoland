/**
 * 6842 (card 4 4.126, 4.135; card 6 6.25): the REAL screen capture of the Linux
 * app — part of `calls.screen-capture`. `calls.screen-share` hands in a drawn
 * picture and cannot see a capture that fails. Here the page opens the door both
 * call managers use (`openScreenCapture`), the desktop's picker comes, and the
 * test app's shell answers it like a person (`screen_picker`,
 * desktop/src-tauri/src/test_app.rs). Only the Linux test app can do that.
 *
 * The picture never leaves this page: the other end of the line is this page's
 * own second call.
 */
import { isScreenCaptureCancel, openScreenCapture, screenCaptureErrorText } from '@/app/lib/screen-capture';
import { pictureDrawn } from '@/app/lib/testmode/scenario-shared';

/** The event the shell sends; inside it `getDisplayMedia` counts as tapped. */
const CAPTURE_EVENT = 'aregoland-test-capture';
/** Longer than the shell waits for the picker (25 s) plus its answer (up to 18 s). */
const CAPTURE_WAIT_MS = 60_000;

async function askShell(answer: 'probe' | 'share' | 'cancel' | 'window' | 'window-close'): Promise<number> {
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<number>('screen_picker', { answer });
}

/** null = this shell can answer the picker; otherwise why not, for the skip. */
export async function whyNoPicker(): Promise<string | null> {
  try {
    await askShell('probe');
    return null;
  } catch (err) {
    return `only the Linux test app can answer the system's picker (${String(err).slice(0, 80)})`;
  }
}

type Opened = { stream: MediaStream } | { error: unknown };

/** Opens the capture and has the picker answered. The capture's own error goes before the shell's. */
async function capture(answer: 'share' | 'cancel' | 'window'): Promise<{ opened: Opened; pickerMs: number }> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let late = false;
  let onAsk = () => {};
  const opened = new Promise<Opened>((resolve) => {
    onAsk = () => {
      openScreenCapture().then(
        (stream) => { if (late) stream.getTracks().forEach((t) => t.stop()); else resolve({ stream }); },
        (error: unknown) => resolve({ error }),
      );
    };
    window.addEventListener(CAPTURE_EVENT, onAsk, { once: true });
    timer = setTimeout(() => { late = true; resolve({ error: new Error(`keine Antwort in ${CAPTURE_WAIT_MS / 1000} s`) }); }, CAPTURE_WAIT_MS);
  });
  try {
    const picker = askShell(answer).then((ms) => ({ ms, error: null as string | null }), (err: unknown) => ({ ms: -1, error: String(err) }));
    const [got, hand] = await Promise.all([opened, picker]);
    if (hand.error) {
      if ('stream' in got) got.stream.getTracks().forEach((t) => t.stop());
      throw new Error(`die Auswahl des Systems: ${hand.error}; die Aufnahme: ${'stream' in got ? 'kam' : screenCaptureErrorText(got.error)}`);
    }
    return { opened: got, pickerMs: hand.ms };
  } finally {
    clearTimeout(timer);
    window.removeEventListener(CAPTURE_EVENT, onAsk);
  }
}

/** The picker is closed without a choice: the app must take that for a cancel, not for a fault. */
export async function checkCancel(): Promise<number> {
  const { opened, pickerMs } = await capture('cancel');
  if ('stream' in opened) {
    opened.stream.getTracks().forEach((t) => t.stop());
    throw new Error('nach „Abbrechen“ in der Auswahl lief trotzdem eine Aufnahme');
  }
  if (!isScreenCaptureCancel(opened.error)) throw new Error(`„Abbrechen“ in der Auswahl gilt als Fehler: ${screenCaptureErrorText(opened.error)}`);
  return pickerMs;
}

/** The screen (or one window) is chosen: a live picture track comes. */
export async function captureScreen(answer: 'share' | 'window' = 'share'): Promise<{ stream: MediaStream; pickerMs: number }> {
  const { opened, pickerMs } = await capture(answer);
  if ('error' in opened) throw new Error(`${answer === 'share' ? 'der Bildschirm' : 'das Fenster'} wurde nicht aufgenommen: ${screenCaptureErrorText(opened.error)}`);
  const track = opened.stream.getVideoTracks()[0];
  if (track?.readyState !== 'live') {
    opened.stream.getTracks().forEach((t) => t.stop());
    throw new Error(`die Aufnahme hat keine laufende Bildspur (${track?.readyState ?? 'keine'})`);
  }
  return { stream: opened.stream, pickerMs };
}

/** The sharer's own view is attached this late in a call. */
const LATE_VIEW_MS = 2_500;
const LATE_PICTURE_MS = 5_000;

/**
 * ONE window is shared, one that stands still: the desktop sends one picture of
 * it, before the sharer's own view exists, and notes without a picture when the
 * pointer moves. A view attached later must show it all the same; in the Linux
 * app up to 0.0.58 it stayed without a size for good. What the view shows is not
 * read: a canvas gets nothing from a live screen capture in the Linux app.
 */
export async function checkStillWindow(signal: AbortSignal): Promise<number> {
  try {
    const { stream, pickerMs } = await captureScreen('window');
    try {
      await new Promise((r) => setTimeout(r, LATE_VIEW_MS));
      const seen = await pictureDrawn(() => stream.getVideoTracks()[0], LATE_PICTURE_MS, signal);
      if (!seen) throw new Error('ein einzelnes Fenster ist gewählt, die eigene Ansicht bleibt leer');
      return pickerMs;
    } finally {
      stream.getTracks().forEach((t) => t.stop());
    }
  } finally {
    await askShell('window-close').catch(() => {});
  }
}

/** A desktop sends pictures only when something on it changes: a small mark that blinks. */
export function keepScreenMoving(): () => void {
  const mark = document.createElement('div');
  mark.setAttribute('aria-hidden', 'true');
  mark.style.cssText = 'position:fixed;left:0;bottom:0;width:24px;height:24px;z-index:2147483647;pointer-events:none';
  document.body.appendChild(mark);
  let n = 0;
  const timer = setInterval(() => { mark.style.background = n++ % 2 ? '#000' : '#fff'; }, 150);
  return () => { clearInterval(timer); mark.remove(); };
}
