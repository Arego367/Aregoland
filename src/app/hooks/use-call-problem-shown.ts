import { useEffect, useState } from 'react';

/** Long enough to read the longest of the sentences; the call's controls hide sooner. */
const READ_MS = 8_000;

/**
 * 6809/6831: whether the reason of the camera or the screen share is to be seen. It stands with the call's
 * controls, and long enough to be read when it is new or the call just got
 * active — then a tap on the call brings it back with them.
 */
export function useCallProblemShown(problem: string | null, callState: string, controlsShown: boolean): { shown: boolean; fresh: boolean } {
  const [fresh, setFresh] = useState(false);
  useEffect(() => {
    if (!problem) return;
    setFresh(true);
    const timer = setTimeout(() => setFresh(false), READ_MS);
    return () => clearTimeout(timer);
  }, [problem, callState]);
  return { shown: fresh || controlsShown, fresh };
}
