import { useEffect, useState } from "react";
import { FlaskConical } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import Button from "../Button";
import SettingsCard from "../SettingsCard";
import SectionTile from "../SectionTile";
import { ConfirmDialog } from "../ui/AppDialog";
import { canSwitchHere, initTestWorld, isTestWorld } from "@/app/lib/testmode/test-world";
import { enterWithOwnCopy } from "@/app/lib/testmode/world-switch";

/**
 * The switch „Testumgebung" (3461ac, sheet Testumgebung-3461, parts 1+2):
 * Hilfe → Diagnose, only during the development phase (the caller decides
 * that), only where the worlds really are apart, never inside the test world
 * itself. Not a toggle — it restarts the app, so a card with a button and a
 * confirm that says what goes along and what stays.
 */
export default function TestModeSwitchCard() {
  const { t } = useTranslation();
  const [ready, setReady] = useState(false);
  const [asking, setAsking] = useState(false);
  useEffect(() => {
    let alive = true;
    void initTestWorld().then(() => { if (alive) setReady(true); });
    return () => { alive = false; };
  }, []);
  if (!ready || isTestWorld() || !canSwitchHere()) return null;
  return (
    <SettingsCard>
      <div className="flex items-start gap-3">
        <SectionTile icon={FlaskConical} tone="violet" />
        <div className="flex-1 min-w-0">
          <h3 className="text-sm font-semibold text-fg">{t("testmode.switch.title")}</h3>
          <p className="text-xs text-fg-muted mt-0.5 leading-relaxed">{t("testmode.switch.text")}</p>
          <div className="mt-3">
            <Button variant="secondary" size="sm" onClick={() => setAsking(true)}>
              {t("testmode.switch.start")}
            </Button>
          </div>
        </div>
      </div>
      <ConfirmDialog
        open={asking}
        onOpenChange={(o) => { if (!o) setAsking(false); }}
        title={t("testmode.confirm.title")}
        description={t("testmode.confirm.text")}
        cancelLabel={t("testmode.confirm.cancel")}
        confirmLabel={t("testmode.confirm.confirm")}
        onConfirm={() => {
          setAsking(false);
          void enterWithOwnCopy();
        }}
      />
    </SettingsCard>
  );
}
