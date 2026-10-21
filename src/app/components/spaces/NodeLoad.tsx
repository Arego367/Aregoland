/**
 * 3510j — what a node carries, under its row in house settings → „Knoten"
 * (card 6.73 „Load view"). Until now the row said online or offline and
 * nothing else, so nobody could tell whether a node did anything for the
 * house. The counts are the node's own since its daemon started; „online
 * since" is the server's clock. Shown only when the server gives them —
 * to the founder's and admins' devices and to whoever set the node up.
 */
import { useTranslation } from "@/i18n/react";
import { appLocale, formatDateTime } from "@/app/lib/clock-format";
import { formatBytes } from "@/app/lib/storage-limit";
import { isNodeOnline, type SpaceNode } from "@/app/lib/space-nodes";

const when = (iso: string) => formatDateTime(iso, { dateStyle: "short", timeStyle: "short" });

/**
 * 3510aj: which kind of node this is — the main node holds the house, a
 * traffic node only passes sealed traffic on (video to many) and reads nothing.
 */
export function NodeKind({ node }: { node: SpaceNode }) {
  const { t } = useTranslation();
  return (
    <p className="text-[11px] text-fg-muted">
      {node.kind === "traffic" ? t("spaces.nodesKindTraffic") : t("spaces.nodesKindMain")}
    </p>
  );
}

export function NodeLoad({ node }: { node: SpaceNode }) {
  const { t } = useTranslation();
  const load = node.load;
  if (!isNodeOnline(node) || !load) return null;
  const num = (n: number) => n.toLocaleString(appLocale());
  const hasCounts = load.received !== null && load.sent !== null && load.members !== null;
  return (
    <div className="text-[11px] text-fg-muted space-y-0.5">
      {load.online_since && <p>{t("spaces.nodesLoadOnlineSince", { time: when(load.online_since) })}</p>}
      {hasCounts ? (
        <>
          <p>
            {t("spaces.nodesLoadReceived", { count: load.received!, n: num(load.received!) })}
            {" · "}
            {t("spaces.nodesLoadSent", { count: load.sent!, n: num(load.sent!) })}
            {" "}
            {t("spaces.nodesLoadMembers", { count: load.members!, n: num(load.members!) })}
          </p>
          <p>
            {load.storage_bytes !== null && t("spaces.nodesLoadStorage", { size: formatBytes(load.storage_bytes) })}
            {load.storage_bytes !== null && load.started_at && " · "}
            {load.started_at && t("spaces.nodesLoadSinceStart", { time: when(load.started_at) })}
          </p>
        </>
      ) : (
        <p>{t("spaces.nodesLoadNoCounts")}</p>
      )}
    </div>
  );
}
