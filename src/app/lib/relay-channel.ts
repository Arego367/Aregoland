/**
 * 3425 — the live chat relay for a 1:1 line without WebRTC.
 *
 * THE FINDING (3424). The Linux shell on Ubuntu's WebKitGTK has no
 * `RTCPeerConnection` at all; a browser can have WebRTC switched off. Such a
 * device never gets a data channel, and its 1:1 line stayed „waiting" for
 * ever — `startWebRTC` ended in a ReferenceError nobody caught.
 *
 * THE WAY (ceo 3424c, option A). The frames that would have gone over the data
 * channel go over the signaling WebSocket instead, as `chat_relay` frames in
 * the pair room — the same blind live path the call signals already take
 * (`call_relay`, card 4.67). Every frame is sealed by the pair's Signal session
 * BEFORE it reaches this class; the server only hands it to the other side's
 * online lines, or drops it and says so (`chat_relay_result`). It stores
 * nothing. Card 4.126.
 *
 * THIS CLASS stands in for the `RTCDataChannel` of a {@link P2PManager} line:
 * `send`, `readyState`, `bufferedAmount`, `onopen`/`onclose`/`onmessage`,
 * `close`, `binaryType`. So every send path and the one receiving handler
 * (`bindChannel`) stay as they are — the line only has another way out.
 *
 * What it holds is transport memory, like a data channel's send buffer: the
 * frames waiting for their turn (it paces itself below the server's per-line
 * bound) and the frames the server has not answered yet. Nothing is written
 * anywhere. A frame the server could not hand over because the other side is
 * gone closes the line — the sender's queue keeps the message and resends it
 * once the line is back, exactly as after a lost data channel.
 *
 * A frame above {@link RELAY_FRAME_MAX_CHARS} is refused at `send` (it throws,
 * the caller reports „not sent" and the entry stays parked). Files go in their
 * usual chunks up to {@link RELAY_FILE_MAX_BYTES}; a larger one is refused
 * before it starts (`P2PManager.relayRefusesFile`, 3425 step c).
 */

import { bytesToBase64 } from '@/app/lib/wire-frame';

/** The payload that says „this side runs the line over the relay" — carries nothing else. */
export const RELAY_HELLO = 'h1';
/** A text frame (the legacy wire format of `encryptForRelay`). */
const TEXT_PREFIX = 's';
/** A compact binary frame (card 0.70), as base64. */
const BINARY_PREFIX = 'b';

/**
 * The largest payload this side puts into one relay frame. The server refuses
 * a whole frame above 64 KiB (`CHAT_RELAY_FRAME_MAX`); the envelope (type,
 * room, ack) takes well under 256 characters of the rest.
 */
export const RELAY_FRAME_MAX_CHARS = 64 * 1024 - 1024;

/**
 * 3425 (step c): the largest file that goes over a relay line. Files travel in
 * the chunks they always had (14,000 base64 characters → a relay frame of about
 * 14.5 KiB compact, 19 KiB in the text format — far below the frame bound).
 * MEASURED through the real signaling server with this class pacing: 1 MiB of
 * file took 12.8 s compact and 17.6 s in the text format (80 / 58 KiB/s of
 * file, 107–111 KiB/s on the wire), 100 of 100 frames handed over, no
 * `rate_limit`. 5 MiB is therefore at most about a minute and a half per file
 * and one line's share of the server stays at about 110 KiB/s for that time.
 * A larger file is refused before its first byte; the sender sees it as not
 * delivered (card 4.126).
 */
export const RELAY_FILE_MAX_BYTES = 5 * 1024 * 1024;

/**
 * The pace, below the server's per-line buckets (60 frames at once, then 20 a
 * second; 256 KiB at once, then 128 KiB a second) — so a burst of resends after
 * a reconnect waits here instead of being cut there.
 */
