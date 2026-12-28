import { FlaskConical } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import Button from "../Button";
import { BannerEntry } from "../BannerRow";
import { closeOpenLayers } from "../ui/overlay";
import { heldRole, isRunScreenOpen, setRunScreenOpen } from "@/app/lib/testmode/test-mode-state";

/**
 * Band 0 on a test device (3461ac, card 0.1.79): the third world's own line —
 * no cross, it ends with the test app, not by being read. Only in the test
 * app's bundle (PlaygroundBanner loads it behind `TEST_APP`, 3653c).
 */
export default function TestModeBand() {
  const { t } = useTranslation();
  const role = heldRole();
  return (
    <BannerEntry
      id="testumgebung"
      tone="warning"
      icon={<FlaskConical size={20} aria-hidden="true" />}
      title={role ? t("testmode.banner.titleRole", { role: t(`testmode.role.names.${role}`, { defaultValue: role }) }) : t("testmode.banner.title")}
      description={t("testmode.banner.body")}
      actions={role && !isRunScreenOpen() ? (
        <Button variant="secondary" size="sm" onClick={() => { closeOpenLayers(); setRunScreenOpen(true); }}>
          {t("testmode.banner.open")}
        </Button>
      ) : undefined}
    />
  );
}
