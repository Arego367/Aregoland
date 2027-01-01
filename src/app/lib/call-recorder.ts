/**
 * The file of a recorded 1:1 call: both voices mixed, and in a video call the
 * other side's picture.
 *
 * 7069: a MediaRecorder takes no other track while it runs, but the other
 * side's tracks change in the call — a camera turned on later, and with the
 * Linux app every camera or screen change (6797). So it records tracks of our
 * own, and `follow` changes what plays on them: the mixer's output, and a
 * picture drawn here. Without a picture over there the file shows black, as the
 * call window drops the last picture too.
 */
import { mendedMp4 } from '@/app/lib/mp4-length';

/**
 * WebM where the engine writes it, but on Apple's devices MP4: their WebKit writes
 * both, and nothing else there plays WebM. Such a file lay in „Files" and could not
 * be opened (7169). WebKitGTK names the same vendor and writes MP4 alone.
 */
function recordingType(): string {
  if (typeof MediaRecorder === 'undefined') return 'video/webm';
  const offered = (type: string) => MediaRecorder.isTypeSupported(type);
  if (navigator.vendor.startsWith('Apple') && offered('video/mp4')) return 'video/mp4';
  return ['video/webm;codecs=vp8,opus', 'video/webm'].find(offered) ?? 'video/mp4';
}

const MIME_TYPE = recordingType();
/** Firefox writes nothing and never ends when the type names a picture codec and there is no picture. */
const SOUND_ONLY_TYPE = MIME_TYPE.split(';')[0];

/** The longer side of the recorded picture; its shape is that of the first picture there is. */
const LONG_SIDE = 1280;
/** So long the start waits for that first picture's shape. */
const SHAPE_WAIT_MS = 1000;
/** So long a camera that came back is waited for before its picture is taken as it is. */
const FRESH_WAIT_MS = 1000;
/** Pictures per second where the page has to draw them itself. */
const DRAWN_FPS = 25;
/** How often a standing picture is sent again and the line looked at, where the frames come by themselves. */
const LOOK_MS = 250;

type Processor = { readable: ReadableStream<VideoFrame> };
type Generator = MediaStreamTrack & { writable: WritableStream<VideoFrame> };
const breakout = globalThis as {
  MediaStreamTrackProcessor?: new (init: { track: MediaStreamTrack }) => Processor;
  MediaStreamTrackGenerator?: new (init: { kind: 'video' }) => Generator;
};

/** The track whose picture the call window shows now — a camera that is off is mute. */
export function livePicture(stream: MediaStream | null): MediaStreamTrack | null {
  return stream?.getVideoTracks().find((t) => t.readyState === 'live' && !t.muted) ?? null;
}

/** An unseen player for one track; it stands in the page because WebKit decodes nothing outside it. */
function unseenView(track: MediaStreamTrack): HTMLVideoElement {
  const view = document.createElement('video');
  view.muted = true;
  view.playsInline = true;
  view.setAttribute('aria-hidden', 'true');
  view.style.cssText = 'position:fixed;top:0;left:0;width:1px;height:1px;opacity:0;pointer-events:none';
  document.body.appendChild(view);
  view.srcObject = new MediaStream([track]);
  void view.play().catch(() => { /* taken away again */ });
  return view;
}

function dropView(view: HTMLVideoElement | null): void {
  if (!view) return;
  view.srcObject = null;
  view.remove();
}

/** Width and height of the recorded picture, in the shape of what is seen now. */
async function shapeOf(track: MediaStreamTrack | null): Promise<[number, number]> {
  let [w, h] = [16, 9];
  if (track) {
    const view = unseenView(track);
    for (const end = Date.now() + SHAPE_WAIT_MS; view.videoWidth <= 2 && Date.now() < end;) await new Promise((r) => setTimeout(r, 50));
    if (view.videoWidth > 2) [w, h] = [view.videoWidth, view.videoHeight];
    dropView(view);
  }
  const scale = LONG_SIDE / Math.max(w, h);
  const even = (n: number) => Math.max(2, Math.round((n * scale) / 2) * 2);
  return [even(w), even(h)];
}