const FRAMES_BURST = 40;
const FRAMES_PER_SECOND = 15;
const BYTES_BURST = 192 * 1024;
const BYTES_PER_SECOND = 96 * 1024;
/** What may wait here at most; a send beyond it throws like a full channel. */
const QUEUE_MAX_CHARS = 4 * 1024 * 1024;
/** An unanswered frame is forgotten after this (an older server never answers). */
const ANSWER_WAIT_MS = 15_000;
/** After `rate_limit`/`busy` the frame goes again after this pause. */
const RETRY_PAUSE_MS = 1_000;

type RelayFrame = string | ArrayBuffer | ArrayBufferView;

function toBytes(data: ArrayBuffer | ArrayBufferView): Uint8Array {
  if (data instanceof Uint8Array) return data;
  if (ArrayBuffer.isView(data)) return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  return new Uint8Array(data);
}

/** A frame as the relay carries it — a string with its kind in front. */
export function encodeRelayPayload(data: RelayFrame): string {
  if (typeof data === 'string') return TEXT_PREFIX + data;
  return BINARY_PREFIX + bytesToBase64(toBytes(data));
}

/**
 * The frame back, as the data channel would have handed it over (a string, or
 * an ArrayBuffer for `binaryType = 'arraybuffer'`). `null` for the hello and
 * anything malformed.
 */
export function decodeRelayPayload(payload: string): string | ArrayBuffer | null {
  if (payload.startsWith(TEXT_PREFIX)) return payload.slice(1);
  if (payload.startsWith(BINARY_PREFIX)) {
    try {
      const bin = atob(payload.slice(1));
      const out = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
      return out.buffer;
    } catch {
      return null;
    }
  }
  return null;
}

let webrtcCache: boolean | null = null;

/**
 * Can this runtime open a WebRTC line at all? `RTCPeerConnection` missing (the
 * Linux shell, a browser with WebRTC off) → no. A constructor that exists but
 * throws is learned at the first real start: `startWebRTC` catches it and
 * calls {@link noteWebrtcUnavailable} (a peer line is built only in the
 * modules the lint rule 2148j allows, not here).
 */
export function webrtcAvailable(): boolean {
  if (webrtcCache !== null) return webrtcCache;
  return typeof RTCPeerConnection !== 'undefined';
}

/** `new RTCPeerConnection` threw on a real start — this runtime has no WebRTC. */
export function noteWebrtcUnavailable(): void {
  webrtcCache = false;
}

/** Test seam: set what {@link webrtcAvailable} answers (`null` = ask again). */
export function setWebrtcAvailableForTest(value: boolean | null): void {
  webrtcCache = value;
}

/** What the server answered to one relay frame. */
export interface RelayAnswer {
  handedOver?: unknown;
  reason?: unknown;
  ack?: unknown;
}

/** Sends one relay frame over the pair room; `false` when the line is not open. */
export type RelaySend = (payload: string, ack: string) => boolean;

interface Outgoing {
  payload: string;
  ack: string;
  sentAt: number;
}

/**
 * The data-channel stand-in of one relay line. See the head of this file.
 */
export class RelayChannel {
  readonly label = 'relay';
  binaryType: BinaryType = 'arraybuffer';
  readyState: RTCDataChannelState = 'connecting';
  onopen: (() => void) | null = null;
  onclose: (() => void) | null = null;
  onmessage: ((ev: { data: string | ArrayBuffer }) => void) | null = null;

  private queue: Outgoing[] = [];
  private queuedChars = 0;
  private unanswered = new Map<string, Outgoing>();
  private seq = 0;
  private frames = FRAMES_BURST;
  private bytes = BYTES_BURST;
  private refilledAt = Date.now();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private pausedUntil = 0;

  constructor(private readonly out: RelaySend, private readonly now: () => number = Date.now) {
    this.refilledAt = now();
  }

  /** Bytes waiting here — what the send paths read as the channel's buffer. */
  get bufferedAmount(): number {
    return this.queuedChars;
  }

  /** The line stands: tell the handlers, as a data channel's `open` does. */
  open(): void {
    if (this.readyState !== 'connecting') return;
    this.readyState = 'open';
    this.onopen?.();
  }

