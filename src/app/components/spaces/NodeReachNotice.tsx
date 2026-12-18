/**
 * 5527f — what the node's outside check says, under „Server prüfen“ and in the
 * add-node dialog (designer order 5527p points 3 and 7; Aras Q756: warned,
 * never refused). The check itself is the node's (`daemon/pairing-reach.js`),
 * read from Code S by the core (`NodePairInfo.reach`, 5527d).
 *
 * safe    — the house line answered from outside and its certificate holds;
 * warning — not reached, or its certificate does not hold, with the likely
 *           cause; also a main node that set up no house line at all;
 * info    — no check came back („not checked“, never „fine“).
 * A traffic node carries no house line and gets no box.
 */
import { useTranslation } from "@/i18n/react";
import NoticeBox from "../NoticeBox";
import { nodeReachWarns, type NodePairInfo } from "@/app/lib/node-pairing";

function lineHostPort(url?: string): { host: string; port: string } | null {
  if (!url) return null;
  try {
    const u = new URL(url.replace(/^wss:/, "https:"));
    return { host: u.hostname, port: u.port || "443" };
  } catch {
    return null;
  }
}

/** Is the founder warned for this node? (the main button then reads „Trotzdem verbinden“) */
export const nodeReachWarning = (info: NodePairInfo): boolean => nodeReachWarns(info);

export default function NodeReachNotice({ info }: { info: NodePairInfo }) {
  const { t, i18n } = useTranslation();
  if (info.nodeKind === "traffic") return null;
  const day = (iso?: string): string => {
    if (!iso) return "";
    try { return new Date(iso).toLocaleDateString(i18n.language, { timeZone: "UTC" }); } catch { return iso.slice(0, 10); }
  };
  const line = lineHostPort(info.houseLine);
  const bad = (cause: string) => (
    <NoticeBox tone="warning">{t("spaces.nodeReachBad", { cause })}</NoticeBox>
  );
  if (!info.houseLine || !line) return bad(t("spaces.nodeReachCauseNoLine"));
  const r = info.reach;
  if (!r) return <NoticeBox tone="info">{t("spaces.nodeReachUnknown")}</NoticeBox>;
  if (r.reachable && r.tls === "valid") {
    return <NoticeBox tone="safe">{t("spaces.nodeReachOk", { host: line.host, date: day(r.notAfter) })}</NoticeBox>;
  }
  if (!r.reachable) {
    switch (r.reason) {
      case "name_unknown":
      case "name_elsewhere":
        return bad(t("spaces.nodeReachCauseName", { host: line.host }));
      case "closed":
        return bad(t("spaces.nodeReachCausePort", { port: line.port }));
      case "no_tls":
        return bad(t("spaces.nodeReachCauseNoCert"));
      case "not_house_line":
        if (!r.tls || r.tls === "valid") return bad(t("spaces.nodeReachCauseNoLine"));
        break;
      default:
        break;
    }
  }
  switch (r.tls) {
    case "expired": return bad(t("spaces.nodeReachCauseExpired", { date: day(r.notAfter) }));
    case "wrong_name": return bad(t("spaces.nodeReachCauseWrongName"));
    case "untrusted": return bad(t("spaces.nodeReachCauseSelfSigned"));
    case "none": return bad(t("spaces.nodeReachCauseNoCert"));
    default: return bad(t("spaces.nodeReachCausePort", { port: line.port }));
  }
}
