/**
 * Our statement of reasons when Aregoland raised a house's age rating (3400,
 * card 0.1.104 ⑧ and ⑨; DSA Art. 17). The page of a house lies on its node,
 * not with us — so our one lever on a public page is the age rating: whoever
 * is younger no longer finds the house. We take nothing off the page.
 *
 *   * `FskFloorWarning` — the box above the house's overview rows, for the
 *     founder, until he has opened the statement once.
 *   * `FskFloorStatement` — the statement in Einstellungen › Altersfreigabe &
 *     Schutz-Schalter, with „Uns antworten": a new support request with the
 *     statement already in it.
 *
 * Never who reported.
 */
import { TriangleAlert } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import Button from "../Button";
import NoticeBox from "../NoticeBox";
import { appLocale } from "@/app/lib/clock-format";
import { requestSupportDraft } from "@/app/lib/help-target";
import type { FskFloor } from "@/app/lib/spaces-api";

/** ⑧ — the box above the overview rows. */
export function FskFloorWarning({ floor, onOpen }: { floor: FskFloor; onOpen: () => void }) {
  const { t } = useTranslation();
  return (
    <NoticeBox tone="warning" className="mb-2" icon={<TriangleAlert size={16} aria-hidden="true" />}>
      <span className="block text-sm font-semibold">{t("spaces.fskFloorWarnTitle")}</span>
      <span className="block text-sm">{t("spaces.fskFloorWarnBody", { to: floor.level, from: floor.from })}</span>
      <Button variant="ghost" size="sm" className="mt-1 -ms-2 text-accent" onClick={onOpen}>{t("spaces.fskFloorOpen")}</Button>
    </NoticeBox>
  );
}

/** ⑨ — the statement, with „Uns antworten". */
export function FskFloorStatement({ floor, houseName }: { floor: FskFloor; houseName: string }) {
  const { t } = useTranslation();
  const since = new Date(floor.setAt).toLocaleString(appLocale(), { dateStyle: "medium", timeStyle: "short" });
  const ground = floor.category === "copyright" ? t("pageReport.reasonCopyright")
    : ["insult", "spam", "inappropriate", "threat", "mobbing", "other"].includes(floor.category) ? t(`chat.report.reason.${floor.category}`)
    : t("chat.report.reason.other");
  const rows: Array<[string, string]> = [
    [t("spaces.fskFloorWhat"), t("spaces.fskFloorWhatValue", { from: floor.from, to: floor.level })],
    [t("spaces.fskFloorSince"), since],
    [t("spaces.fskFloorCategory"), ground],
    [t("spaces.fskFloorReason"), floor.reason || "—"],
    [t("spaces.fskFloorGround"), t("spaces.fskFloorGroundValue")],
    [t("spaces.fskFloorTrigger"), floor.byReport ? t("spaces.fskFloorTriggerReport") : t("spaces.fskFloorTriggerUs")],
    [t("spaces.fskFloorDecided"), t("spaces.fskFloorDecidedValue")],
    [t("spaces.fskFloorNot"), t("spaces.fskFloorNotValue")],
    [t("spaces.fskFloorHowLong"), t("spaces.fskFloorHowLongValue", { to: floor.level })],
  ];
  const answer = () => {
    const text = [
      t("spaces.fskFloorAnswerIntro", { house: houseName }),
      "",
      ...rows.map(([k, v]) => `${k}: ${v}`),
      "",
    ].join("\n");
    requestSupportDraft(text);
  };
  return (
    <div className="rounded-xl border border-warning/40 bg-warning-soft p-3 space-y-2">
      <p className="text-sm font-semibold text-fg">{t("spaces.fskFloorTitle")}</p>
      <div className="space-y-1">
        {rows.map(([k, v]) => (
          <div key={k} className="grid grid-cols-[7.5rem_1fr] gap-2 text-xs">
            <span className="text-fg-muted">{k}</span>
            <span className="text-fg break-words">{v}</span>
          </div>
        ))}
      </div>
      <p className="text-xs text-fg-muted">{t("spaces.fskFloorAnswerHint")}</p>
      <Button size="sm" variant="secondary" block onClick={answer}>{t("spaces.fskFloorAnswer")}</Button>
    </div>
  );
}
