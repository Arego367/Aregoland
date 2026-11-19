/**
 * A report about a house's public page (3400, card 0.1.104 „Public pages and
 * houses"). The page lies on the house's NODE (3400q), so a report goes to the
 * founder through his node (`POST /report` there, daemon/public-page.js) and,
 * only if the person ticks „Aregoland", to us for a platform matter — the age
 * rating (`POST /public-report`, or in the app `POST /support/report`).
 *
 * PURE: no app stores, no identity, no word list — the public page bundle
 * (vite.public.config.ts) and the app both use it, and the smoke holds the
 * node proof against the daemon's own code byte for byte.
 *
 * 4457ab: the rules are the core's (`core/src/page_report.rs`), asked through
 * its own small module (`core/page-core.ts`, card 0.134.5) — a window that
 * reports awaits `loadPageCore()` first. Here stay the handover's packing
 * (gzip, base64url, the fragment's own checks) and the clock.
 *
 * WHAT A COPY HOLDS (the evidence, „Als Beweis speichern"): the page exactly as
 * the node served it — with the node's signature `node_proof` over it —, the
 * address, the second it was seen, the part reported and its words, and what
 * the person said. Its FINGERPRINT (SHA-256 of the canonical form below) is
 * the only thing that ever reaches us for a proof: signed by the device in the
 * app (report-proof.ts, with the AL-ID), or only stamped with a time for a
 * copy saved without an account (`POST /evidence/stamp`).
 */

import { filledOnTouch } from "@/app/lib/core/lazy-table";
import { loadPageCore, pageAsk } from "@/app/lib/core/page-core";

export { loadPageCore } from "@/app/lib/core/page-core";

export type PageReportReason = "insult" | "spam" | "inappropriate" | "threat" | "mobbing" | "copyright" | "other";

interface Tables { reasons: PageReportReason[]; words: Record<PageReportReason, string>; note: number; name: number; contact: number }
const tables = (): Tables => pageAsk<Tables>("tables", {});

/** The seven reasons (0.1.104 + copyright, 3400g) — the node's `REPORT_REASONS` in the same order. */
export const PAGE_REPORT_REASONS: readonly PageReportReason[] = filledOnTouch<PageReportReason[]>([], (t) => {
  t.push(...tables().reasons);
});

/** The words for them, as the page and the PDF write them (de only, 0.1.104). */
export const PAGE_REPORT_REASON_WORD: Record<PageReportReason, string> = filledOnTouch({} as Record<PageReportReason, string>, (t) => {
  Object.assign(t, tables().words);
});

/** The limits of the note, the name and the e-mail. */
export const PAGE_REPORT_LIMITS: { note: number; name: number; contact: number } = filledOnTouch({ note: 0, name: 0, contact: 0 }, (t) => {
  const { note, name, contact } = tables();
  Object.assign(t, { note, name, contact });
});

/** What is reported: the whole house, or one Bereich of its page (`#<id>`). */
export interface PageReportTarget {
  kind: "house" | "block";
  /** The Bereich's id (`willkommen`, `termine`, `recht`, …) — null for the house. */
  id: string | null;
  /** Its title as the page showed it — null for the house. */
  title: string | null;
}

/** The page as one visitor saw it. `data` is the node's answer as it came, with `node_proof`. */
export interface PageSnapshot {
  /** The page's address in the browser at that moment. */
  url: string;
  host: string;
  slug: string;
  house: string;
  /** When it was seen — ms since 1970, to the second. */
  seenAt: number;
  data: PageData;
}

/** The fields of a page answer this module reads; the rest is carried as it came. */
export interface PageData {
  slug?: string;
  space?: { id?: string; name?: string; description?: string; al_h_id?: string | null } | null;
  impressum?: Record<string, string | undefined>;
  events?: Array<{ post_id?: string; title?: string; event_date?: string; event_time?: string | null; event_location?: string | null; description?: string | null }>;
  downloads?: Array<{ entry_id?: string; title?: string; file_name?: string; content_hash?: string }>;
  site?: { blocks?: Record<string, Record<string, unknown> | undefined> };
  node_proof?: { v?: number; node_id?: string; key_jwk?: JsonWebKey; signature?: string } | null;
  [k: string]: unknown;
}

/** What the person says — all optional (3375au). */
export interface PageReportFields {
  reasons: ReadonlyArray<PageReportReason>;
  note: string;
  /** With „Urheberrecht": the name and the good-faith tick (DSA Art. 16(2)). */
  name: string;
  goodFaith: boolean;
  /** An e-mail for an answer, if given. */
  contact: string;
}

