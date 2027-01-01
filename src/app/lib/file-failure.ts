/**
 * A file that did not go up or come down, told where the person is (5530lw,
 * card 6.24). Whoever started it hears of it: on the page it was started from
 * while that page is on the screen, and by one toast once it is gone — closed
 * with its room, left by the back arrow or for another tab. A file that
 * arrived says nothing.
 */
import { useCallback, useRef, type RefObject } from "react";
import { showAppToast } from "@/app/lib/app-toast";

/** The toast: what did not happen, and the reason when one is known. Never a code. */
export function tellFileFailure(what: string, reason?: string | null): void {
  showAppToast({ text: reason ? `${what} ${reason}` : what, type: "danger" });
}

/** Is this page on the screen right now? Asked when the failure is known, not when the file started. */
export function usePageShown(): { pageRef: RefObject<HTMLDivElement>; pageShown: () => boolean } {
  const pageRef = useRef<HTMLDivElement>(null);
  const pageShown = useCallback(() => !!pageRef.current && pageRef.current.getClientRects().length > 0, []);
  return { pageRef, pageShown };
}
