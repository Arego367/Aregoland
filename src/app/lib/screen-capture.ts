/**
 * Screen capture for calls (5043, cards 6.25 / 11.12 / 4.61 / 4.135).
 *
 * One door for both call managers — the 1:1 call (`call-manager.ts`) and the
 * group call (`space-call-manager.ts`) ask here whether this device can share
 * its screen and open the capture here. In a browser and the PC app the door
 * is the browser's own `getDisplayMedia` (its picker: screen / window / tab).
 * The Android app (5059) has no `getDisplayMedia` in its WebView: the shell
 * captures the screen itself (MediaProjection, the system's own dialog —
 * whole screen or one app) and hands the pictures to the page, which turns
 * them into a video track here ([streamFromFrames]). The managers and the
 * call screens never change for it.
 *
 * What leaves the device: only the picture the person picked in the system's
 * own picker, as a video track on the call's own encrypted line (DTLS-SRTP,
 * in the group call also the call key's frame encryption) — the same way the
 * camera goes out. Nothing is stored, no sound of the screen is taken. In the
 * Android app the pictures go from the shell to the page inside the phone
 * (`screen_capture_frame` over the app's own bridge, never the network), one
 * at a time, each held only until the next.
 *
 * The capture ends only by the person: „Teilen beenden", the system's/
 * browser's own stop (the track's `ended`), or hanging up. It does NOT end
 * when the app goes into the background or the tab is hidden (5043, Aras).
 */

import { getShellInfo, invokeNativePlugin, isNativeShell } from '@/app/lib/native/bridge';
import { logCallDiag } from '@/app/lib/call-diagnostics';

/** 5059: does this app's shell capture the screen itself (the Android app)? */
function nativeScreenCapture(): boolean {
  return getShellInfo()?.screenCapture === true;
}

/** Can this device share its screen in a call? The ability itself, no user agent. */
export function isScreenShareSupported(): boolean {
  if (nativeScreenCapture()) return true;
  return typeof navigator !== 'undefined'
    && !!navigator.mediaDevices
    && typeof navigator.mediaDevices.getDisplayMedia === 'function';
}

/**
 * Opens the screen capture: the system's/browser's picker and, the first time
 * on a phone, its permission dialog. Rejects with a `NotAllowedError`
 * DOMException when the person cancels — callers treat that as no error.
 */
export async function openScreenCapture(): Promise<MediaStream> {
  if (nativeScreenCapture()) return openNativeScreenCapture();
  return navigator.mediaDevices.getDisplayMedia({
    video: { frameRate: { ideal: 15, max: 30 } },
    audio: false,
  });
}

/**
 * 5043 (designer 5043n, Aras Q923): in the phone app the sharer sees only the
 * hint „Bildschirm wird geteilt“ above the tiles, never the own screen big.
 * On the computer the own screen stays big, as it was.
 */
export function ownShareHintOnly(): boolean {
  return isNativeShell();
}

/**
 * A cancelled picker is no error — the person changed their mind. 6831: a Mac
 * that does not let the browser record the screen answers under the same name;
 * only Chromium's words („Permission denied by system") tell the two apart.
 */
export function isScreenCaptureCancel(err: unknown): boolean {
  return err instanceof DOMException && err.name === 'NotAllowedError' && !/by system/i.test(err.message);
}

/**
 * 6842: a failed capture for the call diagnostics. WebKit's `OverconstrainedError`
 * is no `Error`: as a string it reads „[object OverconstrainedError]" and names nothing.
 */
export function screenCaptureErrorText(err: unknown): string {
  const e = err as { name?: unknown; message?: unknown; constraint?: unknown } | null;
  if (!e || typeof e !== 'object' || typeof e.name !== 'string') return String(err);
  return [e.name, e.message, e.constraint].filter((part) => typeof part === 'string' && part).join(': ');
}

// ── 5060bb: the iPhone's small window while sharing ─────────────────────────

/**
 * What the iPhone app's picture-in-picture window shows while the person
 * shares from another app (designer sheet Bildschirm-teilen-iPhone-Stopp-5060):
 * the tile of the person speaking — name (already „Unbekannt" where the call
 * hides it) and whether they speak. The window is drawn by the shell
 * (PipWindow.swift), not by the page; the tile rides along with each picture
 * request, so it needs no command of its own. Android's window shows the page
 * itself (CallPipTile) and ignores this.
 */
export interface ScreenSharePipTile {
  name: string;
  /** 5060bm: the initials exactly as the call screen draws them. */
  initials: string;
  speaking: boolean;
}

let pipTile: ScreenSharePipTile | null = null;

/** The call screens set the speaker tile while their own share runs (null = none). */
export function setScreenSharePipTile(tile: ScreenSharePipTile | null): void {
  pipTile = tile ? { name: tile.name.slice(0, 80), initials: tile.initials.slice(0, 3), speaking: tile.speaking } : null;
}

// ── 5059: the Android app's own capture ─────────────────────────────────────

/** What the shell answers to `screen_capture_start` (ScreenCapture.kt). */
interface NativeCaptureOpened {
  token: string;
  width: number;
  height: number;
}

/** The shell's refusal when the person said no in the system dialog. */
const NATIVE_CANCELLED = 'screen_capture_cancelled';
/** The shell's refusal once the share has ended (the system's stop, the lock). */
const NATIVE_ENDED = 'screen_capture_ended';

