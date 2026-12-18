/**
 * 5528f — HOUSE MONITORING in the node row (card 6.73, designer 5528p, Aras
 * 5528i Q1788/Q1789). Under a node's row in house settings → „Knoten" the
 * founder (and his admins — the server gives `health` only to them) reads
 * whether the node is well and, when not, what is wrong with its likely cause
 * and what it means for the members. The findings come from the core
 * (`nodeFindings`, 5528d); this file only picks the ones the screen says and
 * words them.
 *
 *  - offline: only the offline notice (the rest is not known then);
 *  - no health from the node yet: nothing — the app does not claim what it
 *    does not know;
 *  - all well: one quiet line „reachable from outside · certificate valid
 *    until …";
 *  - else one notice (kind „Hinweis") per finding, worst first.
 */
import { CircleCheck } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import { formatDateTime } from "@/app/lib/clock-format";
import { nodeFindings, type NodeFinding, type SpaceNode } from "@/app/lib/space-nodes";
import NoticeBox from "../NoticeBox";

const when = (iso: unknown) =>
  typeof iso === "string" && iso ? formatDateTime(iso, { dateStyle: "short", timeStyle: "short" }) : "";
const day = (iso: unknown) =>
  typeof iso === "string" && iso ? formatDateTime(iso, { dateStyle: "short" }) : "";

/** Host and port of the node's house line (`wss://host[:port]`), or null. */
function lineAddress(node: SpaceNode): { host: string; port: string } | null {
  const url = node.house_line?.url;
  if (!url) return null;
  try {
    const u = new URL(url);
    return { host: u.hostname, port: u.port || "443" };
  } catch {
    return null;
  }
}

type T = (key: string, vars?: Record<string, unknown>) => string;

/**
 * One finding in words, or null when the screen does not show it (the
 * designer's list: offline, not reachable, certificate expired / wrong name /
 * renewal late, members).
 */
function noticeText(f: NodeFinding, node: SpaceNode, t: T): string | null {
  const addr = lineAddress(node);
  const host = addr?.host ?? "";
  const unreachable = (cause: string) => t("spaces.nodeFindUnreachable", { cause });
  switch (f.key) {
    case "offline":
    case "offline_cert_expired":
      return t("spaces.nodeFindOffline", { time: when(f.values.since) });
    case "unreachable_closed":
      return unreachable(t("spaces.nodeCausePort", { port: addr?.port ?? "443" }));
    case "unreachable_name_unknown":
    case "unreachable_name_elsewhere":
      return unreachable(t("spaces.nodeCauseName", { host }));
    case "unreachable_no_tls":
    case "no_tls":
      return unreachable(t("spaces.nodeCauseNoTls"));
    case "unreachable_not_house_line":
    case "unreachable_unknown":
      return unreachable("");
    case "cert_expired":
      return t("spaces.nodeFindCertExpired", { date: day(f.values.notAfter ?? node.health?.cert?.notAfter) });
    case "cert_wrong_name":
      return t("spaces.nodeFindCertName", { host });
    case "cert_renew_late":
      return t("spaces.nodeFindCertLate", { date: day(f.values.notAfter) });
    case "members_unreached":
    case "members_dropped":
    case "members_login": {
      // The browser tells no finer cause than these three; each takes the
      // designer's sentence that says its likely cause.
      const reason = f.key === "members_unreached"
        ? t("spaces.nodeReasonRefused")
        : f.key === "members_dropped"
          ? t("spaces.nodeReasonClosedEarly")
          : t("spaces.nodeReasonTimeout");
      return t("spaces.nodeFindMembers", { count: Number(f.values.devices) || 0, time: when(f.values.lastAt), reason });
    }
    default:
      return null;
  }
}

/** The designer's order: offline, not reachable, certificate expired / wrong name, renewal late, members. */
function rank(key: string): number {
  if (key.startsWith("offline")) return 0;
  if (key.startsWith("unreachable_") || key === "no_tls") return 1;
  if (key === "cert_expired" || key === "cert_wrong_name") return 2;
  if (key === "cert_renew_late") return 3;
  return 4;
}

/** The notices of one node in the screen's order. */
export function nodeNotices(node: SpaceNode, t: T): string[] {
  if (node.status !== "active") return [];
  const { findings } = nodeFindings(node);
  return [...findings]
    .sort((a, b) => rank(a.key) - rank(b.key))
    .map((f) => noticeText(f, node, t))
    .filter((s): s is string => !!s)
    .map((s) => s.replace(/\s{2,}/g, " ").trim());
}

/** How many notices all nodes carry together (the header hint). */
export function nodeNoticeCount(nodes: readonly SpaceNode[], t: T): number {
  return nodes.reduce((n, node) => n + nodeNotices(node, t).length, 0);
}

export function NodeHealth({ node }: { node: SpaceNode }) {
  const { t } = useTranslation();
  if (node.status !== "active") return null;
  const notices = nodeNotices(node, t);
  if (notices.length > 0) {
    return (
      <div className="space-y-2">
        {notices.map((text, i) => (
          <NoticeBox key={i} tone="accent">{text}</NoticeBox>
        ))}
      </div>
    );
  }
  // All well — said only when the node told it: reached from outside, with a
  // valid certificate whose end is known.
  const { level } = nodeFindings(node);
  const reach = node.health?.reach;
  const notAfter = node.health?.cert?.notAfter ?? reach?.notAfter ?? null;
  if (level !== "ok" || !node.is_online || !reach?.reachable || !notAfter) return null;
  return (
    <p className="flex items-center gap-1 text-[11px] text-fg-muted">
      <CircleCheck size={12} className="text-safe" aria-hidden="true" />
      {t("spaces.nodeHealthOk", { date: day(notAfter) })}
    </p>
  );
}
