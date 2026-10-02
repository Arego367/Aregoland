import { useEffect, useState } from "react";
import { subscribeLocalStore } from "@/app/lib/local-store";
import { GUARDIAN_BITTEN_EVENT, type GuardianBitte } from "@/app/lib/guardian-bitten";
import { openGuardianBitten, type OpenGuardianBitte } from "@/app/lib/guardian-bitte-state";

/**
 * 2758 (0.1.74): the child's open Bitten of one kind, with their sign.
 *
 * Read again on every change of the record (asked, reached, withdrawn) and on
 * every write of the store — the relay queue taking or dropping an entry, a
 * subscription or a contact arriving. Reading is cheap, and a state line that
 * lags behind its queue would be the false yes this card is against (**P16**).
 */
export function useGuardianBitten<K extends GuardianBitte["kind"]>(
  kind: K,
): OpenGuardianBitte<Extract<GuardianBitte, { kind: K }>>[] {
  const read = () =>
    openGuardianBitten().filter(
      (o): o is OpenGuardianBitte<Extract<GuardianBitte, { kind: K }>> => o.bitte.kind === kind,
    );
  const [list, setList] = useState(read);
  useEffect(() => {
    // Every write of the store comes past here — a new array only when
    // something of ours changed, or every screen holding this would redraw.
    const refresh = () => {
      const next = read();
      setList((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next));
    };
    refresh();
    window.addEventListener(GUARDIAN_BITTEN_EVENT, refresh);
    window.addEventListener("aregoland-contacts-changed", refresh);
    window.addEventListener("aregoland:calendar-subscriptions-changed", refresh);
    const unsubscribe = subscribeLocalStore(refresh);
    return () => {
      window.removeEventListener(GUARDIAN_BITTEN_EVENT, refresh);
      window.removeEventListener("aregoland-contacts-changed", refresh);
      window.removeEventListener("aregoland:calendar-subscriptions-changed", refresh);
      unsubscribe();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind]);
  return list;
}
