import { useEffect, useRef, useState } from "react";
import TestRolePickScreen from "./TestRolePickScreen";
import TestRunScreen from "./TestRunScreen";
import { initTestWorld } from "@/app/lib/testmode/test-world";
import { forgetLostRole, heldRole, isRunScreenOpen, isTestMode, rememberRole, setRunScreenOpen, TEST_MODE_EVENT } from "@/app/lib/testmode/test-mode-state";
import { checkHeldRole } from "@/app/lib/testmode/roles-api";
import { setStartStage, startTestRun, watchStart } from "@/app/lib/testmode/test-run";
import { startPartnerHalf } from "@/app/lib/testmode/partner-half";
import { startMetrics } from "@/app/lib/testmode/metrics";
import { loadTestCore, testCoreLoaded } from "@/app/lib/testmode/testmode-core";
import { setTestNavigator, type TestNavigator } from "@/app/lib/testmode/navigator";

/** 4442: how often the host asks again for a test module that did not load. */
const CORE_RETRY_MS = 3_000;

/**
 * The test mode in the app (3461ac): nothing at all outside it. Inside it,
 * once the account stands and the welcome is through: no role yet → the role
 * pick; a role → the run starts (and keeps running behind every screen), and
 * the screen „Testlauf" opens — at start, and again from Band 0's
 * „Testlauf ansehen". Before the run starts the device asks the test server
 * whether it still holds its role (3461dz); a role the server freed is
 * forgotten here and the role pick comes again, a role the server gives this
 * account instead is taken over. No answer → the run starts as before.
 */
export default function TestModeHost({ ready, navigateTo, screen, testNavigator }: {
  ready: boolean;
  /**
   * 3522au: the app's own screen beneath. A tapped „Neue Datei" opens its chat
   * when the file's head arrives (file-start-tap.ts) — on a cold start that is
   * seconds after this screen opened over everything, and the chat stood
   * hidden beneath it (P98, 23.10). A chat that opens takes the front.
   */
  screen: string;
  /** App's account-menu targets; the Testlauf screen closes, the app goes there (designer 3461bc). */
  navigateTo: (screen: "profile" | "qrcode" | "settings" | "help") => void;
  /** 4433t: the app's hand on its screens for `connection.load-times` (testmode/navigator.ts). */
  testNavigator?: TestNavigator;
}) {
  const [, setTick] = useState(0);
  // 4442: the run screen and the role pick read the core's scenario table as
  // they render. Without the module that throws — on chrome-laptop (06.11) the
  // module's first fetch was lost after a reload for new code, the run screen
  // threw, and the app's error page covered every screen for hours while the
  // run went on beneath it (every call red: the chat never came up). Nothing
  // of the test mode shows until the module stands; it is asked for again.
  const [coreThere, setCoreThere] = useState(testCoreLoaded);
  useEffect(() => {
    if (coreThere) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const ask = () => {
      loadTestCore().then(
        () => { if (!stopped) setCoreThere(true); },
        () => { if (!stopped) timer = setTimeout(ask, CORE_RETRY_MS); },
      );
    };
    ask();
    return () => { stopped = true; clearTimeout(timer); };
  }, [coreThere]);
  useEffect(() => {
    const bump = () => setTick((n) => n + 1);
    window.addEventListener(TEST_MODE_EVENT, bump);
    void initTestWorld().then(bump);
    return () => window.removeEventListener(TEST_MODE_EVENT, bump);
  }, []);

  const on = isTestMode();
  const role = heldRole();
  const openedAtStart = useRef(false);
  const screenRef = useRef(screen);
  screenRef.current = screen;
  useEffect(() => {
    if (screen === "chatConversation") setRunScreenOpen(false);
  }, [screen]);
  // 3621: a run that does not come up names where it stands (test-run.ts watchStart).
  useEffect(() => (on && role ? watchStart(undefined, role) : undefined), [on, role]);
  useEffect(() => {
    if (!on || !ready || !role) return;
    let cancelled = false;
    setStartStage("role-check");
    void checkHeldRole(role).then((check) => {
      if (cancelled) return;
      if (check.state === "lost") {
        if (check.holds) rememberRole(check.holds);
        else forgetLostRole(role);
        return;
      }
      startTestRun(role).catch(() => {}); // 3621: its error is kept for the start watch
      // 3461g: this device answers the other roles' scenarios as long as it holds a role.
      startPartnerHalf();
      // 3653F: the device's figures, every minute, as long as it holds a role.
      startMetrics();
      // A device that holds its role opens on the test run (it is read from a distance).
      // Not over a chat the app started in (a tapped notice): that is what the person came for.
      if (!openedAtStart.current) {
        openedAtStart.current = true;
        if (screenRef.current !== "chatConversation") setRunScreenOpen(true);
      }
    });
    return () => { cancelled = true; };
  }, [on, ready, role]);

  // 4433t: the app's hand on its screens, only while test mode runs here.
  useEffect(() => {
    if (!on || !testNavigator) return;
    setTestNavigator(testNavigator);
    return () => setTestNavigator(null);
  }, [on, testNavigator]);
  if (!on || !ready || !coreThere) return null;
  if (!role) {
    return (
      <TestRolePickScreen
        onTaken={(r) => {
          openedAtStart.current = true;
          setRunScreenOpen(true);
          rememberRole(r);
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
