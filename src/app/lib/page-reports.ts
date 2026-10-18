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
import { localKeyFamily, readLocalList, writeLocalList } from "@/app/lib/local-store";
import { openFromNode } from "@/app/lib/space-wishes-node";
import { PAGE_REPORT_REASONS, cleanContact, cleanText, type PageReportReason } from "@/app/lib/page-report";
import { hausIdentity } from "@/app/lib/identities/haus-identity";
import { findSpaceMember, loadSpaces, type Space } from "@/app/lib/spaces-domain";

const PAGE_REPORTS = localKeyFamily("aregoland_page_reports_", {
  travels: "sender",
  how: "Der Knoten des Hauses stellt jede Meldung zur öffentlichen Seite jedem Gerät des Gründers selbst zu (report_to) und schickt alle noch einmal, wenn ein Gerät danach fragt.",
});

/** A node's ask for the page is answered at most this often per house. */
const ASK_PAUSE_MS = 5 * 60_000;
const askedAt = new Map<string, number>();

/** Fired after a page report arrived for any house. */
export const PAGE_REPORTS_EVENT = "aregoland-page-reports-changed";
const KEEP_MAX = 500;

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
  return readLocalList<FounderPageReport>(PAGE_REPORTS(spaceId));
}

/** Reads one report as the node sent it; null when it has no form. */
export function readFounderPageReport(spaceId: string, nodeId: string, raw: unknown): FounderPageReport | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const id = typeof r.id === "string" && /^[0-9a-f-]{36}$/.test(r.id) ? r.id : "";
  const receivedAt = typeof r.received_at === "string" && Number.isFinite(Date.parse(r.received_at)) ? r.received_at : "";
  if (!id || !receivedAt) return null;
  const t = (r.target && typeof r.target === "object" ? r.target : {}) as Record<string, unknown>;
  const kind = t.kind === "block" || t.kind === "file" || t.kind === "event" ? t.kind : "house";
  return {
    id, spaceId, nodeId, receivedAt,
    target: {
      kind,
      id: kind === "house" ? null : cleanText(t.id, 128) || null,
      title: kind === "house" ? null : cleanText(t.title, 120) || null,
    },
    quote: cleanText(r.quote, 500),
    reasons: Array.isArray(r.reasons) ? PAGE_REPORT_REASONS.filter((x) => (r.reasons as unknown[]).includes(x)) : [],
    note: cleanText(r.note, 4000),
    contact: cleanContact(r.contact) || null,
    name: cleanText(r.name, 200) || null,
    goodFaith: r.good_faith === true,
  };
}

/** Keeps a report — once per id, newest first, bounded. True if it was new. */
export function storePageReport(rep: FounderPageReport): boolean {
  const list = loadPageReports(rep.spaceId);
  if (list.some((x) => x.id === rep.id)) return false;
  const next = [rep, ...list].sort((a, b) => b.receivedAt.localeCompare(a.receivedAt)).slice(0, KEEP_MAX);
  writeLocalList(PAGE_REPORTS(rep.spaceId), next);
  try { window.dispatchEvent(new CustomEvent(PAGE_REPORTS_EVENT, { detail: { spaceId: rep.spaceId } })); } catch { /* tests */ }
  return true;
}

/**
 * A `node_report` frame: a page report a house's node sealed to this device.
 * Taken only for a house this device's house identity founded — the server
 * delivers it only to the founder's sessions, this is the second bolt — and
 * opened with that identity's key (the node sealed it to the keys the
 * founder's page packet named).
 */
export async function applyIncomingPageReport(frame: { space_id?: unknown; node_id?: unknown; enc?: unknown }): Promise<boolean> {
  const spaceId = typeof frame.space_id === "string" ? frame.space_id : "";
  const nodeId = typeof frame.node_id === "string" ? frame.node_id : "";
  if (!spaceId || !nodeId) return false;
  const space = loadSpaces().find((x) => x.id === spaceId);
  const me = hausIdentity(spaceId);
  if (!space || !me || !isSpaceFounderDevice(space, me.deviceId)) return false;
  const payload = await openFromNode(frame.enc, me) as { kind?: unknown; op?: unknown; space_id?: unknown; report?: unknown } | null;
  // 3400u: the node asks for the page (it was offline or is new) — the founder's
  // device hands it the whole page again, at most once in a while.
  if (payload?.kind === "public-site" && payload.op === "request" && payload.space_id === spaceId) {
    const last = askedAt.get(spaceId) ?? 0;
    if (Date.now() - last > ASK_PAUSE_MS) {
      askedAt.set(spaceId, Date.now());
      void import("@/app/lib/space-site-node").then((m) => m.publishSiteToNodes(spaceId)).catch(() => {});
    }
    return false;
  }
  if (!payload || payload.kind !== "public-report" || payload.op !== "report" || payload.space_id !== spaceId) return false;
  const rep = readFounderPageReport(spaceId, nodeId, payload.report);
  return rep ? storePageReport(rep) : false;
}

/** Is this device (an id of mine in this house) the founder's? The Wünsche's same rule. */
function isSpaceFounderDevice(space: Space, deviceId: string): boolean {
  if (!space.founderId || !deviceId) return false;
  if (deviceId === space.founderId) return true;
  const m = findSpaceMember(space.members, deviceId);
  return !!m && m.deviceId === space.founderId;
}
