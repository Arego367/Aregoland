/**
 * The founder's own page (3400cw, card 0.1.102 „Webseite only with a node and
 * the founder's own domain", 6.73; Aras 3400q: a public page lies only with the
 * founder's node, never with us).
 *
 * Until 3400cw the Webseite blocks lay on our server (`public_space_site`) and
 * the app read them back from there. Now they lie HERE, on the founder's
 * devices, and go from here to the house's node (`space-site-node.ts`). Nothing
 * of the page waits at our server any more.
 *
 * WHERE: the pot `house_site` — one entry per block (`<house>|<block>`), so two
 * of the founder's devices editing two different blocks do not overwrite each
 * other, and one `<house>|#page` entry with what the page needs beside its
 * blocks (the short name it stands under, the Impressum taken over from the old
 * address request, the addresses last seen). The pot goes encrypted to the
 * founder's own devices and the Nest like every pot; the server sees nothing.
 *
 * WHAT IS CHECKED: what our server checked when it still stored the blocks — the
 * same refusals under the same codes (`SitePublishErrorCode`), the same cleaning
 * (only the fields a block knows, cut to their limit). The node checks again
 * before it serves (daemon/public-page.js); this is the first bolt, not the last.
 *
 * TAKING OVER (once per house): a founder whose blocks still lie at our server
 * reads them once from there into this store (`takeOverFromServer`), with the
 * short name and the Impressum snapshot. After that the store is the truth; our
 * server's copy goes in 3400cy.
 */

import { definePot, registerJsonArrayPot, syncUpsert } from "@/app/lib/sync-engine";
import { localKey, readLocalList, writeLocal } from "@/app/lib/local-store";
import { SITE_LIMITS, SITE_OFFEN_BAUSTEINE, type SiteBlockId, type SiteBlockPayload } from "@/app/lib/space-site-publish";

export const POT_HOUSE_SITE = definePot<SiteEntry>("house_site");

const SITE_KEY = localKey("aregoland_house_site", { travels: "pot", pot: "house_site" });

/** Fired after the store changed (own write or one that came from an own device). */
export const SITE_STORE_CHANGED = "aregoland-house-site-changed";

/** The entry beside the blocks — `<house>|#page`. */
export const PAGE_ENTRY = "#page";

export interface SitePageMeta {
  /** The short name the page answers to (`/<slug>`, `/public-space/<slug>`), lower case. */
  slug?: string;
  /** The Impressum the old address request carried — stands while no `impressum` block does. */
  impressumSnapshot?: SiteBlockPayload;
  /** The addresses our server named last (until 3400cx/cy), so the settings show them offline too. */
  adressen?: Array<{ slug: string; art: string; ruhtSeit?: string | null; laeuftBis?: string | null }>;
  /** The blocks were read once from our server into this store. */
  takenOver?: boolean;
}

export interface SiteEntry {
  /** `<house>|<block>` or `<house>|#page`. */
  id: string;
  spaceId: string;
  blockId: SiteBlockId | typeof PAGE_ENTRY;
  enabled?: boolean;
  payload?: SiteBlockPayload;
  page?: SitePageMeta;
  updatedAt: string;
}

const entryId = (spaceId: string, blockId: string): string => `${spaceId}|${blockId}`;

function readAll(): SiteEntry[] {
  return readLocalList<SiteEntry>(SITE_KEY);
}

function notify(): void {
  if (typeof window === "undefined") return;
  try { window.dispatchEvent(new Event(SITE_STORE_CHANGED)); } catch { /* noop */ }
}

function put(entry: SiteEntry): boolean {
  const all = readAll();
  const i = all.findIndex((e) => e.id === entry.id);
  if (i >= 0) all[i] = entry; else all.push(entry);
  if (!writeLocal(SITE_KEY, JSON.stringify(all))) return false;
  syncUpsert(POT_HOUSE_SITE, entry);
  notify();
  return true;
}

// ── Cleaning and checking (what our server did until 3400cw) ───────────────

/** Only `https:`, a host, no credentials — what may become a link on the open web. */
export function siteUrlIsHttps(url: unknown): boolean {
  if (typeof url !== "string" || url.length > 2_000) return false;
  let u: URL;
  try { u = new URL(url); } catch { return false; }
  return u.protocol === "https:" && !!u.hostname && !u.username && !u.password;
}

