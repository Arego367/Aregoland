/**
 * 7134 — the place for what is drawn above every dialog and menu and stays
 * usable with them: the incoming-call strip and the toasts.
 *
 * An open layer shuts off everything beside itself: no taps on the body, the
 * page hidden from the screen reader, Tab kept inside. The strip stood in the
 * app's root and was shut off with it: seen above the dialog, and dead. A higher
 * z-index does not help against that, and nothing inside a hidden root can be
 * shown to the reader again. So these stand at the page's body in a host of
 * their own, which the layers leave alone (`overlay.tsx`).
 *
 * The host stands as long as its owner is mounted, also while it is empty: an
 * announcement region must be there before its text (0.1.64). It comes before the
 * app in the page: equal z-indexes stay as they were, the app's own wins.
 */
import { useLayoutEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { ABOVE_CALL_ATTR } from "@/app/components/ui/call-cover";
import { ABOVE_DIALOGS_ATTR } from "@/app/components/ui/overlay";

export default function AboveDialogs({ children }: { children: ReactNode }) {
  const [host] = useState(() => {
    const node = document.createElement("div");
    node.setAttribute(ABOVE_DIALOGS_ATTR, "");
    // What lies above a dialog also lies above a call window.
    node.setAttribute(ABOVE_CALL_ATTR, "");
    node.style.display = "contents";
    // Against the body's block; a child may still let taps through (toasts).
    node.style.pointerEvents = "auto";
    return node;
  });
  useLayoutEffect(() => {
    document.body.prepend(host);
    return () => host.remove();
  }, [host]);
  return createPortal(children, host);
}
