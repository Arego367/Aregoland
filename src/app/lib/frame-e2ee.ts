/**
 * 5133 — group calls with a device whose frame transforms do nothing.
 *
 * THE FAULT. The mesh of a group call encrypts every media frame once more
 * (`e2ee-worker.ts` behind `RTCRtpScriptTransform`, card 6.24). WebKit on
 * Linux — WebKitGTK, which the Linux app carried until it was retired (7415),
 * and WPE — has that API, but with its GStreamer backend both sides are stubs
 * (WebKitGTK 2.52.6, `GStreamerRtpSenderTransformBackend` /
 * `GStreamerRtpReceiverTransformBackend`: `notImplemented()`): the worker never
 * sees a frame. Such a device sent its voice unencrypted at the frame level,
 * every partner's decrypt worker threw it away (AES-GCM check failed), and what
 * it got it played still encrypted: nobody heard the Linux app, and it heard
 * nobody (5133: kind2 in calls.group-accept).
 *
 * THE WAY OUT. Such a device says so in each SDP it sends (`PLAIN_FRAMES_LINE`,
 * a session line), and for the pair with it both sides leave the frame layer
 * off — in both directions. What stays is the mesh line itself: DTLS-SRTP
 * straight between the two devices, a TURN relay carries it without the key,
 * and the DTLS fingerprints travel in the SDP, which is sealed with the call's
 * sender keys (448bs) — the server can neither read nor swap them, nor add or
 * take this mark. Pairs of two devices with working transforms stay as they are.
 *
 * The mark is taken off again before an SDP reaches the browser.
 */

/** The session-level line a device without working frame transforms adds. */
export const PLAIN_FRAMES_LINE = 'a=x-arego-frames:plain';

/**
 * Is this WebKit on Linux (WebKitGTK, GStreamer webrtcbin) — the Linux app?
 * Android says „Linux" too and is never WebKit-on-Linux; Chrome, Edge and
 * Firefox on Linux are no WebKitGTK. 5479: there setConfiguration on a
 * running line rebuilds it (call-manager.ts `openAllPaths`).
 */
export function isLinuxWebKit(userAgent: string): boolean {
  const ua = String(userAgent || '');
  return /X11|Linux/i.test(ua)
    && /AppleWebKit/i.test(ua)
    && !/Android|Chrome|Chromium|CriOS|Edg|OPR/i.test(ua);
}

/**
 * Do frame transforms really reach the frames here? No where the API is
 * missing, and no on WebKit on Linux (GStreamer backend, see above). Chrome,
 * Edge and Firefox on Linux have working transforms (Firefox is no WebKit);
 * Android says „Linux" too and is never WebKit-on-Linux.
 */
export function frameTransformsWork(userAgent: string, hasScriptTransform: boolean): boolean {
  if (!hasScriptTransform) return false;
  const linuxWebKit = isLinuxWebKit(userAgent);
  return !linuxWebKit;
}

/**
 * 5134: the call error such a device ends a house call with when the call goes
 * over the SFU — there the frame transform is the only end-to-end layer, so the
 * device stays out (`space-call-manager.ts`, `runSwitchToSfu`). The screen's
 * text is `spaceCall.error_frames_unsupported`.
 */
export const FRAMES_UNSUPPORTED_ERROR = 'frames_unsupported';

/** This device's answer to `frameTransformsWork`. */
export function ownFrameTransformsWork(): boolean {
  return frameTransformsWork(
    typeof navigator !== 'undefined' ? String(navigator.userAgent || '') : '',
    typeof RTCRtpScriptTransform !== 'undefined',
  );
}

/** Add a session line to an SDP (once, at the end of its session part). */
export function addSessionLine(sdp: string, line: string): string {
  if (hasSessionLine(sdp, line)) return sdp;
  const eol = sdp.includes('\r\n') ? '\r\n' : '\n';
  const nl = sdp.indexOf('\nm=');
  const at = sdp.startsWith('m=') ? 0 : nl < 0 ? -1 : nl + 1;
  if (at < 0) return `${sdp}${sdp === '' || sdp.endsWith('\n') ? '' : eol}${line}${eol}`;
  return `${sdp.slice(0, at)}${line}${eol}${sdp.slice(at)}`;
}

/** Does an SDP carry this line? Only a whole line counts. */
export function hasSessionLine(sdp: string, line: string): boolean {
  return String(sdp || '').split(/\r?\n/).some((l) => l.trim() === line);
}

export function dropSessionLine(sdp: string, line: string): string {
  return String(sdp || '')
    .split(/(?<=\n)/)
    .filter((l) => l.replace(/\r?\n$/, '').trim() !== line)
    .join('');
}

/** Add the mark to an SDP. */
export const markPlainFrames = (sdp: string): string => addSessionLine(sdp, PLAIN_FRAMES_LINE);

/** Does an SDP carry the mark? */
export const hasPlainFramesMark = (sdp: string): boolean => hasSessionLine(sdp, PLAIN_FRAMES_LINE);

/** The SDP without the mark — what the browser gets. */
export const stripPlainFramesMark = (sdp: string): string => dropSessionLine(sdp, PLAIN_FRAMES_LINE);
