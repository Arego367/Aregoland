/**
 * The phase of a read the device itself runs (4433ae, card 0 App Module
 * 0.1.116 „When it comes and goes", „Deadline: 10 s").
 *
 * `idle`  — nothing to show between: the read is done, or it began less than
 *           {@link READ_GREY_AFTER_MS} ago (a fast read shows nothing, then the list);
 * `grey`  — still reading after 150 ms: the grey placeholder stands;
 * `late`  — still reading after {@link READ_LATE_AFTER_MS}: the notice replaces it.
 * When the read ends the phase is `idle` in the same render — a hard swap.
 */
import { useEffect, useState } from "react";

export const READ_GREY_AFTER_MS = 150;
export const READ_LATE_AFTER_MS = 10_000;

export type ReadPhase = "idle" | "grey" | "late";

export function useReadPhase(reading: boolean): ReadPhase {
  const [phase, setPhase] = useState<ReadPhase>("idle");
  useEffect(() => {
    if (!reading) { setPhase("idle"); return; }
    const grey = setTimeout(() => setPhase("grey"), READ_GREY_AFTER_MS);
    const late = setTimeout(() => setPhase("late"), READ_LATE_AFTER_MS);
    return () => { clearTimeout(grey); clearTimeout(late); setPhase("idle"); };
  }, [reading]);
  return reading ? phase : "idle";
}
