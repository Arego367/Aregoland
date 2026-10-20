import { useEffect, useState } from "react";
import { FlaskConical } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import Button from "../Button";
import SettingsCard from "../SettingsCard";
import SectionTile from "../SectionTile";
import { ConfirmDialog } from "../ui/AppDialog";
import { canSwitchHere, initTestWorld, isTestWorld } from "@/app/lib/testmode/test-world";
import { enterWithOwnCopy } from "@/app/lib/testmode/world-switch";
import { isChildAccount } from "@/app/lib/child-lock";
import { isTauri } from "@/app/lib/tauri-bridge";

/**
 * The switch „Testumgebung" (3461ac, sheet Testumgebung-3461, parts 1+2):
 * Hilfe → Diagnose, only during the development phase (the caller decides
 * that), only where the worlds really are apart, never inside the test world
 * itself. Not a toggle — it restarts the app, so a card with a button and a
 * confirm that says what goes along and what stays.
 *
 * Never for a child account (3461bw, privacy round 3470; Art. 8, 25(2)): the
 * copy would carry a child's profile, diary and appointments onto dev into an
 * account without its guardian link, which then takes contacts.
 */
export default function TestModeSwitchCard() {
  const { t } = useTranslation();
  const [ready, setReady] = useState(false);
  const [asking, setAsking] = useState(false);
  const [blocked, setBlocked] = useState(false);
  // 3461cc: the browser opens a new window; a shell restarts (the designer's two texts).
  const browser = !isTauri();
  useEffect(() => {
    let alive = true;
    void initTestWorld().then(() => { if (alive) setReady(true); });
    return () => { alive = false; };
  }, []);
  if (!ready || isTestWorld() || !canSwitchHere() || isChildAccount()) return null;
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
        onOpenChange={(o) => { if (!o) { setAsking(false); setBlocked(false); } }}
        title={t("testmode.confirm.title")}
        description={t(browser ? "testmode.confirm.textBrowser" : "testmode.confirm.text")}
        cancelLabel={t("testmode.confirm.cancel")}
        confirmLabel={t(browser ? "testmode.confirm.confirmBrowser" : "testmode.confirm.confirm")}
        closeOnConfirm={false}
        error={blocked ? t("testmode.confirm.blocked") : undefined}
        onConfirm={() => {
          // window.open must run inside this tap, so nothing is awaited before it.
          void enterWithOwnCopy().then((outcome) => {
            if (outcome === "blocked") { setBlocked(true); return; }
            setAsking(false);
          });
        }}
      />
    </SettingsCard>
  );
}
