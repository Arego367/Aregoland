/**
 * Getting recipes in (0.1.106, part 3): from a link and from the open recipe
 * collection Wikibooks-Kochbuch. No server in between — nothing of a person's
 * recipes passes ours:
 *
 *  - **Link** — only in the native apps (`native/http.ts`: the shell's own HTTP
 *    client, past the browser's CORS). The page is read on the device; only the
 *    recipe data the page itself publishes (schema.org `Recipe`, which recipe
 *    sites carry for search engines) is taken — name, ingredients, steps,
 *    persons. The link stays on the recipe as its source. A browser cannot read
 *    other sites, so the web app has no „Aus einem Link".
 *  - **Wikibooks-Kochbuch** — straight from the device to de.wikibooks.org (it
 *    answers browsers, `origin=*`). Only the search word, and later the title of
 *    the recipe taken over, leave the device; Wikimedia sees the device's IP
 *    address. Taken-over recipes keep source and licence (CC BY-SA 4.0).
 */

import { isNativeHttpAvailable, nativeHttpRequest } from "@/app/lib/native/http";
import { newIngredientId } from "@/app/lib/recipes";
import { splitIngredientLine } from "@/app/lib/ingredient-line";
import { cookingAsk } from "@/app/lib/core/cooking-core";
import type { RecipeIngredient, RecipeSource } from "@/app/types";

/** A recipe read from outside, before the person checks it in the form. */
export interface ImportedRecipe {
  name: string;
  ingredients: RecipeIngredient[];
  steps: string[];
  servings?: number;
  /** Sort ids the source states plainly (Wikibooks: „Vegetarisch = Ja/Vegan"). */
  sorts?: string[];
  /** Missing for a recipe read from the person's own photo — it is theirs. */
  source?: RecipeSource;
}

/*
 * Since 4460i the rules are card 14's part `import` in the core
 * (`core/src/cards/cooking/import.rs`): the schema.org data of a page, the
 * Wikibooks page, its markup, address and the search's hits. This file keeps
 * the requests, the URL parser (a link's host is handed in) and draws the new
 * ingredients' ids when the core names how many it needs.
 */

// Since 4460g the line rules are card 14's in the core (`ingredient-line.ts`).
export { splitIngredientLine };

function ask<T>(q: string, args: Record<string, unknown>): T {
  const question: Record<string, unknown> = { q };
  for (const [k, v] of Object.entries(args)) question[k] = JSON.stringify(v);
  return JSON.parse(cookingAsk<string>("import", question)) as T;
}

/** A recipe question that may ask for ingredient ids first. */
function askRecipe<T>(q: string, args: Record<string, unknown>): T {
  const question: Record<string, unknown> = { q };
  for (const [k, v] of Object.entries(args)) question[k] = JSON.stringify(v);
  const ids: string[] = [];
  for (;;) {
    const done = cookingAsk<{ recipe: string } | { need: number }>("import", { ...question, ids });
    if ("recipe" in done) return JSON.parse(done.recipe) as T;
    while (ids.length < done.need) ids.push(newIngredientId());
  }
}

// ── From a web page (schema.org Recipe) ──────────────────────────────────────

/** The recipe a page publishes for search engines, or `null` when it has none. */
export function recipeFromHtml(html: string, url: string): ImportedRecipe | null {
  let hostname: string | null = null;
  try { hostname = new URL(url).hostname; } catch { /* no URL: the link itself names it */ }
  return askRecipe("html", { html, url, hostname });
}

export type LinkImportError = "no_native" | "bad_link" | "unreachable" | "no_recipe";

/** Read a recipe from a link — native apps only. */
export async function importFromLink(link: string): Promise<ImportedRecipe | LinkImportError> {
  if (!isNativeHttpAvailable()) return "no_native";
  let url: URL;
  try {
    url = new URL(link.trim());
  } catch {
    return "bad_link";
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return "bad_link";
  let html: string;
  try {
    const res = await nativeHttpRequest({ method: "GET", url: url.toString(), headers: { Accept: "text/html" } });
    if (res.status < 200 || res.status >= 300) return "unreachable";
    html = new TextDecoder("utf-8").decode(res.body);
  } catch {
    return "unreachable";
  }
  return recipeFromHtml(html, url.toString()) ?? "no_recipe";
}

// ── Wikibooks-Kochbuch ───────────────────────────────────────────────────────

export const WIKIBOOKS_SOURCE = "Wikibooks-Kochbuch";
export const WIKIBOOKS_LICENCE = "CC BY-SA 4.0";
const WIKIBOOKS_API = "https://de.wikibooks.org/w/api.php";

export interface NetHit {
  /** The page title — the key to take it over. */
  title: string;
  /** What the person reads: the title without „Kochbuch/ ". */
  name: string;
  source: string;
}

/** The page a Wikibooks recipe came from — also how a taken-over recipe is recognised. */
export function wikibooksUrl(title: string): string {
  return ask("url", { title });
}

/** Recipe pages whose title or text holds the word. Only the word leaves the device. */
export async function searchWikibooks(query: string, fetcher: typeof fetch = fetch): Promise<NetHit[]> {
  const word = ask<string | null>("searchWord", { query });
  if (word === null) return [];
  const params = new URLSearchParams({
    action: "query", list: "search", srsearch: word, srnamespace: "0", srlimit: "20",
    format: "json", formatversion: "2", origin: "*",
  });
  const res = await fetcher(`${WIKIBOOKS_API}?${params}`);
  if (!res.ok) throw new Error(`wikibooks_${res.status}`);
  const data = (await res.json()) as { query?: { search?: { title: string }[] } };
  return ask("hits", { search: data.query?.search ?? [] });
}

/** Wiki markup to plain text: links, bold/italic, templates, comments, refs. */
export function wikiPlain(s: string): string {
  return ask("plain", { text: s });
}

/** A Wikibooks recipe page's wikitext → the recipe. Pure, testable. */
export function recipeFromWikitext(title: string, wikitext: string): ImportedRecipe {
  return askRecipe("wikitext", { title, wikitext });
}

/** Load one recipe page. Only its title leaves the device. */
export async function loadWikibooksRecipe(title: string, fetcher: typeof fetch = fetch): Promise<ImportedRecipe> {
  const params = new URLSearchParams({
    action: "parse", page: title, prop: "wikitext", format: "json", formatversion: "2", origin: "*",
  });
  const res = await fetcher(`${WIKIBOOKS_API}?${params}`);
  if (!res.ok) throw new Error(`wikibooks_${res.status}`);
  const data = (await res.json()) as { parse?: { wikitext?: string } };
  const text = data.parse?.wikitext;
  if (typeof text !== "string") throw new Error("wikibooks_no_page");
  return recipeFromWikitext(title, text);
}
