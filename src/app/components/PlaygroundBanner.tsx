import { lazy, Suspense, useEffect, useState } from "react";
import { FlaskConical, X } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import Button from "./Button";
import LiveRegion from "./LiveRegion";
import { BannerEntry } from "./BannerRow";
import { isPlaygroundHost } from "@/app/lib/playground-host";
import type { BootPlaygroundStrings } from "@/i18n/boot-strings";
import { isTestModeNow, onTestModeChange, TEST_APP } from "@/app/lib/test-app";

/** 3653c: the test mode's line, only in the test app's bundle. */
const TestModeBand = TEST_APP ? lazy(() => import("./testmode/TestModeBand")) : null;

/** The real app — where the playground's way out leads. */
const REAL_APP_URL = "https://app.aregoland.eu/";


/**
 * Pressed the cross on this page already? Kept in the module, not in the
 * component: the language picker before the app shows the notice too, and the
 * app's own row must not bring it back once it was closed there. Still memory
 * only — a reload shows it again.
 */
let dismissedOnThisPage = false;

/**
 * The playground notice (cover sheet 2650q, designer 2650av): on dev, every
 * screen says that this is not the real Aregoland. Since 2650p dev has its own
 * data, wiped every night at 03:00 — two worlds that never see each other,
 * exactly the confusion of 363z. Band 0 of BANNER_ORDER, above everything:
 * it is the one fact that changes how to read all the others.
 *
 * Dismissable for this session only, and only in memory: a reload shows it
 * again. The data goes every night anyway, so whoever comes back has to be
 * told again — a lasting dismiss would hide it from exactly the person who
 * forgot. No storage key, therefore nothing through the storage door.
 *
 * Live and the native shells never show it: their host is not dev.
 *
 * `texts`: the language picker passes its own (`bootPlayground`,
 * boot-strings.ts) — before the choice there is no language file to look the
 * keys up in.
 */
export default function PlaygroundBanner({ texts }: { texts?: BootPlaygroundStrings } = {}) {
  const { t } = useTranslation();
  const [dismissed, setDismissed] = useState(dismissedOnThisPage);
  const [, setTick] = useState(0);
  useEffect(() => onTestModeChange(() => setTick((n) => n + 1)), []);
  // 3461ac: a test device is in the third world — its own line instead (0.1.79).
  // 3653ai: also before the language is chosen — the test app is never the
  // playground; its own line needs the language file, so there it shows none.
  const testMode = isTestModeNow();
  const shown = isPlaygroundHost() && !dismissed && !testMode;
  const say = texts ?? {
    title: t("playground.title"),
    body: t("playground.body"),
    toRealApp: t("playground.toRealApp"),
    dismissAria: t("playground.dismissAria"),
  };

  // The announcement region stands always, empty when there is nothing to say
  // (0.1.64, the same form as the other row entries).
  return (
    <LiveRegion tone="polite">
      {testMode && !texts && TestModeBand && (
        <Suspense fallback={null}><TestModeBand /></Suspense>
      )}
      {shown && (
        <BannerEntry
          id="playground"
          tone="warning"
          icon={<FlaskConical size={20} aria-hidden="true" />}
          title={say.title}
          description={say.body}
          actions={
            <Button variant="secondary" size="sm" onClick={() => location.assign(REAL_APP_URL)}>
              {say.toRealApp}
            </Button>
          }
          dismiss={
            <Button variant="ghost" size="icon" onClick={() => { dismissedOnThisPage = true; setDismissed(true); }} aria-label={say.dismissAria}>
              <X size={18} aria-hidden="true" />
            </Button>
          }
        />
      )}
    </LiveRegion>
  );
}
