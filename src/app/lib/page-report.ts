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
 * WHAT A COPY HOLDS (the evidence, „Als Beweis speichern"): the page exactly as
 * the node served it — with the node's signature `node_proof` over it —, the
 * address, the second it was seen, the part reported and its words, and what
 * the person said. Its FINGERPRINT (SHA-256 of the canonical form below) is
 * the only thing that ever reaches us for a proof: signed by the device in the
 * app (report-proof.ts, with the AL-ID), or only stamped with a time for a
 * copy saved without an account (`POST /evidence/stamp`).
 */

/** The seven reasons (0.1.104 + copyright, 3400g) — the node's `REPORT_REASONS` in the same order. */
export const PAGE_REPORT_REASONS = ["insult", "spam", "inappropriate", "threat", "mobbing", "copyright", "other"] as const;
export type PageReportReason = (typeof PAGE_REPORT_REASONS)[number];

/** The words for them, as the page and the PDF write them (de only, 0.1.104). */
export const PAGE_REPORT_REASON_WORD: Record<PageReportReason, string> = {
  insult: "Beleidigung oder Belästigung",
  spam: "Spam oder Betrug",
  inappropriate: "Nacktbilder, Gewalt oder anderes Unangemessenes",
  threat: "Drohung oder Gefahr",
  mobbing: "Mobbing",
  copyright: "Urheberrecht oder Kopierschutz verletzt",
  other: "Etwas anderes",
};

export const PAGE_REPORT_NOTE_MAX = 4000;
export const PAGE_REPORT_NAME_MAX = 200;
export const PAGE_REPORT_CONTACT_MAX = 200;
export const PAGE_PROOF_VERSION = 1;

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

export function cleanText(value: unknown, max: number): string {
  if (typeof value !== "string") return "";
  return value.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "").trim().slice(0, max);
}

const EMAIL_FORM = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/;
/** An e-mail as the node and our server take it — or "" when it is none. */
export function cleanContact(value: unknown): string {
  const c = cleanText(value, PAGE_REPORT_CONTACT_MAX);
  return EMAIL_FORM.test(c) ? c : "";
}

export function cleanReasons(list: ReadonlyArray<unknown>): PageReportReason[] {
  const out: PageReportReason[] = [];
  for (const r of PAGE_REPORT_REASONS) if (list.includes(r)) out.push(r);
  return out;
}

// ── The node's signature over its page (daemon/public-page.js) ──────────────

/** `canonicalValue` of daemon/wishes-crypto.js — keys sorted, `writeProof` left out. */
export function canonicalValue(value: unknown): string {
  if (value === null || value === undefined) return "null";
  if (typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map(canonicalValue).join(",")}]`;
  const o = value as Record<string, unknown>;
  const parts = Object.keys(o)
    .filter((k) => k !== "writeProof" && o[k] !== undefined)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${canonicalValue(o[k])}`);
  return `{${parts.join(",")}}`;
}

/** `pageProofCanonical` of daemon/public-page.js. */
export function pageProofCanonical(nodeId: string, data: PageData): string {
  const { node_proof: _drop, ...rest } = data;
  void _drop;
  return `aregoland/public-page/v1|${nodeId}|${canonicalValue(rest)}`;
}

