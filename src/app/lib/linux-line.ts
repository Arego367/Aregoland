/**
 * What both call engines need for a line with the Linux app (WebKitGTK,
 * GStreamer webrtcbin; card 6.25 „A line with the Linux app is built anew,
 * never changed", card 4.133): `space-call-manager.ts` (house, group) and
 * `call-manager.ts` (1:1).
 */

import { logCallDiag } from '@/app/lib/call-diagnostics';
import { addSessionLine, dropSessionLine, hasSessionLine, PLAIN_FRAMES_LINE } from '@/app/lib/frame-e2ee';

/**
 * 6800: an offer comes from the same connection over there, by the session id
 * of its `o=` line: one per connection. The certificate does not tell it for
 * the Linux app, WebKitGTK takes the same one for every connection.
 */
export function sameRemoteSession(offerSdp: string, remoteSdp: string | null | undefined): boolean {
  const now = sessionId(remoteSdp);
  return !!now && now === sessionId(offerSdp);
}

export function sessionId(sdp: string | null | undefined): string | undefined {
  return /^o=\S+ (\S+) /m.exec(sdp ?? '')?.[1];
}

/**
 * 6800: how many pictures the other end sends by its description. Its tracks do
 * not tell it: the Linux app keeps an arriving picture's track muted for good.
 */
export function picturesSent(remoteSdp: string | null | undefined): number {
  return (remoteSdp ?? '').split(/^(?=m=)/m)
    .filter((part) => part.startsWith('m=video') && !/^a=(recvonly|inactive)\s*$/m.test(part)).length;
}

/** 6764: VP8 and the repair formats that carry it — what a video line with the frame layer may use. */
const SEALABLE_VIDEO = /^video\/(vp8|rtx|red|ulpfec|flexfec-03)$/i;

/**
 * 6764: leave VP8 as the only codec of this video line, for the next offer or
 * answer. Its packets carry a sealed picture as it is; H264 (WebKit's first
 * choice) sends nothing of it. An engine that has no VP8 or cannot choose
 * keeps its own order.
 * 6800: in the Linux app's offers too. With sound and all its video codecs
 * WebKitGTK gives one payload type to two of them, and Chromium refuses the
 * whole offer.
 */
export function offerOnlyVp8(transceiver: RTCRtpTransceiver): void {
  try {
    const codecs = (RTCRtpReceiver.getCapabilities?.('video')?.codecs ?? []).filter((c) => SEALABLE_VIDEO.test(c.mimeType));
    if (codecs.some((c) => /vp8$/i.test(c.mimeType))) transceiver.setCodecPreferences?.(codecs);
  } catch (err) {
    console.warn('[linux-line] Videoformat nicht gesetzt:', err);
  }
}

/** 6764: the video lines of a peer's SDP: the stream each belongs to (its microphone's is the camera's), and whether the peer sends on it. */
export function remotePictureLines(sdp: string): { mainStreamId: string | null; lines: { mid: string; streamId: string | null; sends: boolean }[] } {
  const parts = String(sdp || '').split(/\r?\nm=/).slice(1);
  const streamOf = (part: string) => /\r?\na=msid:(\S+)/.exec(part)?.[1] ?? null;
  const audio = parts.find((part) => part.startsWith('audio '));
  return {
    mainStreamId: audio ? streamOf(audio) : null,
    lines: parts.filter((part) => part.startsWith('video ')).map((part) => ({
      mid: /\r?\na=mid:([^\r\n]*)/.exec(part)?.[1].trim() ?? '',
      streamId: streamOf(part),
      sends: !part.startsWith('video 0 ') && !/\r?\na=(recvonly|inactive)/.test(part),
    })),
  };
}

/** 6764: an element of one pixel on a track, to see whether pictures come on it. */
function pictureProbe(track: MediaStreamTrack): HTMLVideoElement {
  const el = document.createElement('video');
  el.muted = true;
  el.playsInline = true;
  el.setAttribute('aria-hidden', 'true');
  el.style.cssText = 'position:fixed;top:0;left:0;width:1px;height:1px;opacity:0;pointer-events:none';
  el.srcObject = new MediaStream([track]);
  document.body.appendChild(el);
  void el.play().catch(() => {});
  return el;
}

