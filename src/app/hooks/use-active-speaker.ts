/**
 * 6743: who talks in the running house or group call — looks at the loudness
 * of everybody while `running` and draws again only when the mark moves
 * (rule: `lib/call-speaker.ts`).
 */
import { useEffect, useRef, useState } from 'react';
import { NOBODY_SPEAKS, SPEAKER_LOOK_MS, nextSpeaker } from '@/app/lib/call-speaker';

/** A look that gets no answer (a line just closing) counts as „nobody heard" after this. */
const LOOK_TIMEOUT_MS = 2_000;

export function useActiveSpeaker(
  running: boolean,
  readLevels: () => Promise<ReadonlyMap<string, number>>,
): { speakingId: string | null; lastId: string | null } {
  const [shown, setShown] = useState<{ speakingId: string | null; lastId: string | null }>(NOBODY_SPEAKS);
  const readRef = useRef(readLevels);
  readRef.current = readLevels;

  useEffect(() => {
    if (!running) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let mark = NOBODY_SPEAKS;
    const look = async () => {
      let giveUp: ReturnType<typeof setTimeout> | undefined;
      const levels = await Promise.race([
        readRef.current().catch(() => new Map<string, number>()),
        new Promise<ReadonlyMap<string, number>>((r) => { giveUp = setTimeout(() => r(new Map()), LOOK_TIMEOUT_MS); }),
      ]);
      clearTimeout(giveUp);
      if (stopped) return;
      mark = nextSpeaker(mark, levels, Date.now());
      const { speakingId, lastId } = mark;
      setShown((s) => (s.speakingId === speakingId && s.lastId === lastId ? s : { speakingId, lastId }));
      timer = setTimeout(() => void look(), SPEAKER_LOOK_MS);
    };
    void look();
    return () => {
      stopped = true;
      clearTimeout(timer);
      setShown(NOBODY_SPEAKS);
    };
  }, [running]);

  return shown;
}
