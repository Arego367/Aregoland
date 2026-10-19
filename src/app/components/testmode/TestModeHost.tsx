import { useEffect, useRef, useState } from "react";
import TestRolePickScreen from "./TestRolePickScreen";
import TestRunScreen from "./TestRunScreen";
import { initTestWorld } from "@/app/lib/testmode/test-world";
import { heldRole, isRunScreenOpen, isTestMode, rememberRole, setRunScreenOpen, TEST_MODE_EVENT } from "@/app/lib/testmode/test-mode-state";
import { startTestRun } from "@/app/lib/testmode/test-run";
import { applyArrivingCopy } from "@/app/lib/testmode/world-switch";
import { startPartnerHalf } from "@/app/lib/testmode/partner-half";

/**
 * The test mode in the app (3461ac): nothing at all outside it. Inside it,
 * once the account stands and the welcome is through: no role yet → the role
 * pick; a role → the run starts (and keeps running behind every screen), and
 * the screen „Testlauf" opens — at start, and again from Band 0's
 * „Testlauf ansehen".
 */
export default function TestModeHost({ ready, navigateTo }: {
  ready: boolean;
  /** App's account-menu targets; the Testlauf screen closes, the app goes there (designer 3461bc). */
  navigateTo: (screen: "profile" | "qrcode" | "settings" | "help") => void;
}) {
  const [, setTick] = useState(0);
  useEffect(() => {
    const bump = () => setTick((n) => n + 1);
    window.addEventListener(TEST_MODE_EVENT, bump);
    void initTestWorld().then(bump);
    return () => window.removeEventListener(TEST_MODE_EVENT, bump);
  }, []);

  const on = isTestMode();
  const role = heldRole();
  const openedAtStart = useRef(false);
  useEffect(() => {
    if (!on || !ready || !role) return;
    void startTestRun(role);
    // 3461g: this device answers the other roles' scenarios as long as it holds a role.
    startPartnerHalf();
    // A device that holds its role opens on the test run (it is read from a distance).
    if (!openedAtStart.current) { openedAtStart.current = true; setRunScreenOpen(true); }
  }, [on, ready, role]);

  if (!on || !ready) return null;
  if (!role) {
    return (
      <TestRolePickScreen
        onTaken={(r) => {
          openedAtStart.current = true;
          void applyArrivingCopy().finally(() => {
            setRunScreenOpen(true);
            rememberRole(r);
          });
        }}
      />
    );
  }
  const leaveTo = (screen: "profile" | "qrcode" | "settings" | "help") => () => {
    setRunScreenOpen(false);
    navigateTo(screen);
  };
  return isRunScreenOpen() ? (
    <TestRunScreen
      onClose={() => setRunScreenOpen(false)}
      onOpenProfile={leaveTo("profile")}
      onOpenQRCode={leaveTo("qrcode")}
      onOpenSettings={leaveTo("settings")}
      onOpenHelp={leaveTo("help")}
    />
  ) : null;
}
