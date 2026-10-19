/**
 * Uploads the vault extension to Firefox Add-ons (AMO, addons.mozilla.org) —
 * 597dv. Our own client of AMO's API v5, no web-ext: a JWT (HS256) per request,
 * then
 *
 *   1. the package:   POST /addons/upload/ (multipart, channel listed), wait
 *                     until AMO has validated it — errors are printed, nothing
 *                     else happens
 *   2. the add-on:    the first time POST /addons/addon/ with name, summary,
 *                     description, category and the version (license, notes for
 *                     the reviewer); afterwards POST /addons/addon/<guid>/versions/
 *   3. the source:    PATCH the version with the source archive (multipart) — AMO
 *                     wants it for every bundled extension, and the reviewer
 *                     rebuilds from it
 *
 * Texts come from extension/store/listing.json (the same file Edge and Chrome
 * use). The key comes from the environment only (AMO_JWT_ISSUER, AMO_JWT_SECRET
 * — on the build server /root/Aregoland/secrets/amo.env, read by
 * desktop/extension-firefox-release.sh); it is never printed.
 *
 * Run: npx tsx scripts/amo-upload.ts <firefox.zip> <source.zip>
 * Env: AMO_JWT_ISSUER, AMO_JWT_SECRET; optional AMO_API (default the live API),
 *      AMO_LICENSE (default all-rights-reserved — the repo carries no licence file).
 */