function endPictureProbes(probes: Map<MediaStreamTrack, HTMLVideoElement>): void {
  probes.forEach((el) => { el.srcObject = null; el.remove(); });
  probes.clear();
}

interface PictureLine { taken: MediaStreamTrack | null; sends: boolean; probes: Map<MediaStreamTrack, HTMLVideoElement> }

/**
 * 6764: a picture that arrives in the Linux app. WebKitGTK decodes it and
 * shows it, but leaves its track `muted` for good and names it by no event
 * (measured on 2.52.6: 188 pictures decoded, `muted` true, an element on the
 * track shows them), so a camera or screen turned on in a running call never
 * appeared. Whether the peer sends on a line, and which stream it belongs to,
 * stands in its SDP.
 *
 * WHICH TRACK: while answering, WebKitGTK makes further transceivers on the
 * same line, their tracks under the SAME id, and only one carries the
 * picture — mostly not the first, not always the last; the stats name none.
 * So each gets an element of one pixel, and the first that shows a picture is
 * taken. `muted` is then set right on the track, with its event, for
 * everyone who reads it.
 */
export class LinuxPictures {
  private readonly lines = new Map<string, PictureLine>();

  /** One look at the line, in the Linux app only; `came`: a picture's track, `gone`: the peer sends on it no longer. */
  look(
    pc: RTCPeerConnection,
    way: {
      came: (track: MediaStreamTrack, receiver: RTCRtpReceiver, streamId: string | null, mainStreamId: string | null) => void;
      gone: (track: MediaStreamTrack) => void;
    },
  ): void {
    if (pc.signalingState !== 'stable') return; // the next look
    const { mainStreamId, lines } = remotePictureLines(pc.remoteDescription?.sdp ?? '');
    for (const { mid, streamId, sends } of lines) {
      const line = this.lines.get(mid) ?? { taken: null, sends: false, probes: new Map<MediaStreamTrack, HTMLVideoElement>() };
      this.lines.set(mid, line);
      if (!sends) {
        endPictureProbes(line.probes);
        if (!line.sends) continue;
        line.sends = false;
        const { taken } = line; // held on: let go, WebKit makes a new object for the track, without the `muted` set on it
        if (taken) way.gone(taken);
        taken?.dispatchEvent(new Event('mute'));
        continue;
      }
      if (line.sends) continue;
      for (const { mid: at, receiver } of pc.getTransceivers()) {
        const { track } = receiver;
        if (at !== mid || track?.kind !== 'video' || track.readyState !== 'live') continue;
        const probe = line.probes.get(track);
        if (!probe) { line.probes.set(track, pictureProbe(track)); continue; }
        if (!probe.videoWidth) continue;
        endPictureProbes(line.probes);
        line.taken = track;
        line.sends = true;
        Object.defineProperty(track, 'muted', { configurable: true, get: () => !line.sends });
        way.came(track, receiver, streamId, mainStreamId);
        track.dispatchEvent(new Event('unmute'));
        break;
      }
    }
  }

  /** The line is gone. */
  end(): void {
    this.lines.forEach((line) => endPictureProbes(line.probes));
    this.lines.clear();
  }
}

/**
 * 6797: the track the peer's voice is heard on, in the Linux app only. No event
 * names it where this end answered (5133), and between two Linux apps
 * WebKitGTK makes a second transceiver on the line at either end: the voice is
 * always on the later one, and `muted` does not tell it (measured on 2.52.6 with
 * an analyser on each track: 134 of 134 looks, in 40 of them that track was
 * `muted` while it carried the sound, in 20 the silent one was not). `muted` is
 * set right on it, with its event. Null: nothing to hear yet.
 */
