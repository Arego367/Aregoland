/**
 * 3510ab: a counter that moves whenever the device acting for the founder may
 * have changed — one of my own devices came or went (device-sync mesh), or the
 * main-device election moved. Effects that run a founder duty only on the
 * acting device (`actsForFounder`) list it in their dependencies, so the next
 * device takes over by itself when the main one goes, and gives back when it
 * returns.
 */
import { useEffect, useState } from "react";
import { FOUNDER_ACTING_EVENTS } from "@/app/lib/founder-acting";

export function useFounderActingTick(): number {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const bump = () => setTick((t) => t + 1);
    for (const ev of FOUNDER_ACTING_EVENTS) window.addEventListener(ev, bump);
    return () => { for (const ev of FOUNDER_ACTING_EVENTS) window.removeEventListener(ev, bump); };
  }, []);
  return tick;
}
