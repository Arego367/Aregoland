/**
 * 6743: how loud the arriving sound of a call is, read from the track itself —
 * for the Linux app only. Its engine (WebKitGTK, GStreamer) decodes and plays
 * the sound, but its receiver reports carry no audio energy, no level and no
 * synchronization source (measured in WebKitGTK 2.52.6), so the speaking mark
 * never showed there. An analyser beside the playing element hears the same
 * sound; it is connected to nothing, so nothing plays twice. Everywhere else
 * the reports are used (`SpaceCallManager.participantAudioLevels`).
 */

/** The analyser's window: about 0.35 s, so no sound falls between two looks (`SPEAKER_LOOK_MS`). */
const WINDOW_SAMPLES = 16_384;

export interface HeardStream {
  deviceId: string;
  stream: MediaStream | null;
}

interface Tap {
  source: MediaStreamAudioSourceNode;
  analyser: AnalyserNode;
}

export class TrackLoudness {
  private ctx: AudioContext | null = null;
  private taps = new Map<MediaStreamTrack, Tap>();
  private readonly samples = new Float32Array(WINDOW_SAMPLES);

  /** The loudness (RMS, 0–1) of everybody over the last window; 0 for who sends no sound. */
  levels(heard: readonly HeardStream[]): Map<string, number> {
    const levels = new Map<string, number>();
    const present = new Set<MediaStreamTrack>();
    for (const { deviceId, stream } of heard) {
      let level = 0;
      for (const track of stream?.getAudioTracks() ?? []) {
        if (track.readyState !== 'live') continue;
        present.add(track);
        level = Math.max(level, this.loudnessOf(track));
      }
      levels.set(deviceId, level);
    }
    for (const [track, tap] of this.taps) {
      if (present.has(track)) continue;
      tap.source.disconnect();
      this.taps.delete(track);
    }
    return levels;
  }

  close(): void {
    for (const tap of this.taps.values()) tap.source.disconnect();
    this.taps.clear();
    void this.ctx?.close().catch(() => {});
    this.ctx = null;
  }

  private loudnessOf(track: MediaStreamTrack): number {
    try {
      const ctx = (this.ctx ??= new AudioContext());
      if (ctx.state !== 'running') void ctx.resume().catch(() => {});
      let tap = this.taps.get(track);
      if (!tap) {
        const analyser = ctx.createAnalyser();
        analyser.fftSize = WINDOW_SAMPLES;
        const source = ctx.createMediaStreamSource(new MediaStream([track]));
        source.connect(analyser);
        tap = { source, analyser };
        this.taps.set(track, tap);
      }
      tap.analyser.getFloatTimeDomainData(this.samples);
      let sum = 0;
      for (const v of this.samples) sum += v * v;
      return Math.min(1, Math.sqrt(sum / WINDOW_SAMPLES));
    } catch {
      return 0; // no audio graph: no mark rather than a wrong one
    }
  }
}
