import { useState } from "react";
import { useTranslation } from "@/i18n/react";
import ActionRow from "../ActionRow";
import { ConfirmDialog } from "../ui/AppDialog";
import { leaveTestWorld } from "@/app/lib/testmode/test-world";
import { stopTestRun } from "@/app/lib/testmode/test-run";

/**
 * „Zurück zur echten App" with its confirm (3461ac, sheet Testumgebung-3461,
 * part 5): the test run stops, the app starts anew in the real world. The role
 * stays reserved for this device.
 */
export default function TestBackRow() {
  const { t } = useTranslation();
  const [asking, setAsking] = useState(false);
  return (
    <>
      <ActionRow
        title={t("testmode.back.row")}
        subtitle={t("testmode.back.sub")}
        actionLabel={t("testmode.back.button")}
        onAction={() => setAsking(true)}
      />
      <ConfirmDialog
        open={asking}
        onOpenChange={(o) => { if (!o) setAsking(false); }}
        layer="stacked"
        title={t("testmode.back.confirmTitle")}
        description={t("testmode.back.confirmText")}
        cancelLabel={t("testmode.back.cancel")}
        confirmLabel={t("testmode.back.confirm")}
        onConfirm={() => {
          setAsking(false);
          stopTestRun();
          void leaveTestWorld();
        }}
      />
    </>
  );
}
