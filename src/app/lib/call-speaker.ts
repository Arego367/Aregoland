/**
 * 6743 (card 6 6.25, card 11 11.12): who is talking in a house or group call.
 *
 * The mark „spricht gerade" follows the sound that really arrives: a live,
 * enabled track says nothing about that — a muted microphone keeps sending
 * silence on it. In the mesh the loudness comes from the receiver's own
 * statistics (the energy of the decoded sound between two looks), so no audio
 * graph runs beside the call; over the SFU it comes from LiveKit. Nothing is
 * stored or sent.
 */

/** From this loudness on (RMS, 0–1) somebody talks; noise-suppressed silence lies well below. */
export const SPEAKING_LEVEL = 0.01;
/** Between two looks at the loudness. */
export const SPEAKER_LOOK_MS = 300;
/** A pause between words: this long nobody quieter takes the mark over. */
export const SPEAKER_PAUSE_MS = 600;
/** This long after the last word the mark stays, then nobody carries it. */
export const SPEAKER_HOLD_MS = 1_200;
/** Two talk at once: the mark moves only to somebody this many times louder. */
const LOUDER_FACTOR = 2;

/** The sound a receiver decoded so far (its inbound-rtp report). */
export interface AudioEnergy {
  energy: number;
  /** Seconds of sound the energy was summed over. */
  duration: number;
}

/** The decoded sound so far out of a receiver's reports; null where the engine gives none. */
export function audioEnergyOf(reports: Iterable<Record<string, unknown>>): AudioEnergy | null {
  for (const r of reports) {
    if (r.type !== 'inbound-rtp' || r.kind !== 'audio') continue;
    if (typeof r.totalAudioEnergy === 'number' && typeof r.totalSamplesDuration === 'number') {
      return { energy: r.totalAudioEnergy, duration: r.totalSamplesDuration };
    }
  }
  return null;
}

/** The loudness (RMS, 0–1) between two looks; 0 on the first look and while no sound comes. */
export function loudnessBetween(before: AudioEnergy | undefined, now: AudioEnergy): number {
  if (!before) return 0;
  const duration = now.duration - before.duration;
  const energy = now.energy - before.energy;
  return duration > 0 && energy > 0 ? Math.min(1, Math.sqrt(energy / duration)) : 0;
}

export interface SpeakerMark {
  /** Who talks now, null while nobody does. */
  speakingId: string | null;
  /** Who talked last — keeps the big tile while everybody is silent. */
  lastId: string | null;
  /** When `speakingId` was last heard. */
  heardAt: number;
}

export const NOBODY_SPEAKS: SpeakerMark = { speakingId: null, lastId: null, heardAt: 0 };

/** The mark after a look: `levels` holds the loudness of everybody in the call. */
export function nextSpeaker(mark: SpeakerMark, levels: ReadonlyMap<string, number>, now: number): SpeakerMark {
  let loudest: string | null = null;
  let top = 0;
  for (const [id, level] of levels) {
    if (level >= SPEAKING_LEVEL && level > top) { loudest = id; top = level; }
  }
  const { speakingId } = mark;
  if (speakingId !== null && levels.has(speakingId)) {
    const own = levels.get(speakingId) ?? 0;
    if (own >= SPEAKING_LEVEL) {
      if (loudest === speakingId || top < own * LOUDER_FACTOR) return { ...mark, heardAt: now };
    } else {
      const silentFor = now - mark.heardAt;
      if (silentFor < SPEAKER_PAUSE_MS || (loudest === null && silentFor < SPEAKER_HOLD_MS)) return mark;
    }
  }
  return loudest !== null
    ? { speakingId: loudest, lastId: loudest, heardAt: now }
    : { ...mark, speakingId: null };
}