function fromB64(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/**
 * Does the node's signature over this page hold? Checked with the key the
 * answer names — which node that key belongs to the app knows from the house
 * (`node_id`); on the web the host is what names it. `null` when the page
 * carries NO signature at all — a page our server still serves (until 3400v)
 * is unsigned, not forged, and must not read like one (3400bz).
 */
export async function verifyNodeProof(data: PageData): Promise<boolean | null> {
  const p = data.node_proof;
  if (!p) return null;
  if (p.v !== 1 || typeof p.node_id !== "string" || typeof p.signature !== "string" || !p.key_jwk) return false;
  try {
    const { kty, crv, x, y } = p.key_jwk;
    if (kty !== "EC" || crv !== "P-256" || !x || !y) return false;
    const key = await crypto.subtle.importKey("jwk", { kty, crv, x, y }, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
    return await crypto.subtle.verify(
      { name: "ECDSA", hash: "SHA-256" }, key,
      fromB64(p.signature) as BufferSource, new TextEncoder().encode(pageProofCanonical(p.node_id, data)) as BufferSource,
    );
  } catch {
    return false;
  }
}

// ── What was seen ───────────────────────────────────────────────────────────

const str = (v: unknown): string => (typeof v === "string" ? v : "");

/** The words of the reported part as the page showed them — „So sah es aus". */
export function pageQuote(data: PageData, target: PageReportTarget): string {
  const blocks = data.site?.blocks ?? {};
  const lines = (...xs: unknown[]) => xs.map(str).filter((x) => x.trim()).join("\n");
  const items = (b: Record<string, unknown> | undefined, ...fields: string[]) =>
    (Array.isArray(b?.items) ? (b!.items as Array<Record<string, unknown>>) : [])
      .map((it) => fields.map((f) => str(it[f])).filter(Boolean).join(" · ")).filter(Boolean).join("\n");
  if (target.kind === "house") return lines(data.space?.name, data.space?.description);
  const b = target.id ? blocks[target.id] : undefined;
  switch (target.id) {
    case "willkommen": return lines(b?.heading, b?.text);
    case "beitreten": return lines(b?.heading, b?.text);
    case "links": return items(b, "title", "url");
    case "angebot": return lines(b?.heading, items(b, "title", "text"));
    case "news": return items(b, "date", "title", "text");
    case "kontakt": return lines(b?.address, b?.phone, b?.email, b?.hours);
    case "termine": return (data.events ?? []).map((e) => [e.event_date, e.event_time, e.title, e.event_location, e.description].map(str).filter(Boolean).join(" · ")).join("\n");
    case "dateien": return (data.downloads ?? []).map((d) => [d.title, d.file_name].map(str).filter(Boolean).join(" · ")).join("\n");
    case "recht": {
      const imp = data.impressum ?? {};
      return lines(imp.name, imp.address, imp.contact, imp.vertretung, imp.register, imp.ustid,
        str(blocks["recht:datenschutz"]?.text), str(blocks["recht:agb"]?.text), str(blocks["recht:widerruf"]?.text));
    }
    default: return b ? canonicalValue(b) : "";
  }
}

// ── The fingerprint ─────────────────────────────────────────────────────────

async function sha256Hex(text: string): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text) as BufferSource);
  return Array.from(new Uint8Array(d), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** The canonical form of a page report — what its fingerprint is taken over. */
export async function pageReportCanonical(r: PageReport): Promise<string> {
  const data = r.snapshot.data;
  return JSON.stringify({
    v: PAGE_PROOF_VERSION,
    kind: "page",
    url: cleanText(r.snapshot.url, 2000),
    host: cleanText(r.snapshot.host, 255),
    slug: cleanText(r.snapshot.slug, 40),
    house: cleanText(r.snapshot.house, 120),
    seenAt: Math.floor(r.snapshot.seenAt / 1000) * 1000,
    target: { kind: r.target.kind, id: r.target.id, title: r.target.title },
    quote: cleanText(pageQuote(data, r.target), 40_000),
    page: await sha256Hex(canonicalValue(data)),
    node: data.node_proof?.node_id && data.node_proof.signature
      ? { id: data.node_proof.node_id, signature: data.node_proof.signature }
      : null,
    reasons: cleanReasons(r.reasons),
    note: cleanText(r.note, PAGE_REPORT_NOTE_MAX),
    name: cleanText(r.name, PAGE_REPORT_NAME_MAX),
    goodFaith: r.goodFaith === true,
    contact: cleanContact(r.contact),
  });
}

export async function pageReportFingerprint(r: PageReport): Promise<string> {
  return sha256Hex(await pageReportCanonical(r));
}

// ── Where it goes ───────────────────────────────────────────────────────────

/** The body of `POST /report` on the node — what the founder gets. Never the reporter's identity. */
export function nodeReportBody(r: PageReport): Record<string, unknown> {
  return {
    target: r.target.kind === "house" ? { kind: "house" } : { kind: "block", id: r.target.id },
    reasons: cleanReasons(r.reasons),
    note: cleanText(r.note, PAGE_REPORT_NOTE_MAX),
    ...(cleanContact(r.contact) ? { contact: cleanContact(r.contact) } : {}),
    ...(r.reasons.includes("copyright") && cleanText(r.name, PAGE_REPORT_NAME_MAX) ? { name: cleanText(r.name, PAGE_REPORT_NAME_MAX) } : {}),
    good_faith: r.reasons.includes("copyright") && r.goodFaith === true,
  };
}

/** The page part of a report to us — `POST /public-report`, and the `page` of `POST /support/report`. */
export function platformPagePart(r: PageReport): Record<string, unknown> {
  const data = r.snapshot.data;
  return {
    url: cleanText(r.snapshot.url, 2000),
    host: cleanText(r.snapshot.host, 255),
    slug: cleanText(r.snapshot.slug, 40),
    house: cleanText(r.snapshot.house, 120),
    space_id: str(data.space?.id).slice(0, 128) || null,
    al_h_id: str(data.space?.al_h_id).slice(0, 32) || null,
    seen_at: Math.floor(r.snapshot.seenAt / 1000) * 1000,
    target: { kind: r.target.kind, id: r.target.id, title: r.target.title },
    quote: cleanText(pageQuote(data, r.target), 4000),
    node_id: str(data.node_proof?.node_id).slice(0, 128) || null,
  };
}

// ── Into the app (3400ab: „In der App öffnen") ──────────────────────────────

/**
 * The report goes into the app in the address FRAGMENT (`#melden=…`): the
 * browser never sends a fragment to any server. Packed with the browser's own
 * gzip (CompressionStream), base64url.
 */
export const HANDOVER_PREFIX = "melden=";
const HANDOVER_MAX = 1_500_000;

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
  const json = new TextEncoder().encode(JSON.stringify({ v: 1, ...r }));
  return HANDOVER_PREFIX + toB64Url(await streamBytes(json, new CompressionStream("gzip")));
}

