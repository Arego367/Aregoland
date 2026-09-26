import { useEffect, useState } from "react";
import { SIGNALING_LINE_EVENT, isLineElsewhere } from "@/app/lib/signaling-line-state";

/**
 * Hält gerade ein anderes Fenster dieses Geräts die gemeinsame Leitung (1902)?
 * Rendert neu, sobald sich das ändert — für Stellen, die den Grund stehend
 * zeigen (`lineDownReasonKeys`).
 */
export function useLineElsewhere(): boolean {
  const [elsewhere, setElsewhere] = useState(() => isLineElsewhere());
  useEffect(() => {
    const update = () => setElsewhere(isLineElsewhere());
    window.addEventListener(SIGNALING_LINE_EVENT, update);
    update();
    return () => window.removeEventListener(SIGNALING_LINE_EVENT, update);
  }, []);
  return elsewhere;
}
