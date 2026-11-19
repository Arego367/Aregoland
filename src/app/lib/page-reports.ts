/**
 * Reports about the house's public page, at the FOUNDER (3400, card 0.1.104 ⑧).
 *
 * The page lies on the house's node; a visitor's report goes there
 * (daemon/public-page.js `POST /report`) and the node seals it to each device
 * of the founder (`report_to`, sent with the page). The server relays it as
 * the frame `node_report` — node and house stamped by the server, only to the
 * founder's proven sessions — and keeps nothing of it. Here it is opened,
 * checked and kept per house, newest first; the house's „Meldungen" shows it
 * as „Öffentliche Seite".
 *
 * WHO REPORTED stays unknown: the node passes on only what the person wrote,
 * and the e-mail if they gave one to be answered.
 */
import { localKeyFamily } from "@/app/lib/local-store";
import { openFromNode } from "@/app/lib/space-wishes-node";
import type { PageReportReason } from "@/app/lib/page-report";
import { hausIdentity } from "@/app/lib/identities/haus-identity";
import { loadSpaces } from "@/app/lib/spaces-domain";
import { houseAsk } from "@/app/lib/core/house-core";
// 3642bi: reading a report, keeping it and the pause between two page
// hand-overs run in the core (`core/src/cards/app/reports/pages.rs`); opening
// the frame and the founder check (card 6) stay here.
import { fromJson, reportsAct, reportsAsk, reportsAskOr, reportsReady } from "@/app/lib/reports-core";

export const PAGE_REPORTS = localKeyFamily("aregoland_page_reports_", {
  travels: "sender",
  how: "Der Knoten des Hauses stellt jede Meldung zur öffentlichen Seite jedem Gerät des Gründers selbst zu (report_to) und schickt alle noch einmal, wenn ein Gerät danach fragt.",
});

// A node's ask for the page is answered at most every 5 minutes per house
// (the core's `ASK_PAUSE_MS`).

/** Fired after a page report arrived for any house. */
export const PAGE_REPORTS_EVENT = "aregoland-page-reports-changed";
// A house keeps its newest 500 (the core's `KEEP_MAX`).

export interface FounderPageReport {
  id: string;
  spaceId: string;
  nodeId: string;
  receivedAt: string;
  target: { kind: "house" | "block" | "file" | "event"; id: string | null; title: string | null };
  /** The words of the reported part as the node's page showed them. */
  quote: string;
  reasons: PageReportReason[];
  note: string;
  /** An e-mail to answer, if the person gave one. */
  contact: string | null;
  /** With copyright: the name and the good-faith mark (DSA Art. 16(2)). */
  name: string | null;
  goodFaith: boolean;
}

export function loadPageReports(spaceId: string): FounderPageReport[] {
  // Nothing known while the cards module loads (card 0.134.5): no list, no
  // count; use-page-reports.ts reads again once it stands.
  return fromJson<FounderPageReport[]>(reportsAskOr<string, string>({ q: "pageReports", space: spaceId }, "[]"));
}

/**
 * Reads one report as the node sent it; null when it has no form (an id of
 * 36 of `0-9a-f-`, a time `Date.parse` reads). The words are cleaned as the
 * node cleans them, the reasons kept only as the page knows them.
 */
export function readFounderPageReport(spaceId: string, nodeId: string, raw: unknown): FounderPageReport | null {
  return fromJson<FounderPageReport | null>(reportsAsk<string | null>({ q: "founderReport", space: spaceId, node: nodeId, raw: JSON.stringify(raw) ?? null }));
}

/** Keeps a report — once per id, newest first, bounded. True if it was new. */
export function storePageReport(rep: FounderPageReport): boolean {
  const done = reportsAct<boolean>({ op: "pageStore", report: JSON.stringify(rep) });
  if (done.event) {
    try { window.dispatchEvent(new CustomEvent(PAGE_REPORTS_EVENT, { detail: { spaceId: rep.spaceId } })); } catch { /* tests */ }
  }
  return done.ret;
}

/**
 * A `node_report` frame: a page report a house's node sealed to this device.
 * Taken only for a house this device's house identity founded — the server
 * delivers it only to the founder's sessions, this is the second bolt — and
 * opened with that identity's key (the node sealed it to the keys the
 * founder's page packet named).
 */
export async function applyIncomingPageReport(frame: { space_id?: unknown; node_id?: unknown; enc?: unknown }): Promise<boolean> {
  // 4457ag: which frame counts, whose device this is and what the payload is — the core's (card 6 `intake`).
  await reportsReady();
  const at = intakeAsk<{ spaceId: string; nodeId: string } | null>("frame", { frame: { space_id: frame.space_id, node_id: frame.node_id } });
  if (!at) return false;
  const space = loadSpaces().find((x) => x.id === at.spaceId);
  const me = hausIdentity(at.spaceId);
  if (!space || !me || !intakeAsk<boolean>("founder", { space, me: me.deviceId })) return false;
  const payload = await openFromNode(frame.enc, me) as { report?: unknown } | null;
  const what = intakeAsk<"site" | "report" | null>("payload", { payload, spaceId: at.spaceId });
  if (what === "site") {
    if (reportsAct<boolean>({ op: "pageAsk", space: at.spaceId }).ret) {
      void import("@/app/lib/space-site-node").then((m) => m.publishSiteToNodes(at.spaceId)).catch(() => {});
    }
    return false;
  }
  if (what !== "report") return false;
  const rep = readFounderPageReport(at.spaceId, at.nodeId, payload!.report);
  return rep ? storePageReport(rep) : false;
}

const intakeAsk = <R,>(op: string, input: unknown): R => houseAsk<R>("intake", { q: op, input: JSON.stringify(input) });
