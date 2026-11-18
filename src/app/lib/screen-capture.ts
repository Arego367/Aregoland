/**
 * Screen capture for calls (5043, cards 6.25 / 11.12 / 4.61).
 *
 * One door for both call managers — the 1:1 call (`call-manager.ts`) and the
 * group call (`space-call-manager.ts`) ask here whether this device can share
 * its screen and open the capture here. Today the door is the browser's own
 * `getDisplayMedia` (its picker: screen / window / tab); the phone shells'
 * native capture plugs in behind the same two functions (follow-up tasks of
 * cover 5043), so the managers and the call screens never change for it.
 *
 * What leaves the device: only the picture the person picked in the system's
 * own picker, as a video track on the call's own encrypted line (DTLS-SRTP,
 * in the group call also the call key's frame encryption) — the same way the
 * camera goes out. Nothing is stored, no sound of the screen is taken.
 *
 * The capture ends only by the person: „Teilen beenden", the system's/
 * browser's own stop (the track's `ended`), or hanging up. It does NOT end
 * when the app goes into the background or the tab is hidden (5043, Aras).
 */

import { isNativeShell } from '@/app/lib/native/bridge';

/** Can this device share its screen in a call? The ability itself, no user agent. */
export function isScreenShareSupported(): boolean {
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

/** A cancelled picker is no error — the person changed their mind. */
export function isScreenCaptureCancel(err: unknown): boolean {
  return err instanceof DOMException && err.name === 'NotAllowedError';
}
