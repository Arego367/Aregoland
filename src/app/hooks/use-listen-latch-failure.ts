import { useEffect, useState } from "react";
import {
  isListenLatchArmed,
  isListening,
  listenLatchArmedAt,
  listenLatchFailure,
  LISTEN_LATCH_OPEN_EVENT,
  LISTEN_LATCH_WATCH_MS,
  LISTEN_SETUP_FAILED_EVENT,
  type ListenLatchFailure,
} from "@/app/lib/listen-latch";

/**
 * `listenLatchFailure()` as React state: re-renders when the latch opens, when
 * the setup reports a failure, and when the watch time runs out (1966z). For
 * every place that shows a reason which depends on it — the notice itself, and
 * texts that would otherwise call a device „not reachable".
 */
export function useListenLatchFailure(): ListenLatchFailure | null {
  const [failure, setFailure] = useState(() => listenLatchFailure());

  useEffect(() => {
    if (!isListenLatchArmed() || isListening()) return;
    const update = () => setFailure(listenLatchFailure());
    window.addEventListener(LISTEN_LATCH_OPEN_EVENT, update);
    window.addEventListener(LISTEN_SETUP_FAILED_EVENT, update);
    const since = listenLatchArmedAt();
    const rest = since === null ? LISTEN_LATCH_WATCH_MS : Math.max(0, LISTEN_LATCH_WATCH_MS - (performance.now() - since));
    const timer = window.setTimeout(update, rest + 50);
    update();
    return () => {
      window.removeEventListener(LISTEN_LATCH_OPEN_EVENT, update);
      window.removeEventListener(LISTEN_SETUP_FAILED_EVENT, update);
      window.clearTimeout(timer);
    };
  }, []);

  return failure;
}
