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

// ── Ingredient lines ─────────────────────────────────────────────────────────

const UNITS = [
  "kg", "g", "mg", "l", "ml", "cl", "dl", "el", "tl", "msp", "msp.", "prise", "prisen", "stück", "stk", "stk.",
  "pck", "pck.", "päckchen", "packung", "dose", "dosen", "bund", "becher", "tasse", "tassen", "zehe", "zehen",
  "scheibe", "scheiben", "glas", "gläser", "zweig", "zweige", "blatt", "blätter", "handvoll", "schuss", "spritzer",
  "würfel", "liter", "gramm", "kilogramm", "esslöffel", "teelöffel",
];
const FRACTIONS: Record<string, string> = { "½": "1/2", "¼": "1/4", "¾": "3/4", "⅓": "1/3", "⅔": "2/3", "⅛": "1/8" };

/** „500 g Hackfleisch" → amount „500 g", name „Hackfleisch"; „Salz, Pfeffer" stays a name. */
export function splitIngredientLine(line: string): { name: string; amount?: string } {
  let s = line.trim().replace(/\s+/g, " ");
  for (const [k, v] of Object.entries(FRACTIONS)) s = s.split(k).join(v);
  const m = s.match(/^(ca\.\s*)?(\d+(?:[.,]\d+)?(?:\s*\/\s*\d+)?(?:\s*[-–]\s*\d+(?:[.,]\d+)?)?)\s*(.*)$/i);
  if (!m) return { name: s };
  const qty = `${m[1] ?? ""}${m[2]}`.replace(/\s+/g, "");
  let rest = m[3];
  const unitMatch = rest.match(/^([A-Za-zÄÖÜäöüß.]+)\s+(.+)$/);
  if (unitMatch && UNITS.includes(unitMatch[1].toLowerCase())) {
    return { amount: `${qty} ${unitMatch[1]}`, name: unitMatch[2].trim() };
  }
  rest = rest.trim();
  return rest ? { amount: qty, name: rest } : { name: s };
}

function toIngredients(lines: string[]): RecipeIngredient[] {
  return lines
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => {
      const { name, amount } = splitIngredientLine(l);
      return { id: newIngredientId(), name, ...(amount ? { amount } : {}) };
    });
}

// ── From a web page (schema.org Recipe) ──────────────────────────────────────

function decodeEntities(s: string): string {
  return s
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, "\"")
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)))
    .replace(/\s+/g, " ")
    .trim();
}

function isRecipeType(t: unknown): boolean {
  return t === "Recipe" || (Array.isArray(t) && t.includes("Recipe"));
}

function findRecipeNode(node: unknown): Record<string, unknown> | null {
  if (!node || typeof node !== "object") return null;
  if (Array.isArray(node)) {
    for (const n of node) {
      const hit = findRecipeNode(n);
      if (hit) return hit;
    }
    return null;
  }
  const o = node as Record<string, unknown>;
  if (isRecipeType(o["@type"])) return o;
  if (o["@graph"]) return findRecipeNode(o["@graph"]);
  return null;
}

function instructionTexts(v: unknown): string[] {
  if (!v) return [];
  if (typeof v === "string") return decodeEntities(v).split(/(?<=\.)\s+(?=[A-ZÄÖÜ])|\n+/).map((s) => s.trim()).filter(Boolean);
  if (Array.isArray(v)) return v.flatMap(instructionTexts);
  if (typeof v === "object") {
    const o = v as Record<string, unknown>;
    if (o.itemListElement) return instructionTexts(o.itemListElement);
    if (typeof o.text === "string") return [decodeEntities(o.text)].filter(Boolean);
    if (typeof o.name === "string") return [decodeEntities(o.name)].filter(Boolean);
  }
  return [];
}

function servingsFrom(v: unknown): number | undefined {
  const first = Array.isArray(v) ? v[0] : v;
  const n = parseInt(String(first ?? ""), 10);
  return Number.isFinite(n) && n >= 1 && n <= 99 ? n : undefined;
}

