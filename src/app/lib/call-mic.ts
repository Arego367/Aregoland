/**
 * The microphone watch of a running call — one for the 1:1 call
 * (`call-manager.ts`) and the house and group call (`space-call-manager.ts`).
 *
 * 5204/5219: the system may take the microphone of a running call. The iPhone
 * shell must report every VoIP push to CallKit, also a late one for a call the
 * page already took; the report interrupts the audio session and WebKit leaves
 * the capture track muted — the call stands, the others hear nothing. 6062: iOS
 * may also END the capture. A track that goes muted (or ends) while the page is
 * visible and stays so for the core's grace is replaced by a fresh one, at most
 * the core's number of times per call (card App part `callmic`, `call_mic.rs`).
 * An ended track brings no further event, so a refused fresh microphone is
 * asked for again after the grace while tries remain. Our own stop() fires no
 * `ended`, and a track we replaced is no longer the stream's.
 *
 * 6831: what the person must know about it is `loss`: being fetched again, or
 * gone for good and why. The call window shows it and `retry` is its button's tap.
 */
import { queryCard, CoreCard } from '@/app/lib/core/app-core';
import { logCallDiag } from '@/app/lib/call-diagnostics';
import { cameraProblemOf, type CameraProblem } from '@/app/lib/camera-problem';
import type { MediaStreamManager } from '@/app/lib/media-stream-manager';

export type MicProblem = Exclude<CameraProblem, 'notSwitched'>;
/** `null` in the watch: the microphone runs. */
export type MicLoss = 'fetching' | MicProblem;

/** The sentence the call window shows for it. */
export const MIC_PROBLEM_TEXT: Record<MicProblem, string> = {
  missing: 'call.micMissing',
  refused: 'call.micRefused',
  failed: 'call.micFailed',
};

export function micAsk<T>(q: string, a: Record<string, unknown>): T {
  return queryCard<T>(CoreCard.App, { callmic: { q, a: JSON.stringify(a) } });
}

export interface CallMicHost {
  media: Pick<MediaStreamManager, 'getStream' | 'micAgain'>;
  /** The call's state; `idle` and `ended` watch nothing. */
  state(): string;
  /** Puts the fresh track on the call's lines in place of the old one and tells the window. */
  swap(track: MediaStreamTrack, old: MediaStreamTrack | undefined): Promise<void>;
  /** `loss` changed. */
  changed(loss: MicLoss | null): void;
  /** The call's name in the diagnostics. */
  name: string;
}

export class CallMic {
  private round = 0;
  private tries = 0;
  private taking = false;
  /** Why the last try failed. */
  private why: MicProblem = 'failed';
  private now: MicLoss | null = null;

  constructor(private readonly host: CallMicHost) {}

  get loss(): MicLoss | null { return this.now; }

  /** A call begins with this microphone. */
  start(track: MediaStreamTrack | undefined): void {
    this.stop();
    this.watch(track, this.round);
  }

  /** The call is over: whatever still runs for it does nothing any more. */
  stop(): void {
    this.round += 1;
    this.tries = 0;
    this.taking = false;
    this.why = 'failed';
    this.tell(null);
  }

  /** The person's tap: a microphone gone for good is asked for once more. Answers whether it is. */
  retry(): boolean {
    if (this.now === null || this.now === 'fetching' || this.taking) return false;
    void this.take(this.current(), this.round, true);
    return true;
  }

  private current(): MediaStreamTrack | undefined {
    return this.host.media.getStream()?.getAudioTracks()[0];
  }

  private tell(loss: MicLoss | null): void {
    if (this.now === loss) return;
    this.now = loss;
    this.host.changed(loss);
  }

  private watch(track: MediaStreamTrack | undefined, round: number): void {
    // A stand-in track without events (the call smokes' fakes) has nothing to watch.
    if (!track || typeof track.addEventListener !== 'function') return;
    const look = () => this.look(track, round);
    track.addEventListener('mute', look);
    track.addEventListener('ended', look);
    track.addEventListener('unmute', () => {
      // The system gave it back by itself.
      if (this.round === round && !this.taking && this.current() === track && track.readyState === 'live') this.tell(null);
    });
    if (track.muted || track.readyState === 'ended') look();
  }

  /** After the grace, asks the core whether this lost microphone is replaced now. */
  private look(track: MediaStreamTrack, round: number): void {
    setTimeout(() => {
      const way = micAsk<string>('look', {
        sameCall: this.round === round, state: this.host.state(), muted: track.muted, ready: track.readyState,
        current: this.current() === track,
        hidden: typeof document !== 'undefined' && document.visibilityState !== 'visible',
      });
      if (way === 'stop') return;
      if (way === 'waitVisible') {
        // A hidden page may lose the microphone by rule; it is looked at again on return.
        const back = () => { document.removeEventListener('visibilitychange', back); this.look(track, round); };
        document.addEventListener('visibilitychange', back);
        return;
      }
      void this.take(track, round, false);
    }, micAsk<number>('graceMs', {}));
  }

  private mayAgain(): boolean { return micAsk<boolean>('again', { tries: this.tries }); }

  private async take(old: MediaStreamTrack | undefined, round: number, byTap: boolean): Promise<void> {
    if (this.taking) return;
    if (!byTap) {
      if (!this.mayAgain()) { this.tell(this.why); return; }
      this.tries += 1;
    }
    this.taking = true;
    this.tell('fetching');
    let track: MediaStreamTrack;
    try {
      track = await this.host.media.micAgain();
    } catch (err) {
      if (this.round !== round) return;
      this.taking = false;
      logCallDiag(`${this.host.name} Mikrofon neu geholt: nein`, `${err instanceof Error || err instanceof DOMException ? err.name : String(err)}${byTap ? ' (Tipp)' : ''}`);
      this.why = cameraProblemOf(err) as MicProblem;
      if (byTap || !old || !this.mayAgain()) this.tell(this.why);
      else this.look(old, round);
      return;
    }
    if (this.round !== round) return;
    // A microphone the person brought back starts its tries anew.
    if (byTap) this.tries = 0;
    this.why = 'failed';
    logCallDiag(`${this.host.name} Mikrofon neu geholt`, `${byTap ? 'Tipp' : `versuch=${this.tries}`}${track.muted ? ' noch-stumm' : ''}`);
    await this.host.swap(track, old);
    if (this.round !== round) return;
    this.taking = false;
    // Still muted: `watch` looks at it again after the grace.
    if (!track.muted && track.readyState === 'live') this.tell(null);
    this.watch(track, round);
  }
}