/** Exactly our invitation form — six characters of the short-code alphabet. */
export function siteInviteIsOurs(url: unknown): boolean {
  return typeof url === "string" && /^https:\/\/app\.aregoland\.eu\/\?invite=[A-HJ-NP-Z2-9]{6}$/.test(url);
}

/** Every `links` row with content has a title and an https address. Checked on the RAW payload. */
function linksValid(raw: SiteBlockPayload): boolean {
  return (raw.items ?? []).every((e) => {
    if (!e || typeof e !== "object") return true;
    const title = typeof e.title === "string" ? e.title.trim() : "";
    const url = typeof e.url === "string" ? e.url.trim() : "";
    if (!title && !url) return true;
    return !!title && title.length <= 120 && siteUrlIsHttps(url);
  });
}

/**
 * A fresh structure with exactly the fields the block knows, each cut to its
 * limit — never the object that came in. An empty list row is no row; a link
 * without a valid address or title never goes out; an invitation not in our
 * form is emptied.
 */
export function cleanSitePayload(blockId: SiteBlockId, raw: unknown): SiteBlockPayload {
  const spec = SITE_LIMITS[blockId];
  const src = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const fields = Object.entries(spec.felder);
  const offen = SITE_OFFEN_BAUSTEINE.includes(blockId) && typeof src.open === "boolean" ? { open: src.open } : {};
  if (spec.maxEintraege > 0) {
    const items: NonNullable<SiteBlockPayload["items"]> = [];
    for (const row of Array.isArray(src.items) ? src.items.slice(0, spec.maxEintraege) : []) {
      if (!row || typeof row !== "object" || Array.isArray(row)) continue;
      const clean: Record<string, string> = {};
      let any = false;
      for (const [f, max] of fields) {
        const v = typeof (row as Record<string, unknown>)[f] === "string" ? ((row as Record<string, string>)[f]).slice(0, max) : "";
        clean[f] = v;
        if (v) any = true;
      }
      if (!any) continue;
      if (blockId === "links") {
        clean.url = clean.url.trim();
        if (!clean.title.trim() || !siteUrlIsHttps(clean.url)) continue;
      }
      items.push(clean);
    }
    const out: SiteBlockPayload = { items, ...offen };
    for (const [f, max] of Object.entries(spec.kopf ?? {})) {
      (out as Record<string, unknown>)[f] = typeof src[f] === "string" ? (src[f] as string).slice(0, max) : "";
    }
    return out;
  }
  const out: Record<string, unknown> = {};
  for (const [f, max] of fields) out[f] = typeof src[f] === "string" ? (src[f] as string).slice(0, max) : "";
  if (blockId === "beitreten" && !siteInviteIsOurs(out.invite)) out.invite = "";
  return { ...(out as SiteBlockPayload), ...offen };
}

/** Does the CLEANED block carry anything? */
export function cleanBlockHasContent(blockId: SiteBlockId, clean: SiteBlockPayload): boolean {
  const spec = SITE_LIMITS[blockId];
  if (spec.maxEintraege > 0) return Array.isArray(clean.items) && clean.items.length > 0;
  return Object.keys(spec.felder).some((f) => String((clean as Record<string, unknown>)[f] ?? "").trim() !== "");
}

/** Blocks that may be on while empty: pure switches, and the Impressum (it falls back to its snapshot). */
function mayBeOnEmpty(blockId: SiteBlockId): boolean {
  return blockId === "impressum" || Object.keys(SITE_LIMITS[blockId].felder).length === 0;
}

export type SiteCheck =
  | { ok: true; clean: SiteBlockPayload }
  | { ok: false; code: "impressum_locked" | "link_invalid" | "invite_invalid" | "beitreten_incomplete" | "block_empty" | "unknown_block" };

