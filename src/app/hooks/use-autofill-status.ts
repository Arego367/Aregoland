import { useCallback, useEffect, useState } from "react";
import { nativeAutofillStatus, type AutofillStatus } from "@/app/lib/native/bridge";
import { subscribeAutofillStore } from "@/app/lib/passwords/autofill-sync";

/** Android's answer, read again whenever the person comes back from the settings. */
export function useAutofillStatus(): AutofillStatus | null {
  const [status, setStatus] = useState<AutofillStatus | null>(null);
  const read = useCallback(() => {
    void nativeAutofillStatus().then(setStatus);
  }, []);
  useEffect(() => {
    read();
    const onVisible = () => {
      if (document.visibilityState === "visible") read();
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", read);
    const off = subscribeAutofillStore(read);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", read);
      off();
    };
  }, [read]);
  return status;
}