import { createHmac, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

/** The add-on id the Firefox manifest carries (extension/manifest.ts). */
export const AMO_GUID = "tresor@aregoland.eu";

function b64url(data: Buffer | string): string {
  return Buffer.from(data).toString("base64").replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
}

/** AMO's JWT: HS256 over {iss, jti, iat, exp}; AMO takes at most 5 minutes of life. */
export function amoJwt(issuer: string, secret: string, nowSec = Math.floor(Date.now() / 1000), jti: string = randomUUID()): string {
  const head = b64url(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const body = b64url(JSON.stringify({ iss: issuer, jti, iat: nowSec, exp: nowSec + 60 }));
  const sig = b64url(createHmac("sha256", secret).update(`${head}.${body}`).digest());
  return `${head}.${body}.${sig}`;
}

interface Listing {
  name: string;
  approvalNotes?: string;
  certificationNotes: string;
  listing: Record<string, { shortDescription: string; description: string }>;
}

/**
 * The listing's language → AMO's locale code. AMO takes Mozilla's locales:
 * `de` as is, but English only as `en-US`/`en-GB` (`en` alone is refused —
 * the first press, 597ea).
 */
export function amoLocale(lang: string): string {
  return lang === "en" ? "en-US" : lang;
}

/** The body of „create the add-on" — everything AMO needs for a listed add-on. */
export function addonCreateBody(listing: Listing, uploadUuid: string, license: string): Record<string, unknown> {
  const tr = (pick: (l: { shortDescription: string; description: string }) => string) =>
    Object.fromEntries(Object.entries(listing.listing).map(([lang, l]) => [amoLocale(lang), pick(l)]));
  return {
    default_locale: "de",
    name: Object.fromEntries(Object.keys(listing.listing).map((lang) => [amoLocale(lang), listing.name])),
    summary: tr((l) => l.shortDescription),
    description: tr((l) => l.description),
    categories: { firefox: ["privacy-security"] },
    version: versionBody(listing, uploadUuid, license),
  };
}

export function versionBody(listing: Listing, uploadUuid: string, license: string): Record<string, unknown> {
  return { upload: uploadUuid, license, approval_notes: listing.certificationNotes };
}

// ── the HTTP side ────────────────────────────────────────────────────────────

class Amo {
  constructor(
    private api: string,
    private issuer: string,
    private secret: string,
  ) {}

  async call(method: string, path: string, body?: FormData | Record<string, unknown>): Promise<{ status: number; json: Record<string, unknown> }> {
    const headers: Record<string, string> = { Authorization: `JWT ${amoJwt(this.issuer, this.secret)}` };
    let payload: FormData | string | undefined;
    if (body instanceof FormData) payload = body;
    else if (body) {
      payload = JSON.stringify(body);
      headers["Content-Type"] = "application/json";
    }
    const res = await fetch(`${this.api}${path}`, { method, headers, body: payload });
    const text = await res.text();
    let json: Record<string, unknown> = {};
    try {
      json = text ? (JSON.parse(text) as Record<string, unknown>) : {};
    } catch {
      json = { raw: text.slice(0, 500) };
    }
    return { status: res.status, json };
  }
}

function fileForm(field: string, path: string, extra: Record<string, string> = {}): FormData {
  const form = new FormData();
  form.append(field, new Blob([new Uint8Array(readFileSync(path))]), basename(path));
  for (const [k, v] of Object.entries(extra)) form.append(k, v);
  return form;
}

function fail(msg: string, detail?: unknown): never {
  console.error(`[amo] ${msg}${detail ? `\n${JSON.stringify(detail, null, 2).slice(0, 4000)}` : ""}`);
  process.exit(1);
}

async function main(): Promise<void> {
  const [zip, source] = process.argv.slice(2);
  if (!zip || !source) {
    console.error("usage: npx tsx scripts/amo-upload.ts <firefox.zip> <source.zip>");
    process.exit(2);
  }
  const issuer = process.env.AMO_JWT_ISSUER ?? "";
  const secret = process.env.AMO_JWT_SECRET ?? "";
  if (!issuer || !secret) fail("AMO_JWT_ISSUER / AMO_JWT_SECRET missing");
  const api = (process.env.AMO_API || "https://addons.mozilla.org/api/v5").replace(/\/$/, "");
  const license = process.env.AMO_LICENSE || "all-rights-reserved";
  const ROOT = resolve(import.meta.dirname, "..");
  const listing = JSON.parse(readFileSync(join(ROOT, "extension/store/listing.json"), "utf8")) as Listing;
  const amo = new Amo(api, issuer, secret);

  // 1. the package
  const up = await amo.call("POST", "/addons/upload/", fileForm("upload", zip, { channel: "listed" }));
  if (up.status >= 300 || typeof up.json.uuid !== "string") fail(`upload refused (HTTP ${up.status})`, up.json);
  const uuid = up.json.uuid as string;
  console.log(`[amo] uploaded ${basename(zip)} → ${uuid}, waiting for AMO's validation …`);
  let state = up.json;
  for (let i = 0; i < 60 && !state.processed; i++) {
    await new Promise((r) => setTimeout(r, 5000));
    state = (await amo.call("GET", `/addons/upload/${uuid}/`)).json;
  }
  if (!state.processed) fail("AMO did not finish validating within 5 minutes — run again later");
  if (!state.valid) fail("AMO's validation refused the package", (state.validation as Record<string, unknown> | undefined)?.messages ?? state.validation);
  console.log("[amo] validation passed");

  // 2. the add-on, or a new version of it
  const existing = await amo.call("GET", `/addons/addon/${encodeURIComponent(AMO_GUID)}/`);
  let versionId: unknown;
  if (existing.status === 404) {
    const created = await amo.call("POST", "/addons/addon/", addonCreateBody(listing, uuid, license));
    if (created.status >= 300) fail(`creating the add-on refused (HTTP ${created.status})`, created.json);
    console.log(`[amo] add-on ${AMO_GUID} created`);
    // A new listed add-on has no current version until Mozilla approved it — ask for the newest.
    const list = await amo.call("GET", `/addons/addon/${encodeURIComponent(AMO_GUID)}/versions/?filter=all_with_unlisted`);
    versionId = ((list.json.results as Array<Record<string, unknown>> | undefined) ?? [])[0]?.id;
  } else if (existing.status < 300) {
    const v = await amo.call("POST", `/addons/addon/${encodeURIComponent(AMO_GUID)}/versions/`, versionBody(listing, uuid, license));
    if (v.status >= 300) fail(`new version refused (HTTP ${v.status})`, v.json);
    versionId = v.json.id;
    console.log(`[amo] version ${String(v.json.version)} added`);
  } else {
    fail(`looking up ${AMO_GUID} failed (HTTP ${existing.status})`, existing.json);
  }
  if (versionId === undefined || versionId === null) fail("AMO named no version id — add the source by hand in the developer hub");

  // 3. the source
  const src = await amo.call("PATCH", `/addons/addon/${encodeURIComponent(AMO_GUID)}/versions/${String(versionId)}/`, fileForm("source", source));
  if (src.status >= 300) fail(`source upload refused (HTTP ${src.status})`, src.json);
  console.log(`[amo] source ${basename(source)} attached — the version waits for Mozilla's review`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main().catch((e: unknown) => fail(e instanceof Error ? e.message : String(e)));
}
