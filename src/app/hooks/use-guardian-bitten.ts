import { useEffect, useState } from "react";
import { subscribeLocalStore } from "@/app/lib/local-store";
import { GUARDIAN_BITTEN_EVENT } from "@/app/lib/guardian-bitten";
import { openGuardianBitten, type OpenGuardianBitte } from "@/app/lib/guardian-bitte-state";

/**
 * 2758 (0.1.74): the child's open Bitten, with their sign.
 *
 * Read again on every change of the record (asked, reached, withdrawn) and on
 * every write of the store — the relay queue taking or dropping an entry, a
 * contact arriving. Reading is cheap, and a state line that lags behind its
 * queue would be the false yes this card is against (**P16**).
 */
export function useGuardianBitten(): OpenGuardianBitte[] {
  const [list, setList] = useState(openGuardianBitten);
  useEffect(() => {
    // Every write of the store comes past here — a new array only when
    // something of ours changed, or every screen holding this would redraw.
    const refresh = () => {
      const next = openGuardianBitten();
      setList((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next));
    };
    refresh();
    window.addEventListener(GUARDIAN_BITTEN_EVENT, refresh);
    window.addEventListener("aregoland-contacts-changed", refresh);
    const unsubscribe = subscribeLocalStore(refresh);
    return () => {
      window.removeEventListener(GUARDIAN_BITTEN_EVENT, refresh);
      window.removeEventListener("aregoland-contacts-changed", refresh);
      unsubscribe();
    };
  }, []);
  return list;
}