  send(data: RelayFrame): void {
    if (this.readyState !== 'open') throw new Error('relay line not open');
    const payload = encodeRelayPayload(data);
    if (payload.length > RELAY_FRAME_MAX_CHARS) throw new Error('relay frame too large');
    if (this.queuedChars + payload.length > QUEUE_MAX_CHARS) throw new Error('relay queue full');
    this.queue.push({ payload, ack: `r${++this.seq}`, sentAt: 0 });
    this.queuedChars += payload.length;
    this.pump();
  }

  /** A relayed frame from the other side — into the same handler as the data channel's. */
  receive(data: string | ArrayBuffer): void {
    if (this.readyState !== 'open') return;
    this.onmessage?.({ data });
  }

  /**
   * The server's answer to one of our frames. `no_peer` closes the line: the
   * other side is not there, and what was not handed over waits in the
   * sender's queue for the next line, as after a lost data channel.
   */
  settle(answer: RelayAnswer): void {
    const ack = typeof answer.ack === 'string' ? answer.ack : null;
    const frame = ack ? this.unanswered.get(ack) : undefined;
    if (!frame) return;
    this.unanswered.delete(frame.ack);
    if (answer.handedOver === true) return;
    if (answer.reason === 'rate_limit' || answer.reason === 'busy') {
      // Back to the front, after a pause: the server held nothing of it.
      this.queue.unshift(frame);
      this.queuedChars += frame.payload.length;
      this.pausedUntil = this.now() + RETRY_PAUSE_MS;
      this.pump();
      return;
    }
    if (answer.reason === 'no_peer') this.shut(true);
    // `too_large`/`bad_frame`/`not_pair_room`: this frame cannot go — dropped,
    // its entry stays parked at the sender.
  }

  close(): void {
    this.shut(true);
  }

  private shut(notify: boolean): void {
    if (this.readyState === 'closed') return;
    const wasOpen = this.readyState === 'open';
    this.readyState = 'closed';
    this.queue = [];
    this.queuedChars = 0;
    this.unanswered.clear();
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    // Asynchronous, as a data channel's `close` event: whoever closes it has
    // already let go of it by then.
    if (notify && wasOpen) setTimeout(() => this.onclose?.(), 0);
  }

  private refill(t: number): void {
    const secs = (t - this.refilledAt) / 1000;
    if (secs <= 0) return;
    this.frames = Math.min(FRAMES_BURST, this.frames + secs * FRAMES_PER_SECOND);
    this.bytes = Math.min(BYTES_BURST, this.bytes + secs * BYTES_PER_SECOND);
    this.refilledAt = t;
  }

  private pump(): void {
    if (this.timer || this.readyState !== 'open') return;
    const t = this.now();
    for (const [ack, f] of this.unanswered) {
      if (t - f.sentAt > ANSWER_WAIT_MS) this.unanswered.delete(ack);
    }
    if (t < this.pausedUntil) { this.schedule(this.pausedUntil - t); return; }
    this.refill(t);
    while (this.queue.length > 0) {
      const next = this.queue[0];
      if (this.frames < 1 || this.bytes < next.payload.length) {
        const waitFrames = this.frames < 1 ? ((1 - this.frames) / FRAMES_PER_SECOND) * 1000 : 0;
        const waitBytes = this.bytes < next.payload.length ? ((next.payload.length - this.bytes) / BYTES_PER_SECOND) * 1000 : 0;
        this.schedule(Math.max(waitFrames, waitBytes, 10));
        return;
      }
      this.queue.shift();
      this.queuedChars -= next.payload.length;
      this.frames -= 1;
      this.bytes -= next.payload.length;
      next.sentAt = t;
      if (!this.out(next.payload, next.ack)) {
        // The signaling line itself is down: the relay line is gone with it.
        this.shut(true);
        return;
      }
      this.unanswered.set(next.ack, next);
    }
  }

  private schedule(ms: number): void {
    this.timer = setTimeout(() => { this.timer = null; this.pump(); }, Math.ceil(ms));
    (this.timer as unknown as { unref?: () => void }).unref?.();
  }
}