export function linuxVoice(pc: RTCPeerConnection): RTCRtpTransceiver | null {
  const all = pc.getTransceivers().filter(({ mid, currentDirection, receiver: { track } }) =>
    mid !== null && track?.kind === 'audio' && track.readyState === 'live' && /recv/.test(currentDirection ?? ''));
  const voice = all[all.length - 1];
  if (!voice) return null;
  const { track } = voice.receiver;
  if (!track.muted) return voice;
  if (all.length < 2) return null; // its double is still to come
  Object.defineProperty(track, 'muted', { configurable: true, get: () => false });
  track.dispatchEvent(new Event('unmute'));
  return voice;
}

const SOUND_LOOK_MS = 1_000;
/** So many looks without the sound moving on, and it is bound anew; twice as many each further time in a row. */
const SOUND_STILL_LOOKS = 3;
const SOUND_STILL_LOOKS_MAX = 48;

/**
 * 6797: keeps a sound element going, in the Linux app only. Now and then a
 * WebKitGTK player that gets a new line's live track never starts: `waiting`,
 * then `stalled`, no error, its time stands still, and the voice stays away
 * until the next line (measured on 2.52.6 with the app's own engine: 6 of 294
 * new lines, and once for two minutes in a real call). The same track in a new
 * stream gets a new player, and that one starts: with the watch 7 of 350 lines
 * hung, all 7 ran after about 6 s. Returns what ends the watch.
 */
export function keepSoundGoing(el: HTMLMediaElement): () => void {
  let at = el.currentTime, still = 0, bound = SOUND_STILL_LOOKS;
  const timer = setInterval(() => {
    const now = el.currentTime;
    const moves = now > at;
    at = now; // back at 0 with a new stream: not a sound yet
    const tracks = (el.srcObject as MediaStream | null)?.getTracks().filter((t) => t.readyState === 'live') ?? [];
    if (moves || !tracks.length) {
      still = 0;
      if (moves) bound = SOUND_STILL_LOOKS;
      return;
    }
    if (++still < bound) return;
    logCallDiag('Ton der Gegenseite steht, neu gebunden', `nach ${still} s, paused=${el.paused} ended=${el.ended} readyState=${el.readyState}`);
    still = 0;
    bound = Math.min(bound * 2, SOUND_STILL_LOOKS_MAX);
    el.srcObject = new MediaStream(tracks);
    void el.play().catch(() => {});
  }, SOUND_LOOK_MS);
  return () => clearInterval(timer);
}

// ── What the two ends of a 1:1 call tell each other (6797) ──────────────────

/** This end takes a line built anew in place of the running one. An app from before 6797 does not say so and is treated as before. */
const LINE_ANEW = 'a=x-arego-line:anew';
/** This description is an offer though it comes where an answer is due: the Linux app was called and offers its own line. */
const LINE_OWN = 'a=x-arego-line:own';

export interface LineMarks {
  /** The description as the browser gets it. */
  sdp: string;
  /** The other end is the Linux app. */
  plain: boolean;
  anew: boolean;
  own: boolean;
}

/** The marks go into the sealed description, as session lines. */
export function markLine(sdp: string, linux: boolean, own: boolean): string {
  return [LINE_ANEW, ...(linux ? [PLAIN_FRAMES_LINE] : []), ...(own ? [LINE_OWN] : [])].reduce(addSessionLine, sdp);
}

export function readLineMarks(marked: string): LineMarks {
  const has = (line: string) => hasSessionLine(marked, line);
  return {
    sdp: [LINE_ANEW, PLAIN_FRAMES_LINE, LINE_OWN].reduce(dropSessionLine, marked),
    plain: has(PLAIN_FRAMES_LINE),
    anew: has(LINE_ANEW),
    own: has(LINE_OWN),
  };
}

/** Does a candidate belong to the line this description is of? One that does not name its line counts as fitting. */
export function candidateFits(candidate: RTCIceCandidateInit, sdp: string | null | undefined): boolean {
  const name = candidate.usernameFragment ?? / ufrag (\S+)/.exec(candidate.candidate ?? '')?.[1];
  return !name || !sdp || sdp.split(/\r?\n/).includes(`a=ice-ufrag:${name}`);
}
