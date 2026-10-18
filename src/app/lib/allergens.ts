/**
 * The 14 EU allergens (Regulation 1169/2011, Annex II) and how Kochen spots
 * them in a recipe — by the ingredient names, nothing else (0.1.106).
 *
 * The match is a word list, so it only knows what it lists: Settings › Kochen ›
 * Allergien says so ("prüfe selbst"). It errs towards marking: a compound word
 * that holds a listed stem („Haselnussmus") counts. The few compounds where
 * that would be plainly wrong („Kokosmilch") stand in `NOT`.
 */

export type AllergenKey =
  | "gluten"
  | "crustaceans"
  | "egg"
  | "fish"
  | "peanuts"
  | "soy"
  | "milk"
  | "nuts"
  | "celery"
  | "mustard"
  | "sesame"
  | "sulphites"
  | "lupin"
  | "molluscs";

/** In the order of the regulation — the order of the pills in the settings. */
export const ALLERGEN_KEYS: readonly AllergenKey[] = [
  "gluten", "crustaceans", "egg", "fish", "peanuts", "soy", "milk",
  "nuts", "celery", "mustard", "sesame", "sulphites", "lupin", "molluscs",
];

export function isAllergenKey(v: unknown): v is AllergenKey {
  return typeof v === "string" && (ALLERGEN_KEYS as readonly string[]).includes(v);
}

/** Stems that mark an ingredient when a word of its name contains them. */
const STEMS: Record<AllergenKey, readonly string[]> = {
  gluten: ["mehl", "weizen", "dinkel", "roggen", "gerste", "hafer", "grieß", "griess", "couscous", "bulgur", "nudel", "pasta", "spaghetti", "spätzle", "maultasche", "brot", "brötchen", "semmel", "toast", "paniermehl", "lasagne", "tortellini", "gnocchi", "seitan"],
  crustaceans: ["garnele", "krabbe", "shrimp", "scampi", "hummer", "languste", "krebs", "flusskrebs"],
  egg: ["eigelb", "eiweiß", "eiweiss", "mayonnaise", "mayo"],
  fish: ["fisch", "lachs", "thunfisch", "kabeljau", "seelachs", "forelle", "hering", "makrele", "sardelle", "sardine", "scholle", "dorsch", "zander", "pangasius"],
  peanuts: ["erdnuss", "erdnüsse"],
  soy: ["soja", "tofu", "tempeh", "edamame", "miso"],
  milk: ["milch", "joghurt", "jogurt", "käse", "sahne", "butter", "quark", "parmesan", "mozzarella", "schmand", "frischkäse", "mascarpone", "ricotta", "feta", "gouda", "creme fraiche", "crème fraîche", "kefir", "molke"],
  nuts: ["nuss", "nüsse", "mandel", "cashew", "pistazie", "pekan", "macadamia", "paranuss"],
  celery: ["sellerie"],
  mustard: ["senf"],
  sesame: ["sesam", "tahin"],
  sulphites: ["wein", "sulfit", "trockenobst"],
  lupin: ["lupine"],
  molluscs: ["muschel", "miesmuschel", "tintenfisch", "kalmar", "oktopus", "schnecke", "auster", "jakobsmuschel"],
};

/** Whole words that mark — too short to be a stem without catching „Eis", „Reis" … */
const WORDS: Partial<Record<AllergenKey, readonly string[]>> = {
  egg: ["ei", "eier"],
};

/** Compounds a stem would catch but that do not carry the allergen. */
const NOT: Partial<Record<AllergenKey, readonly string[]>> = {
  milk: ["kokosmilch", "hafermilch", "sojamilch", "mandelmilch", "reismilch", "erdnussbutter", "kakaobutter", "butterbohne"],
  nuts: ["muskatnuss", "kokosnuss", "kokosnüsse", "erdnuss", "erdnüsse"],
  gluten: ["buchweizenmehl", "reismehl", "maismehl", "kartoffelmehl", "mandelmehl", "kichererbsenmehl", "glutenfrei"],
  sulphites: ["weintraube", "weinstein", "weinbeere"],
};

function words(name: string): string[] {
  return name.toLocaleLowerCase("de").split(/[^\p{L}]+/u).filter(Boolean);
}

/** The allergens one ingredient name carries, as far as the list knows. */
export function allergensOfIngredient(name: string): AllergenKey[] {
  const ws = words(name);
  if (ws.length === 0) return [];
  const found: AllergenKey[] = [];
  for (const key of ALLERGEN_KEYS) {
    const not = NOT[key] ?? [];
    const hit = ws.some((w) => {
      if (not.some((n) => w.includes(n))) return false;
      if ((WORDS[key] ?? []).includes(w)) return true;
      return STEMS[key].some((s) => w.includes(s));
    });
    if (hit) found.push(key);
  }
  return found;
}

/** The allergens of a whole recipe (each once, in regulation order). */
export function allergensOfIngredients(names: readonly string[]): AllergenKey[] {
  const all = new Set<AllergenKey>();
  for (const n of names) for (const a of allergensOfIngredient(n)) all.add(a);
  return ALLERGEN_KEYS.filter((k) => all.has(k));
}
