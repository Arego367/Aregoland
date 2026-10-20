import { useState } from "react";
import { useTranslation } from "@/i18n/react";
import ActionRow from "../ActionRow";
import { ConfirmDialog } from "../ui/AppDialog";
import { leaveTestWorld, testWindowOpenedByApp } from "@/app/lib/testmode/test-world";
import { stopTestRun } from "@/app/lib/testmode/test-run";
import { isTauri } from "@/app/lib/tauri-bridge";

/**
 * „Zurück zur echten App" with its confirm (3461ac, sheet Testumgebung-3461,
 * part 5): the test run stops, the app starts anew in the real world. The role
 * stays reserved for this device.
 */
export default function TestBackRow() {
  const { t } = useTranslation();
  const [asking, setAsking] = useState(false);
  // 3461cc/cf: a shell restarts; in the browser the test window closes when
  // the app opened it, else it goes to the real app in itself.
  const mode = isTauri() ? "shell" : testWindowOpenedByApp() ? "close" : "switch";
  const k = (base: string) => (mode === "shell" ? base : `${base}${mode === "close" ? "Browser" : "Here"}`);
  return (
    <>
      <ActionRow
        title={t("testmode.back.row")}
        subtitle={t(k("testmode.back.sub"))}
        actionLabel={t("testmode.back.button")}
        onAction={() => setAsking(true)}
      />
      <ConfirmDialog
        open={asking}
        onOpenChange={(o) => { if (!o) setAsking(false); }}
        layer="stacked"
        title={t("testmode.back.confirmTitle")}
        description={t(k("testmode.back.confirmText"))}
        cancelLabel={t("testmode.back.cancel")}
        confirmLabel={t(k("testmode.back.confirm"))}
        onConfirm={() => {
          setAsking(false);
          stopTestRun();
          void leaveTestWorld();
        }}
      />
    </>
  );
}