/** A picture track of our own that shows whatever `shown` names at the moment. */
function drawnTrack(width: number, height: number, shown: () => MediaStreamTrack | null): { track: MediaStreamTrack; stop: () => void } {
  const { MediaStreamTrackProcessor: ProcessorCtor, MediaStreamTrackGenerator: GeneratorCtor } = breakout;
  // Chromium hands over the frames themselves, so the recording goes on while the page is hidden.
  const frames = !!ProcessorCtor && !!GeneratorCtor && typeof VideoFrame === 'function' && typeof OffscreenCanvas === 'function';
  const canvas = frames ? new OffscreenCanvas(width, height) : Object.assign(document.createElement('canvas'), { width, height });
  const g = canvas.getContext('2d', { alpha: false }) as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;

  let track: MediaStreamTrack;
  let send = () => { /* the canvas's own stream sees every drawing */ };
  let closeOutput = () => { /* nothing open */ };
  if (frames) {
    const generator = new GeneratorCtor!({ kind: 'video' });
    const writer = generator.writable.getWriter();
    const startedAt = performance.now();
    send = () => {
      const frame = new VideoFrame(canvas, { timestamp: Math.round((performance.now() - startedAt) * 1000) });
      writer.write(frame).catch(() => { /* the track has ended */ }).finally(() => frame.close());
    };
    closeOutput = () => { void writer.close().catch(() => { /* already closed */ }); };
    track = generator;
  } else {
    track = (canvas as HTMLCanvasElement).captureStream(DRAWN_FPS).getVideoTracks()[0];
  }

  let sentAt = 0;
  const paint = (picture: CanvasImageSource | null, w = 0, h = 0) => {
    if (!g) return;
    g.fillStyle = '#000';
    g.fillRect(0, 0, width, height);
    if (picture && w > 0 && h > 0) {
      const scale = Math.min(width / w, height / h);
      g.drawImage(picture, (width - w * scale) / 2, (height - h * scale) / 2, w * scale, h * scale);
    }
    sentAt = performance.now();
    send();
  };

  let now: MediaStreamTrack | null = null;
  let reader: ReadableStreamDefaultReader<VideoFrame> | null = null;
  let view: HTMLVideoElement | null = null;
  // 7069d: Firefox first shows a new view the last picture from before the camera went off.
  const leftAt = new WeakMap<MediaStreamTrack, number>();
  let freshFrom = 0;
  const waitForFresh = (v: HTMLVideoElement, left: number) => {
    freshFrom = performance.now() + FRESH_WAIT_MS;
    const shown = (_: number, frame: VideoFrameCallbackMetadata) => {
      if (view !== v) return;
      if (frame.receiveTime !== undefined && frame.receiveTime <= left) v.requestVideoFrameCallback(shown);
      else freshFrom = 0;
    };
    v.requestVideoFrameCallback(shown);
  };
  const letGo = () => {
    if (now) leftAt.set(now, performance.now());
    freshFrom = 0;
    void reader?.cancel().catch(() => { /* its track has ended */ });
    reader = null;
    dropView(view);
    view = null;
  };
  const readFrames = async (from: ReadableStreamDefaultReader<VideoFrame>) => {
    try {
      for (;;) {
        const { value, done } = await from.read();
        if (done) return;
        if (reader === from) paint(value, value.displayWidth, value.displayHeight);
        value.close();
      }
    } catch { /* its track has ended — the next look finds another or none */ }
  };
  const look = () => {
    const track = shown();
    if (track !== now) {
      letGo();
      now = track;
      paint(null);
      if (track && frames) {
        reader = new ProcessorCtor!({ track }).readable.getReader();
        void readFrames(reader);
      } else if (track) {
        view = unseenView(track);
        const left = leftAt.get(track);
        if (left !== undefined && 'requestVideoFrameCallback' in view) waitForFresh(view, left);
      }
    } else if (view) {
      if (view.videoWidth > 2 && performance.now() >= freshFrom) paint(view, view.videoWidth, view.videoHeight);
    } else if (performance.now() - sentAt >= LOOK_MS) {
      if (frames) send(); else paint(null);
    }
  };
  paint(null);
  look();
  const timer = setInterval(look, frames ? LOOK_MS : 1000 / DRAWN_FPS);

  return {
    track,
    stop: () => {
      clearInterval(timer);
      letGo();
      closeOutput();
      track.stop();
    },
  };
}

export interface CallRecorder {
  /** The other side's stream as it is now — on every change of it. */
  follow: (remote: MediaStream | null) => void;
  /** Ends the recording; null when nothing was recorded yet. */
  stop: () => Promise<Blob | null>;
}

/**
 * Starts recording; `withPicture`: the file gets a picture, also when there is none yet.
 * `onFail`: it could not start or ended by itself — the caller still calls `stop`.
 */
export function recordCall(local: MediaStream | null, remote: MediaStream | null, withPicture: boolean, onFail?: () => void): CallRecorder {
  const ctx = new AudioContext();
  const mix = ctx.createMediaStreamDestination();
  if (local?.getAudioTracks().length) ctx.createMediaStreamSource(local).connect(mix);

  let current = remote;
  let voice: MediaStreamTrack | null = null;
  let source: MediaStreamAudioSourceNode | null = null;
  const follow = (stream: MediaStream | null) => {
    current = stream;
    const next = stream?.getAudioTracks()[0] ?? null;
    if (!next || next === voice) return;
    source?.disconnect();
    voice = next;
    source = ctx.createMediaStreamSource(new MediaStream([next]));
    source.connect(mix);
  };
  follow(remote);

  const type = withPicture ? MIME_TYPE : SOUND_ONLY_TYPE;
  const chunks: Blob[] = [];
  let recorder: MediaRecorder | null = null;
  let picture: ReturnType<typeof drawnTrack> | null = null;
  let stopped = false;
  let startedAt = 0;
  let endedAt = 0;
  const failed = () => { if (!stopped) onFail?.(); };
  const started = (async () => {
    const shape = withPicture ? await shapeOf(livePicture(current)) : null;
    if (stopped) return;
    if (shape) picture = drawnTrack(shape[0], shape[1], () => livePicture(current));
    recorder = new MediaRecorder(new MediaStream([...mix.stream.getAudioTracks(), ...(picture ? [picture.track] : [])]), { mimeType: type });
    recorder.ondataavailable = (e) => { if (e.data.size > 0) chunks.push(e.data); };
    recorder.onerror = failed;
    // It can end by itself: the length counts to here, not to the later `stop`.
    recorder.onstop = () => { endedAt = performance.now(); failed(); };
    recorder.start(1000);
    startedAt = performance.now();
  })();
  started.catch(failed);

  return {
    follow,
    stop: async () => {
      stopped = true;
      try {
        await started;
        const r = recorder;
        if (r && r.state !== 'inactive') {
          endedAt = performance.now();
          await new Promise<void>((done) => { r.onstop = () => done(); r.stop(); });
        }
      } finally {
        picture?.stop();
        void ctx.close();
      }
      if (!chunks.length) return null;
      const file = new Blob(chunks, { type });
      return type.includes('mp4') ? mendedMp4(file, (endedAt - startedAt) / 1000) : file;
    },
  };
}

/** The ending of the file's name. */
export const RECORDING_EXTENSION = MIME_TYPE.includes('webm') ? 'webm' : 'mp4';