/** The report from a `#melden=…` fragment — null when it is none or does not read. */
export async function decodeHandover(fragment: string): Promise<PageReport | null> {
  const raw = fragment.replace(/^#/, "");
  if (!raw.startsWith(HANDOVER_PREFIX) || raw.length > HANDOVER_MAX) return null;
  try {
    const bytes = await streamBytes(fromB64Url(raw.slice(HANDOVER_PREFIX.length)), new DecompressionStream("gzip"));
    const o = JSON.parse(new TextDecoder().decode(bytes)) as Partial<PageReport> & { v?: number };
    if (o.v !== 1 || !o.snapshot || !o.target || typeof o.snapshot.data !== "object" || !o.snapshot.data) return null;
    const s = o.snapshot;
    const t = o.target;
    return {
      snapshot: {
        url: cleanText(s.url, 2000), host: cleanText(s.host, 255), slug: cleanText(s.slug, 40), house: cleanText(s.house, 120),
        seenAt: Number.isFinite(s.seenAt) ? Number(s.seenAt) : Date.now(), data: s.data as PageData,
      },
      target: t.kind === "block" && typeof t.id === "string"
        ? { kind: "block", id: t.id.slice(0, 40), title: cleanText(t.title, 120) || null }
        : { kind: "house", id: null, title: null },
      reasons: cleanReasons(Array.isArray(o.reasons) ? o.reasons : []),
      note: cleanText(o.note, PAGE_REPORT_NOTE_MAX),
      name: cleanText(o.name, PAGE_REPORT_NAME_MAX),
      goodFaith: o.goodFaith === true,
      contact: cleanContact(o.contact),
    };
  } catch {
    return null;
  }
}

/** The readable lines of a page report — for the PDF and `meldung.txt` (de, as the page). */
export function pageReportLines(r: PageReport, extra: { fingerprint: string; stampedAt: number | null; nodeOk: boolean | null; alId?: string | null }): string[] {
  const when = (ms: number) => new Date(ms).toISOString().replace("T", " ").slice(0, 19) + " UTC";
  const quote = pageQuote(r.snapshot.data, r.target);
  const lines = [
    "Meldung einer öffentlichen Seite",
    "",
    `Haus: ${r.snapshot.house}`,
    `Adresse: ${r.snapshot.url}`,
    `Gesehen: ${when(r.snapshot.seenAt)}`,
    `Gemeldet: ${r.target.kind === "house" ? "Das ganze Haus" : `Bereich „${r.target.title ?? r.target.id}“`}`,
    `Ausgeliefert von: Knoten ${r.snapshot.host}${r.snapshot.data.node_proof?.node_id ? ` (${r.snapshot.data.node_proof.node_id})` : ""}`,
    `Unterschrift des Knotens: ${extra.nodeOk === null ? "keine – die Seite kam nicht von einem Knoten" : extra.nodeOk ? "geprüft, stimmt" : "stimmt nicht"}`,
    `Gründe: ${r.reasons.length ? r.reasons.map((x) => PAGE_REPORT_REASON_WORD[x]).join(", ") : "—"}`,
    `Notiz: ${r.note || "—"}`,
  ];
  if (r.reasons.includes("copyright")) {
    lines.push(`Name: ${r.name || "—"}`, `Angaben nach bestem Wissen: ${r.goodFaith ? "ja" : "nein"}`);
  }
  if (r.contact) lines.push(`Antwort an: ${r.contact}`);
  lines.push("", "So sah es aus:", ...(quote ? quote.split("\n") : ["—"]), "", "Echtheit");
  if (extra.alId) lines.push(`Gespeichert in der App, unterschrieben für AL-ID ${extra.alId}.`);
  else lines.push("Gespeichert ohne Konto, ohne AL-ID.");
  lines.push(
    extra.stampedAt !== null ? `Prüfwert bei Aregoland bestätigt: ${when(extra.stampedAt)}` : "Prüfwert noch nicht bei Aregoland bestätigt.",
    `Prüfwert (SHA-256): ${extra.fingerprint}`,
    "Prüfen kann es jeder auf aregoland.eu/echtheit.",
  );
  return lines;
}
