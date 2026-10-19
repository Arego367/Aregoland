import { useEffect, useState } from "react";
import { FlaskConical, X } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import Button from "./Button";
import LiveRegion from "./LiveRegion";
import { BannerEntry } from "./BannerRow";
import { isPlaygroundHost } from "@/app/lib/playground-host";
import type { BootPlaygroundStrings } from "@/i18n/boot-strings";
import { heldRole, isRunScreenOpen, isTestMode, setRunScreenOpen, TEST_MODE_EVENT } from "@/app/lib/testmode/test-mode-state";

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
  useEffect(() => {
    const bump = () => setTick((n) => n + 1);
    window.addEventListener(TEST_MODE_EVENT, bump);
    return () => window.removeEventListener(TEST_MODE_EVENT, bump);
  }, []);
  // 3461ac: a test device is in the third world — its own state, no cross
  // (it ends by „Zurück zur echten App", not by being read; 0.1.79).
  const testMode = !texts && isTestMode();
  const role = testMode ? heldRole() : null;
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
      {testMode && (
        <BannerEntry
          id="testumgebung"
          tone="warning"
          icon={<FlaskConical size={20} aria-hidden="true" />}
          title={role ? t("testmode.banner.titleRole", { role: t(`testmode.role.names.${role}`, { defaultValue: role }) }) : t("testmode.banner.title")}
          description={t("testmode.banner.body")}
          actions={role && !isRunScreenOpen() ? (
            <Button variant="secondary" size="sm" onClick={() => setRunScreenOpen(true)}>
              {t("testmode.banner.open")}
            </Button>
          ) : undefined}
        />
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