export interface PageReport extends PageReportFields {
  snapshot: PageSnapshot;
  target: PageReportTarget;
}

// ── Cleaning, the same way on every side ────────────────────────────────────

export const cleanText = (value: unknown, max: number): string => pageAsk("cleanText", { value, max });
/** An e-mail as the node and our server take it — or "" when it is none. */
export const cleanContact = (value: unknown): string => pageAsk("cleanContact", { value });
export const cleanReasons = (list: ReadonlyArray<unknown>): PageReportReason[] => pageAsk("cleanReasons", { list });

// ── The node's signature over its page (daemon/public-page.js) ──────────────

/** `canonicalValue` of daemon/wishes-crypto.js — keys sorted, `writeProof` left out. */
export const canonicalValue = (value: unknown): string => pageAsk("canonical", { value });
/** `pageProofCanonical` of daemon/public-page.js. */
export const pageProofCanonical = (nodeId: string, data: PageData): string => pageAsk("proofCanonical", { nodeId, data });

/**
 * Does the node's signature over this page hold? `null` when the page
 * carries NO signature at all — a page our server still serves (until 3400v)
 * is unsigned, not forged, and must not read like one (3400bz).
 */
export async function verifyNodeProof(data: PageData): Promise<boolean | null> {
  await loadPageCore();
  return pageAsk("verify", { data });
}

// ── What was seen ───────────────────────────────────────────────────────────

/** The words of the reported part as the page showed them — „So sah es aus". */
export const pageQuote = (data: PageData, target: PageReportTarget): string => pageAsk("quote", { data, target });

// ── The fingerprint ─────────────────────────────────────────────────────────

/** The canonical form of a page report — what its fingerprint is taken over. */
export async function pageReportCanonical(r: PageReport): Promise<string> {
  await loadPageCore();
  return pageAsk("reportCanonical", { report: r });
}

export async function pageReportFingerprint(r: PageReport): Promise<string> {
  await loadPageCore();
  return pageAsk("fingerprint", { report: r });
}

// ── Where it goes ───────────────────────────────────────────────────────────

/** The body of `POST /report` on the node — what the founder gets. Never the reporter's identity. */
export const nodeReportBody = (r: PageReport): Record<string, unknown> => pageAsk("nodeBody", { report: r });

/** The page part of a report to us — `POST /public-report`, and the `page` of `POST /support/report`. */
export const platformPagePart = (r: PageReport): Record<string, unknown> => pageAsk("platformPart", { report: r });

// ── Into the app (3400ab: „In der App öffnen") ──────────────────────────────

/**
 * The report goes into the app in the address FRAGMENT (`#melden=…`): the
 * browser never sends a fragment to any server. Packed with the browser's own
 * gzip (CompressionStream), base64url.
 */
export const HANDOVER_PREFIX = "melden=";
const HANDOVER_MAX = 1_500_000;

function fromB64(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
function toB64Url(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function fromB64Url(s: string): Uint8Array {
  return fromB64(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4));
}

async function streamBytes(input: Uint8Array, stream: CompressionStream | DecompressionStream): Promise<Uint8Array> {
  const out = new Response(new Blob([input as BlobPart]).stream().pipeThrough(stream));
  return new Uint8Array(await out.arrayBuffer());
}

export async function encodeHandover(r: PageReport): Promise<string> {
  await loadPageCore();
  const json = new TextEncoder().encode(pageAsk<string>("handoverText", { report: r }));
  return HANDOVER_PREFIX + toB64Url(await streamBytes(json, new CompressionStream("gzip")));
}

/** The report from a `#melden=…` fragment — null when it is none or does not read. */
export async function decodeHandover(fragment: string): Promise<PageReport | null> {
  const raw = fragment.replace(/^#/, "");
  if (!raw.startsWith(HANDOVER_PREFIX) || raw.length > HANDOVER_MAX) return null;
  let value: unknown;
  try {
    const bytes = await streamBytes(fromB64Url(raw.slice(HANDOVER_PREFIX.length)), new DecompressionStream("gzip"));
    value = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return null;
  }
  await loadPageCore();
  return pageAsk<PageReport | null>("handoverRead", { value, now: Date.now() });
}

/** The readable lines of a page report — for the PDF and `meldung.txt` (de, as the page). */
export const pageReportLines = (r: PageReport, extra: { fingerprint: string; stampedAt: number | null; nodeOk: boolean | null; alId?: string | null }): string[] =>
  pageAsk("lines", { report: r, extra });