/** The checks a block passes before it is kept — the codes our server answered with. */
export function checkSiteBlock(blockId: string, enabled: boolean, raw: SiteBlockPayload): SiteCheck {
  if (!Object.prototype.hasOwnProperty.call(SITE_LIMITS, blockId)) return { ok: false, code: "unknown_block" };
  const id = blockId as SiteBlockId;
  // § 5 DDG: the Impressum cannot be switched off — refused, never silently turned on.
  if (id === "impressum" && !enabled) return { ok: false, code: "impressum_locked" };
  const payload = raw && typeof raw === "object" ? raw : {};
  if (id === "links" && !linksValid(payload)) return { ok: false, code: "link_invalid" };
  if (id === "beitreten") {
    const invite = typeof payload.invite === "string" ? payload.invite : "";
    if (invite && !siteInviteIsOurs(invite)) return { ok: false, code: "invite_invalid" };
    const all = [payload.heading, payload.text].every((v) => typeof v === "string" && v.trim() !== "") && !!invite;
    if (enabled && !all) return { ok: false, code: "beitreten_incomplete" };
  }
  const clean = cleanSitePayload(id, payload);
  // Switching ON an empty block publishes nothing empty; switching off and emptying always goes.
  if (enabled && !mayBeOnEmpty(id) && !cleanBlockHasContent(id, clean)) return { ok: false, code: "block_empty" };
  return { ok: true, clean };
}

// ── Reading and writing ────────────────────────────────────────────────────

export interface SiteBlockState {
  enabled: boolean;
  payload: SiteBlockPayload;
  updatedAt?: string;
}

/** Every block this device keeps for the house, switched off ones included. */
export function readSiteBlocks(spaceId: string): Record<string, SiteBlockState> {
  const out: Record<string, SiteBlockState> = {};
  for (const e of readAll()) {
    if (e.spaceId !== spaceId || e.blockId === PAGE_ENTRY) continue;
    out[e.blockId] = { enabled: e.enabled === true, payload: e.payload ?? {}, updatedAt: e.updatedAt };
  }
  return out;
}

export function readSitePage(spaceId: string): SitePageMeta {
  return readAll().find((e) => e.id === entryId(spaceId, PAGE_ENTRY))?.page ?? {};
}

/** Keeps one checked, cleaned block. `false` when the device store would not take it. */
export function keepSiteBlock(spaceId: string, blockId: SiteBlockId, enabled: boolean, clean: SiteBlockPayload): boolean {
  return put({
    id: entryId(spaceId, blockId), spaceId, blockId, enabled, payload: clean, updatedAt: new Date().toISOString(),
  });
}

/** Merges `patch` into the house's page entry. */
export function keepSitePage(spaceId: string, patch: SitePageMeta): boolean {
  const page = { ...readSitePage(spaceId), ...patch };
  return put({ id: entryId(spaceId, PAGE_ENTRY), spaceId, blockId: PAGE_ENTRY, page, updatedAt: new Date().toISOString() });
}

/**
 * Takes the blocks our server still holds into this store — once per house.
 * A block this store already has (written here, or come from an own device)
 * stays: the device is the newer truth. Cleaned like every write.
 */
export function takeOverFromServer(
  spaceId: string,
  server: { blocks: Record<string, { enabled: boolean; payload: SiteBlockPayload }>; impressumSnapshot: SiteBlockPayload; slug: string | null },
): void {
  const have = readSiteBlocks(spaceId);
  for (const [id, st] of Object.entries(server.blocks)) {
    if (have[id] || !Object.prototype.hasOwnProperty.call(SITE_LIMITS, id)) continue;
    keepSiteBlock(spaceId, id as SiteBlockId, st.enabled, cleanSitePayload(id as SiteBlockId, st.payload));
  }
  const page = readSitePage(spaceId);
  keepSitePage(spaceId, {
    takenOver: true,
    slug: page.slug ?? server.slug ?? undefined,
    impressumSnapshot: page.impressumSnapshot ?? cleanSitePayload("impressum", server.impressumSnapshot),
  });
}

let wired = false;

export function initSiteStore(): void {
  if (wired) return;
  wired = true;
  registerJsonArrayPot<SiteEntry>({
    pot: POT_HOUSE_SITE,
    storageKey: SITE_KEY,
    // A block that came from another of my devices was handed to the node
    // there already — nothing to send from here.
    changeEvents: [SITE_STORE_CHANGED],
  });
}
