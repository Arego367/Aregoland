/**
 * Every request of a report about a house's public page (3400, card 0.1.104) —
 * the one door these sends go through (`send/no-own-fetch`, eslint.config.js).
 * No app stores, no word list: the public page bundle uses it as the app does.
 *
 *   * `POST <node>/report`        — to the FOUNDER, through the house's node
 *     (daemon/public-page.js). Never who reports.
 *   * `POST /public-report`       — to US without an account, for the age rating.
 *   * `POST /evidence/stamp`      — only a copy's fingerprint, for a time.
 *   * `POST /evidence/check`      — what we hold for a fingerprint.
 *   * `GET <node>/public-root`, `<node>/public-space/<slug>` — the house's page,
 *     read for „Melden" in „Häuser entdecken".
 *
 * NOT A ROW IN `DELIVERY_RULES`: like the support message (support-message.ts),
 * these go to a server — ours or the house's node — not to a person, and the
 * person sends them by hand, once, and sees the answer.
 */
import type { PageData, PageSnapshot } from "@/app/lib/page-report";

const TIMEOUT_MS = 20_000;

/**
 * Where our own server answers, seen from a page. On our own addresses the
 * page asks its own origin (nginx passes the routes on); on a node's address
 * it asks ours.
 */
export function aregolandApiBase(host = typeof location === "undefined" ? "" : location.hostname): string {
  return /(^|\.)aregoland\.(eu|de|com)$/.test(host) || host === "localhost" || host === "127.0.0.1" ? "" : "https://aregoland.eu";
}

/**
 * Where the app answers, seen from a page (3405j): on the dev host and on a
 * developer's machine the app beside it, everywhere else the live app. Read
 * from the host only — no house can point „In der App öffnen" or „App öffnen"
 * anywhere else.
 */
export function aregolandAppAddress(
  host = typeof location === "undefined" ? "" : location.hostname,
  origin = typeof location === "undefined" ? "" : location.origin,
): string {
  return host === "dev.aregoland.de" || host === "localhost" || host === "127.0.0.1" ? origin : "https://app.aregoland.eu";
}

/** The HTTP status of one JSON POST, 0 when nothing came back. */
async function postJson(url: string, body: unknown): Promise<{ status: number; json: unknown }> {
  try {
    const res = await fetch(url, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    return { status: res.status, json: await res.json().catch(() => null) };
  } catch {
    return { status: 0, json: null };
  }
}

/** To the founder through the node. `nodeBase` is "" on the node's own page, else `https://<host>`. */
export async function sendReportToNode(nodeBase: string, body: unknown): Promise<number> {
  return (await postJson(`${nodeBase}/report`, body)).status;
}

/** To us, without an account (`POST /public-report`). */
export async function sendPublicReport(apiBase: string, body: unknown): Promise<number> {
  return (await postJson(`${apiBase}/public-report`, body)).status;
}

/** Our time stamp for a copy saved without an account — null when we could not be reached. */
export async function stampEvidence(apiBase: string, fingerprint: string): Promise<number | null> {
  const r = await postJson(`${apiBase}/evidence/stamp`, { fingerprint });
  const at = (r.json as { stamped_at?: unknown } | null)?.stamped_at;
  return r.status === 200 && typeof at === "number" ? at : null;
}

/**
 * What we hold for a fingerprint: the app's confirmation (AL-ID and time,
 * `/support/report-proof`) and/or the time stamp of a copy saved without an
 * account. Never content. `null` when we could not be asked.
 */
export interface EvidenceAnswer {
  proof: { confirmedAt: number; alId: string } | null;
  stampedAt: number | null;
}

export async function evidenceCheck(apiBase: string, fingerprint: string): Promise<EvidenceAnswer | null> {
  const r = await postJson(`${apiBase}/evidence/check`, { fingerprint });
  if (r.status !== 200 || !r.json) return null;
  const j = r.json as { proof?: { confirmed_at?: unknown; al_id?: unknown } | null; stamped_at?: unknown };
  const p = j.proof;
  return {
    proof: p && typeof p.confirmed_at === "number" && typeof p.al_id === "string" ? { confirmedAt: p.confirmed_at, alId: p.al_id } : null,
    stampedAt: typeof j.stamped_at === "number" ? j.stamped_at : null,
  };
}

/**
 * A house's page fetched from its node — „Melden" in „Häuser entdecken"
 * (card 0.1.104 ⑦). `pageUrl` is the node's page address the search row
 * carries; the node names its house at `/public-root`. Null when the node does
 * not answer or its answer has no page.
 */
export async function fetchNodePage(pageUrl: string, house: string): Promise<PageSnapshot | null> {
  try {
    // 6598u: the address may carry a path (the test node under
    // aregoland.de/testknoten123) — the node's doors stand below it.
    const base = new URL(pageUrl.replace(/\/*$/, "/"));
    if (base.protocol !== "https:") return null;
    const root = await fetch(new URL("public-root", base), { signal: AbortSignal.timeout(15_000) });
    const slug = root.ok ? String(((await root.json()) as { slug?: unknown }).slug ?? "") : "";
    if (!/^[a-z0-9][a-z0-9_-]{1,38}[a-z0-9]$/.test(slug)) return null;
    const res = await fetch(new URL(`public-space/${slug}`, base), { signal: AbortSignal.timeout(15_000) });
    if (!res.ok) return null;
    const data = (await res.json()) as PageData;
    if (!data || typeof data !== "object" || !data.space) return null;
    return { url: base.href, host: base.host, slug, house: data.space.name || house, seenAt: Date.now(), data };
  } catch {
    return null;
  }
}