function base64Bytes(b64: string): Uint8Array<ArrayBuffer> {
  const raw = atob(b64);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

async function openNativeScreenCapture(): Promise<MediaStream> {
  let opened: NativeCaptureOpened;
  try {
    opened = await invokeNativePlugin<NativeCaptureOpened>('screen_capture_start');
  } catch (err) {
    if (String(err instanceof Error ? err.message : err).includes(NATIVE_CANCELLED)) {
      throw new DOMException('screen capture cancelled', 'NotAllowedError');
    }
    throw err;
  }
  return streamFromFrames({
    width: opened.width,
    height: opened.height,
    async next(after) {
      let got: { n: number; jpegB64: string } | null;
      try {
        got = await invokeNativePlugin<{ n: number; jpegB64: string } | null>('screen_capture_frame', { token: opened.token, after, ...(pipTile ? { tile: pipTile } : {}) });
      } catch (err) {
        const text = String(err instanceof Error ? err.message : err);
        if (text.includes(NATIVE_ENDED)) {
          // 5060h: the shell says why (the system's stop, the extension's own
          // reason) — content-free codes, into the call diagnostics.
          logCallDiag('Bildschirm teilen: Quelle beendet', text.slice(text.indexOf(NATIVE_ENDED) + NATIVE_ENDED.length).trim() || undefined);
          return 'ended';
        }
        throw err;
      }
      if (!got) return null;
      return { n: got.n, picture: new Blob([base64Bytes(got.jpegB64)], { type: 'image/jpeg' }) };
    },
    end() {
      void invokeNativePlugin('screen_capture_stop', { token: opened.token }).catch(() => { /* the shell ended it already */ });
    },
  });
}

/** One picture of a frame source: its running number and the encoded image. */
export interface SourceFrame {
  n: number;
  picture: Blob;
}

/** Where [streamFromFrames] takes its pictures from. */
export interface FrameSource {
  width: number;
  height: number;
  /**
   * The next picture newer than number `after`; null when none came in time
   * (the screen stood still), 'ended' when the source has stopped for good.
   */
  next(after: number): Promise<SourceFrame | 'ended' | null>;
  /** The track was stopped on this side — the source stops too. Called once. */
  end(): void;
}

/** After this many failed fetches in a row the source counts as gone. */
const MAX_FAILURES = 8;
/** A still screen sends its last picture again this often, so the line stays warm. */
const KEEP_ALIVE_MS = 1000;

/**
 * 5059: a video track from pictures — the Android app's screen in a form the
 * call managers take like `getDisplayMedia`'s. The track ends when the
 * source ends (its `ended` fires, as with the system's stop), and stopping the
 * track ends the source. Exported for the test scenario (`calls.screen-share`
 * feeds it drawn pictures — the system dialog needs a person).
 */
export function streamFromFrames(source: FrameSource): MediaStream {
  type Generator = MediaStreamTrack & { writable: WritableStream<VideoFrame> };
  const GeneratorCtor = (globalThis as { MediaStreamTrackGenerator?: new (init: { kind: 'video' }) => Generator }).MediaStreamTrackGenerator;
  const canUseGenerator = typeof GeneratorCtor === 'function' && typeof VideoFrame === 'function';

  let draw: (bitmap: ImageBitmap) => void;
  let track: MediaStreamTrack;
  let closeOutput = () => { /* nothing open */ };
  if (canUseGenerator) {
    // Breakout box (Chromium): frames straight into the track, no drawing on a page
    // that may be hidden while the person is in another app.
    const generator = new GeneratorCtor({ kind: 'video' });
    const writer = generator.writable.getWriter();
    const startedAt = performance.now();
    draw = (bitmap) => {
      const frame = new VideoFrame(bitmap, { timestamp: Math.round((performance.now() - startedAt) * 1000) });
      writer.write(frame).catch(() => { /* the track has ended */ }).finally(() => frame.close());
    };
    closeOutput = () => { void writer.close().catch(() => { /* already closed */ }); };
    track = generator;
  } else {
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(2, source.width);
    canvas.height = Math.max(2, source.height);
    const g = canvas.getContext('2d');
    draw = (bitmap) => {
      if (canvas.width !== bitmap.width || canvas.height !== bitmap.height) {
        canvas.width = bitmap.width;
        canvas.height = bitmap.height;
      }
      g?.drawImage(bitmap, 0, 0);
    };
    track = canvas.captureStream(15).getVideoTracks()[0];
  }

  let finished = false;
  const nativeStop = track.stop.bind(track);
  /** Ends both sides once; [byPerson] = stopped on this side (no `ended` then, as with any track). */
  const finish = (byPerson: boolean) => {
    if (finished) return;
    finished = true;
    source.end();
    closeOutput();
    nativeStop();
    if (!byPerson) track.dispatchEvent(new Event('ended'));
  };
  track.stop = () => finish(true);

  let last: ImageBitmap | null = null;
  let lastShownAt = 0;
  void (async () => {
    let after = 0;
    let failures = 0;
    while (!finished) {
      if (track.readyState === 'ended') { finish(true); break; }
      let got: SourceFrame | 'ended' | null;
      try {
        got = await source.next(after);
        failures = 0;
      } catch {
        failures++;
        if (failures >= MAX_FAILURES) { finish(false); break; }
        await new Promise((r) => setTimeout(r, 250));
        continue;
      }
      if (finished) break;
      if (got === 'ended') { finish(false); break; }
      if (got) {
        after = got.n;
        try {
          const bitmap = await createImageBitmap(got.picture);
          if (finished) { bitmap.close(); break; }
          draw(bitmap);
          last?.close();
          last = bitmap;
          lastShownAt = performance.now();
        } catch { /* one broken picture — the next comes */ }
      } else if (last && performance.now() - lastShownAt >= KEEP_ALIVE_MS) {
        draw(last);
        lastShownAt = performance.now();
      }
    }
    last?.close();
    last = null;
  })();

  return new MediaStream([track]);
}
