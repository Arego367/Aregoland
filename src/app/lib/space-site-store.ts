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
 * TAKING OVER: until 3400cy a founder's device read the blocks our server
 * still held once into this store, with the short name and the Impressum
 * snapshot. The server's copy is gone since; the store is the only one.
 */

import { definePot, registerJsonArrayPot, syncUpsert } from "@/app/lib/sync-engine";
import { localKey } from "@/app/lib/local-store";
import { loadOwnLinkedDeviceIds } from "@/app/lib/device-sync";
import { houseRoles, houseText as HT, houseWishesAct, type HouseSyncRules } from "@/app/lib/core/house-core";
import type { SiteBlockId, SiteBlockPayload } from "@/app/lib/space-site-publish";

// 4016f: the checks, the cleaning and the pot's entries run on the core
// (`core/src/cards/house/site.rs`, card 6 6.141 part 9f); here stay `new URL`,
// this device's linked devices, the pot's sync and the change event.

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

/** What the site asks of the web: `new URL`'s parts, this device's own linked devices. */
export const SITE_RULES: HouseSyncRules = {
  siteUrl: (text: string) => {
    try {
      const u = new URL(text);
      return JSON.stringify({
        protocol: u.protocol, hostname: u.hostname, username: u.username, password: u.password, hash: u.hash, pathname: u.pathname,
        keys: [...u.searchParams.keys()], invite: u.searchParams.get("invite"),
      });
    } catch {
      return null;
    }
  },
  siblings: () => loadOwnLinkedDeviceIds(),
};

/** One question of the site to the core. */
export const siteAsk = <T>(op: string, args: Record<string, string | undefined>): T => houseRoles<T>(op, args, SITE_RULES);

function notify(): void {
  if (typeof window === "undefined") return;
  try { window.dispatchEvent(new Event(SITE_STORE_CHANGED)); } catch { /* noop */ }
}

/** A writer's answer: whether the store took it, and then the entry for the pot's sync. */
export interface SiteKept { kept: boolean; entry?: SiteEntry }

/** What follows a kept entry: the pot's sync, the change event. */
export function siteEntryKept(entry: SiteEntry | undefined): void {
  if (!entry) return;
  syncUpsert(POT_HOUSE_SITE, entry);
  notify();
}

// ── Cleaning and checking (what our server did until 3400cw) ───────────────

/** Only `https:`, a host, no credentials — what may become a link on the open web. */
export function siteUrlIsHttps(url: unknown): boolean {
  return siteAsk<boolean>("siteUrlIsHttps", { url: HT(url) });
}

/** Exactly our invitation form — six characters of the short-code alphabet. */
export function siteInviteIsOurs(url: unknown): boolean {
  return siteAsk<boolean>("siteInviteIsOurs", { url: HT(url) });
}

/**
 * A fresh structure with exactly the fields the block knows, each cut to its
 * limit — never the object that came in. An empty list row is no row; a link
 * without a valid address or title never goes out; an invitation not in our
 * form is emptied.
 */
export function cleanSitePayload(blockId: SiteBlockId, raw: unknown): SiteBlockPayload {
  return siteAsk<SiteBlockPayload>("cleanSitePayload", { blockId: HT(blockId), raw: HT(raw) });
}

/** Does the CLEANED block carry anything? */
export function cleanBlockHasContent(blockId: SiteBlockId, clean: SiteBlockPayload): boolean {
  return siteAsk<boolean>("cleanBlockHasContent", { blockId: HT(blockId), clean: HT(clean) });
}

export type SiteCheck =
  | { ok: true; clean: SiteBlockPayload }
  | { ok: false; code: "impressum_locked" | "link_invalid" | "invite_invalid" | "beitreten_incomplete" | "block_empty" | "unknown_block" };

/**
 * The checks a block passes before it is kept — the codes our server answered
 * with. § 5 DDG: the Impressum cannot be switched off — refused, never
 * silently turned on. Switching ON an empty block publishes nothing empty;
 * switching off and emptying always goes.
 */
export function checkSiteBlock(blockId: string, enabled: boolean, raw: SiteBlockPayload): SiteCheck {
  return siteAsk<SiteCheck>("checkSiteBlock", { blockId: HT(blockId), enabled: HT(enabled), raw: HT(raw) });
}

// ── Reading and writing ────────────────────────────────────────────────────

export interface SiteBlockState {
  enabled: boolean;
  payload: SiteBlockPayload;
  updatedAt?: string;
}

/** Every block this device keeps for the house, switched off ones included. */
export function readSiteBlocks(spaceId: string): Record<string, SiteBlockState> {
  return siteAsk<Record<string, SiteBlockState>>("readSiteBlocks", { spaceId: HT(spaceId) });
}

export function readSitePage(spaceId: string): SitePageMeta {
  return siteAsk<SitePageMeta>("readSitePage", { spaceId: HT(spaceId) });
}

/** Keeps one checked, cleaned block. `false` when the device store would not take it. */
export function keepSiteBlock(spaceId: string, blockId: SiteBlockId, enabled: boolean, clean: SiteBlockPayload): boolean {
  const out = houseWishesAct<SiteKept>("keepSiteBlock", { spaceId: HT(spaceId), blockId: HT(blockId), enabled: HT(enabled), clean: HT(clean) });
  siteEntryKept(out.entry);
  return out.kept;
}

/** Merges `patch` into the house's page entry (a member given as `undefined` is gone). */
export function keepSitePage(spaceId: string, patch: SitePageMeta): boolean {
  const out = houseWishesAct<SiteKept>("keepSitePage", { spaceId: HT(spaceId), patch: HT(patch), patchKeys: HT(Object.keys(patch)) });
  siteEntryKept(out.entry);
  return out.kept;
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
