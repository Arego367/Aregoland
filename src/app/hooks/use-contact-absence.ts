import { useEffect, useState } from "react";
import { todayLocal } from "@/app/lib/calendar-grid";
import { SHARED_PROFILES_CHANGED_EVENT } from "@/app/lib/shared-contact-profiles";
import { shownAbsenceOf, shownAbsencesOf } from "@/app/lib/contact-absence-store";
import type { ShownAbsence } from "@/app/lib/contact-absence";

/**
 * 1827: a contact's absence as it shows today — re-read when a shared profile
 * changes and when the app comes back to the front (a new day may have begun:
 * the absence starts and ends by the calendar, not by a write).
 */
export function useContactAbsence(deviceId: string | null | undefined): { shown: ShownAbsence | null; today: string } {
  const [state, setState] = useState(() => {
    const today = todayLocal();
    return { shown: deviceId ? shownAbsenceOf(deviceId, today) : null, today };
  });
  useEffect(() => {
    const read = () => {
      const today = todayLocal();
      setState({ shown: deviceId ? shownAbsenceOf(deviceId, today) : null, today });
    };
    read();
    const onVisible = () => { if (document.visibilityState === "visible") read(); };
    window.addEventListener(SHARED_PROFILES_CHANGED_EVENT, read);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.removeEventListener(SHARED_PROFILES_CHANGED_EVENT, read);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [deviceId]);
  return state;
}

/** The same for many contacts at once (Menschen list): id → shown absence. */
export function useContactAbsences(deviceIds: readonly string[]): Map<string, ShownAbsence> {
  const key = [...deviceIds].sort().join(",");
  const [map, setMap] = useState<Map<string, ShownAbsence>>(() => new Map());
  useEffect(() => {
    const ids = key ? key.split(",") : [];
    const read = () => setMap(shownAbsencesOf(ids, todayLocal()));
    read();
    const onVisible = () => { if (document.visibilityState === "visible") read(); };
    window.addEventListener(SHARED_PROFILES_CHANGED_EVENT, read);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.removeEventListener(SHARED_PROFILES_CHANGED_EVENT, read);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [key]);
  return map;
}
