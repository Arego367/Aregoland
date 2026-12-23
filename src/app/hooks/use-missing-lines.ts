import { useEffect, useMemo, useRef, useState } from 'react';
import type { SpaceCallParticipant } from '@/app/lib/space-call-manager';

/** Joining takes 1 to 3 s: nothing is said about those (Aras Q1918). */
const MISSING_AFTER_MS = 5_000;

/**
 * 6818: whom this device has had no line to for five seconds without a break,
 * until it stands (`SpaceCallParticipant.line`; not set over the video server).
 * `announced` is for the screen reader: whoever joined that list last. It stays
 * as it is until nobody of them is missing any more, so nobody is said twice.
 */
export function useMissingLines(participants: readonly SpaceCallParticipant[]): { missing: ReadonlySet<string>; announced: readonly string[] } {
  const without = participants.filter((p) => p.line && p.line !== 'connected').map((p) => p.deviceId);
  const key = JSON.stringify(without);
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const [late, setLate] = useState<readonly string[]>([]);
  const [announced, setAnnounced] = useState<readonly string[]>([]);

  useEffect(() => {
    const now = new Set<string>(JSON.parse(key));
    // A timer may serve several people: it asks at its end who still waits for it.
    for (const id of [...timers.current.keys()]) if (!now.has(id)) timers.current.delete(id);
    const still = (ids: readonly string[]) => (ids.every((id) => now.has(id)) ? ids : ids.filter((id) => now.has(id)));
    setLate(still);
    setAnnounced((ids) => (ids.some((id) => now.has(id)) ? ids : []));
    const fresh = [...now].filter((id) => !timers.current.has(id));
    if (!fresh.length) return;
    const timer = setTimeout(() => {
      const due = fresh.filter((id) => timers.current.get(id) === timer);
      if (!due.length) return;
      setLate((ids) => [...ids, ...due]);
      setAnnounced(due);
    }, MISSING_AFTER_MS);
    fresh.forEach((id) => timers.current.set(id, timer));
  }, [key]);
  useEffect(() => {
    const all = timers.current;
    return () => { all.forEach((timer) => clearTimeout(timer)); all.clear(); };
  }, []);

  const missing = useMemo(() => {
    const now = new Set<string>(JSON.parse(key));
    return new Set(late.filter((id) => now.has(id)));
  }, [key, late]);
  return { missing, announced };
}
