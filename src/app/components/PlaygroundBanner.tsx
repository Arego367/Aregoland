import { useState } from "react";
import { FlaskConical, X } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import Button from "./Button";
import LiveRegion from "./LiveRegion";
import { BannerEntry } from "./BannerRow";

/** The real app — where the playground's way out leads. */
const REAL_APP_URL = "https://app.aregoland.eu/";

/**
 * Is this the playground? dev.aregoland.eu/.de/.com serve the dev bundle
 * (deploy/nginx/aregoland.conf). The bundle is the same code on dev and live,
 * so the bundle itself cannot know; the host can, and synchronously — the
 * notice stands from the first paint instead of jumping in while someone reads
 * (0.1.79). `/version` says the same (`channel: "test"`) but only after a
 * network round trip.
 */
export function isPlaygroundHost(host: string = typeof location !== "undefined" ? location.hostname : ""): boolean {
  return /^dev\.aregoland\.(eu|de|com)$/.test(host);
}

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
 */
export default function PlaygroundBanner() {
  const { t } = useTranslation();
  const [dismissed, setDismissed] = useState(false);
  const shown = isPlaygroundHost() && !dismissed;

  // The announcement region stands always, empty when there is nothing to say
  // (0.1.64, the same form as the other row entries).
  return (
    <LiveRegion tone="polite">
      {shown && (
        <BannerEntry
          id="playground"
          tone="warning"
          icon={<FlaskConical size={20} aria-hidden="true" />}
          title={t("playground.title")}
          description={t("playground.body")}
          actions={
            <Button variant="secondary" size="sm" onClick={() => location.assign(REAL_APP_URL)}>
              {t("playground.toRealApp")}
            </Button>
          }
          dismiss={
            <Button variant="ghost" size="icon" onClick={() => setDismissed(true)} aria-label={t("playground.dismissAria")}>
              <X size={18} aria-hidden="true" />
            </Button>
          }
        />
      )}
    </LiveRegion>
  );
}
