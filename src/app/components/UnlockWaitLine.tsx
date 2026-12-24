import { useEffect, useState } from "react";
import { useTranslation } from "@/i18n/react";
import { unlockWaitMs } from "@/app/auth/app-lock";

/** The spoken sentence changes only in these steps. */
const SPOKEN_STEP_S = 30;

const secondsLeft = () => Math.ceil(unlockWaitMs() / 1000);

/**
 * 6582 — the seconds left of the app lock's brake (2.8.2), 0 when none stands.
 * Read from the lock itself, never counted here: a lock screen opened again
 * within the wait goes on where the brake is. `tries` asks anew after an
 * attempt, which can start or lengthen the wait.
 */
export function useUnlockWait(tries: number): number {
  const [left, setLeft] = useState(secondsLeft);
  useEffect(() => {
    setLeft(secondsLeft());
    if (secondsLeft() <= 0) return;
    const timer = setInterval(() => {
      const now = secondsLeft();
      setLeft(now);
      if (now <= 0) clearInterval(timer);
    }, 1000);
    return () => clearInterval(timer);
  }, [tries]);
  return left;
}

/**
 * „Zu viele falsche Versuche. Versuch es in <n> Sekunden wieder.", counting
 * down. It stands inside an `InlineError`, whose region reads out every change:
 * the ticking sentence is therefore for the eye only, and the spoken one says
 * the wait rounded up. `tries` as its key says it again after each attempt.
 */
export default function UnlockWaitLine({ seconds, tries }: { seconds: number; tries: number }) {
  const { t } = useTranslation();
  return (
    <>
      <span aria-hidden="true" data-unlock-wait={seconds}>
        {t("appLock.tooManyAttempts", { count: seconds })}
      </span>
      <span key={tries} className="sr-only">
        {t("appLock.tooManyAttempts", { count: Math.ceil(seconds / SPOKEN_STEP_S) * SPOKEN_STEP_S })}
      </span>
    </>
  );
}
