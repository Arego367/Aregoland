import { useEffect, useState } from 'react';
import type { CameraProblem } from '@/app/lib/camera-problem';

/** Long enough to read the longest of the sentences; the call's controls hide sooner. */
const READ_MS = 8_000;

/**
 * 6809: whether the camera's reason is to be seen. It stands with the call's
 * controls, and long enough to be read when it is new or the call just got
 * active — then a tap on the call brings it back with them.
 */
export function useCameraProblemShown(problem: CameraProblem | null, callState: string, controlsShown: boolean): boolean {
  const [fresh, setFresh] = useState(false);
  useEffect(() => {
    if (!problem) return;
    setFresh(true);
    const timer = setTimeout(() => setFresh(false), READ_MS);
    return () => clearTimeout(timer);
  }, [problem, callState]);
  return fresh || controlsShown;
}
