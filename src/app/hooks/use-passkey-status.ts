import { useCallback, useEffect, useState } from "react";
import { nativePasskeyStatus, type AutofillStatus } from "@/app/lib/native/bridge";
import { subscribePasskeyStore } from "@/app/lib/passwords/passkey-sync";

/** Android's answer about the passkey provider (597cw), read again whenever the person comes back from the settings. */
export function usePasskeyStatus(): AutofillStatus | null {
  const [status, setStatus] = useState<AutofillStatus | null>(null);
  const read = useCallback(() => {
    void nativePasskeyStatus().then(setStatus);
  }, []);
  useEffect(() => {
    read();
    const onVisible = () => {
      if (document.visibilityState === "visible") read();
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", read);
    const off = subscribePasskeyStore(read);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", read);
      off();
    };
  }, [read]);
  return status;
}