/** The recipe a page publishes for search engines, or `null` when it has none. */
export function recipeFromHtml(html: string, url: string): ImportedRecipe | null {
  const blocks = html.match(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi) ?? [];
  for (const block of blocks) {
    const json = block.replace(/^<script[^>]*>/i, "").replace(/<\/script>$/i, "");
    let data: unknown;
    try { data = JSON.parse(json); } catch { continue; }
    const r = findRecipeNode(data);
    if (!r) continue;
    const name = typeof r.name === "string" ? decodeEntities(r.name) : "";
    const ingredients = toIngredients(
      (Array.isArray(r.recipeIngredient) ? r.recipeIngredient : Array.isArray(r.ingredients) ? r.ingredients : [])
        .filter((x): x is string => typeof x === "string")
        .map(decodeEntities),
    );
    const steps = instructionTexts(r.recipeInstructions);
    if (!name && ingredients.length === 0) continue;
    let host = url;
    try { host = new URL(url).hostname.replace(/^www\./, ""); } catch { /* keep the link */ }
    return { name: name || host, ingredients, steps, servings: servingsFrom(r.recipeYield), source: { name: host, url } };
  }
  return null;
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
const PREFIX = "Kochbuch/";

export interface NetHit {
  /** The page title — the key to take it over. */
  title: string;
  /** What the person reads: the title without „Kochbuch/ ". */
  name: string;
  source: string;
}

/** The page a Wikibooks recipe came from — also how a taken-over recipe is recognised. */
export function wikibooksUrl(title: string): string {
  return `https://de.wikibooks.org/wiki/${encodeURI(title.replace(/ /g, "_"))}`;
}

function hitName(title: string): string {
  return title.startsWith(PREFIX) ? title.slice(PREFIX.length).trim() : title;
}

/** Recipe pages whose title or text holds the word. Only the word leaves the device. */
export async function searchWikibooks(query: string, fetcher: typeof fetch = fetch): Promise<NetHit[]> {
  const q = query.trim();
  if (q.length < 2) return [];
  const params = new URLSearchParams({
    action: "query", list: "search", srsearch: `${q} prefix:${PREFIX}`, srnamespace: "0", srlimit: "20",
    format: "json", formatversion: "2", origin: "*",
  });
  const res = await fetcher(`${WIKIBOOKS_API}?${params}`);
  if (!res.ok) throw new Error(`wikibooks_${res.status}`);
  const data = (await res.json()) as { query?: { search?: { title: string }[] } };
  return (data.query?.search ?? [])
    .map((s) => s.title)
    // Navigation and template pages live under the same prefix.
    .filter((t) => !/\/\s*(Vorlage|Navigationsleiste|Kochkurs|Zutaten|Maßangaben|Kochtechniken|Kochzubehör|Rezepte)\b/i.test(t))
    .map((title) => ({ title, name: hitName(title), source: WIKIBOOKS_SOURCE }));
}

/** Wiki markup to plain text: links, bold/italic, templates, comments, refs. */
export function wikiPlain(s: string): string {
  return s
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<ref[^>]*\/>|<ref[^>]*>[\s\S]*?<\/ref>/gi, "")
    .replace(/\{\{[^{}]*\}\}/g, "")
    .replace(/\[\[(?:[^|\]]*\|)?([^\]]*)\]\]/g, "$1")
    .replace(/\[https?:\/\/\S+\s([^\]]*)\]/g, "$1")
    .replace(/'''|''/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/<[^>]+>/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** A Wikibooks recipe page's wikitext → the recipe. Pure, testable. */
export function recipeFromWikitext(title: string, wikitext: string): ImportedRecipe {
  const box = wikitext.match(/\{\{:Kochbuch\/_?\s*Vorlage\/_?\s*RezeptBox([\s\S]*?)\}\}/i)?.[1] ?? "";
  const field = (name: string) => box.match(new RegExp(`\\|\\s*${name}\\s*=\\s*([^|\\n<]*)`, "i"))?.[1]?.trim() ?? "";
  const sections = new Map<string, string[]>();
  let current = "";
  for (const raw of wikitext.split("\n")) {
    const h = raw.match(/^==+\s*(.*?)\s*==+\s*$/);
    if (h) { current = h[1].toLowerCase(); sections.set(current, []); continue; }
    if (current) sections.get(current)!.push(raw);
  }
  const sectionOf = (...names: string[]) => {
    for (const [k, v] of sections) if (names.some((n) => k.startsWith(n))) return v;
    return [];
  };
  const ingredients = sectionOf("zutaten")
    .filter((l) => /^[*#]/.test(l))
    .map((l) => wikiPlain(l.replace(/^[*#]+/, "")))
    .filter(Boolean);
  const prepLines = sectionOf("zubereitung");
  const listed = prepLines.filter((l) => /^[*#]/.test(l)).map((l) => wikiPlain(l.replace(/^[*#]+/, ""))).filter(Boolean);
  const steps = listed.length
    ? listed
    : prepLines.join("\n").split(/\n\s*\n/).map(wikiPlain).filter(Boolean);
  const veg = field("Vegetarisch").toLowerCase();
  const servings = parseInt(field("Portionen"), 10);
  return {
    name: hitName(title),
    ingredients: toIngredients(ingredients),
    steps,
    ...(Number.isFinite(servings) && servings >= 1 && servings <= 99 ? { servings } : {}),
    ...(veg === "vegan" ? { sorts: ["vegan", "vegetarian"] } : veg === "ja" ? { sorts: ["vegetarian"] } : {}),
    source: {
      name: WIKIBOOKS_SOURCE,
      url: wikibooksUrl(title),
      licence: WIKIBOOKS_LICENCE,
    },
  };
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
