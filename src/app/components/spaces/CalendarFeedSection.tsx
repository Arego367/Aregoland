/**
 * The Kalender-Abo section in the house settings (3791, card 6.54; sheet
 * Kalender-Abo-Knoten-3791, Aras 3791k).
 *
 * The house's public calendar lies on its node, under the house's own address:
 * `<page address>/calendar.ics`, served by the node (daemon/public-page.js) —
 * nothing of it lies with Aregoland, and there is no token to switch on or
 * renew. The three node states are the Webseite section's (`pageNodeState`):
 * no house-wide node, a node without its own address, a node with address.
 * Only with an address, the „Termine" block on AND a complete Impressum (without
 * one the node takes no page, 7027c) does an address stand here.
 *
 * Notice A: a house that had the old feed on our server learns once that its
 * old address no longer works (`calendar-feed-moved.ts`) — read from this
 * device's marker only; our server is not asked any more (3791q).
 */
import { useEffect, useState } from "react";
import Button from "../Button";
import NoticeBox from "../NoticeBox";
import ReadoutField from "../ReadoutField";
import { pageNodeState, type PageNodeState } from "@/app/lib/space-site-node";
import { acknowledgeOldFeedNotice, oldFeedNoticePending } from "@/app/lib/calendar-feed-moved";
import { useTranslation } from "@/i18n/react";

export interface CalendarFeedSectionProps {
  spaceId: string;
  /** Is the „Termine" block of the node page on (the founder's own state, 3400cw)? */
  termineAn: boolean;
  /** Does the Impressum hold name, address and contact (`imprintComplete`)? */
  impressumDa: boolean;
  /** „Zur Knoten-Sektion" — opens the section „Knoten". */
  onZuKnoten: () => void;
  /** „Zum Bereich Webseite" — opens the section „Webseite". */
  onZuWebseite: () => void;
}

/** The address a calendar app subscribes to. */
function calendarFeedUrl(pageUrl: string): string {
  return pageUrl.replace(/\/+$/, "") + "/calendar.ics";
}

export default function CalendarFeedSection({ spaceId, termineAn, impressumDa, onZuKnoten, onZuWebseite }: CalendarFeedSectionProps) {
  const { t } = useTranslation();
  // `undefined`: being read. `null`: could not be read — said so, never „no node" (P16).
  const [knoten, setKnoten] = useState<PageNodeState | null | undefined>(undefined);
  const [leseRunde, setLeseRunde] = useState(0);
  const [liestNeu, setLiestNeu] = useState(false);
  const [alterFeed, setAlterFeed] = useState(() => oldFeedNoticePending(spaceId));

  useEffect(() => {
    let abgebrochen = false;
    const lesen = () => {
      void pageNodeState(spaceId).then((k) => {
        if (abgebrochen) return;
        setKnoten(k);
        setLiestNeu(false);
      });
    };
    lesen();
    const knotenEvents = ["aregoland-space-node-registered", "aregoland-space-node-revoked"];
    for (const e of knotenEvents) window.addEventListener(e, lesen);
    return () => { abgebrochen = true; for (const e of knotenEvents) window.removeEventListener(e, lesen); };
  }, [spaceId, leseRunde]);

  useEffect(() => { setAlterFeed(oldFeedNoticePending(spaceId)); }, [spaceId]);

  const mitAdresse = knoten?.kind === "domain" && termineAn && impressumDa;
  const hinweisA = alterFeed && knoten !== undefined && (
    <NoticeBox tone="warning">
      <p>
        {mitAdresse
          ? t("spaces.calendarSubOldGoneWithAddress")
          : knoten?.kind === "domain"
            ? t(termineAn ? "spaces.calendarSubOldGoneImprint" : "spaces.calendarSubOldGoneTermineOff")
            : t("spaces.calendarSubOldGoneNoAddress")}
      </p>
      <Button
        variant="secondary"
        size="sm"
        className="mt-2"
        onClick={() => { acknowledgeOldFeedNotice(spaceId); setAlterFeed(false); }}
      >
        {t("spaces.calendarSubOk")}
      </Button>
    </NoticeBox>
  );
  const kopf = <p className="text-[11px] text-fg-muted leading-relaxed">{t("spaces.caldavFeedDesc")}</p>;
  const weg = (label: string, onClick: () => void) => (
    <button type="button" onClick={onClick} className="inline-flex items-center min-h-11 text-[11px] font-medium text-warning underline">
      {label}
    </button>
  );

  if (knoten === undefined) {
    return <div className="space-y-3">{kopf}<p className="text-[11px] text-fg-muted">{t("spaces.calendarSubLoading")}</p></div>;
  }
  if (knoten === null) {
    return (
      <div className="space-y-3">
        {kopf}
        {hinweisA}
        <NoticeBox tone="warning">
          <p>{t("spaces.calendarSubReadFailed")}</p>
          <Button
            variant="secondary"
            size="sm"
            className="mt-2"
            disabled={liestNeu}
            onClick={() => { setLiestNeu(true); setLeseRunde((n) => n + 1); }}
          >
            {t("spaces.calendarSubRetry")}
          </Button>
        </NoticeBox>
      </div>
    );
  }
  if (knoten.kind !== "domain") {
    // ① no house-wide node · ② a node without its own address.
    return (
      <div className="space-y-3">
        {kopf}
        {hinweisA}
        <NoticeBox tone="accent">
          <p>
            {knoten.kind === "none"
              ? t("spaces.calendarSubNoNode")
              : t("spaces.calendarSubNoDomain", { name: knoten.name })}
          </p>
          {weg(t("spaces.calendarSubToNodes"), onZuKnoten)}
        </NoticeBox>
      </div>
    );
  }
  if (!termineAn || !impressumDa) {
    // ③ with „Termine" off or the Impressum incomplete: no address, no how-to — only the way there.
    return (
      <div className="space-y-3">
        {kopf}
        {hinweisA}
        <NoticeBox tone="accent">
          <p>{t(termineAn ? "spaces.calendarSubImprintMissing" : "spaces.calendarSubTermineOff")}</p>
          {weg(t("spaces.calendarSubToWebsite"), onZuWebseite)}
        </NoticeBox>
      </div>
    );
  }

  // ③ node with address, „Termine" on: the address to copy.
  return (
    <div className="space-y-3">
      {kopf}
      {hinweisA}
      <ReadoutField label={t("spaces.caldavFeedUrlLabel")} rows={1} value={calendarFeedUrl(knoten.url)} />
      <p className="text-[11px] text-fg-muted leading-snug">{t("spaces.calendarSubOnNode", { name: knoten.name })}</p>
      {knoten.online ? (
        <p className="flex items-center gap-2 text-[11px] text-fg-muted">
          <span className="w-2 h-2 rounded-full bg-accent shrink-0" aria-hidden="true" />
          {t("spaces.calendarSubOnline")}
        </p>
      ) : (
        <NoticeBox tone="warning">
          <b>{t("spaces.calendarSubOfflineLead")}</b> — {t("spaces.calendarSubOfflineRest")}
        </NoticeBox>
      )}
      <NoticeBox tone="info">
        <span className="font-semibold">{t("spaces.caldavFeedHowToTitle")}</span>{" "}
        <span className="whitespace-pre-line">{t("spaces.caldavFeedHowToBody")}</span>
      </NoticeBox>
    </div>
  );
}
