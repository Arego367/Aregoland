// 2995 (4:P60): Reiter-Editor und „Kategorien wählen" bieten nur Kategorien,
// die es gibt — „friends" (Kontakt ohne eigenen Eintrag) plus was ein Kontakt
// trägt plus was schon gewählt ist. Vorher boten beide feste Listen
// (Arbeit/Kind bzw. Schule/Kinder/Häuser/Sonstige), die kein Kontakt je trug.

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
  key: (i) => Array.from(store.keys())[i] ?? null,
  get length() { return store.size; },
};
globalThis.window = globalThis;
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;

const { knownContactCategoryIds } = await import("../src/app/lib/contact-categories.ts");

let failed = 0;
function eq(got, want, msg) {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g === w) console.log(`  ok  ${msg}`);
  else { failed++; console.error(`  FAIL ${msg}: ${g} != ${w}`); }
}

// P60: kein Kontakt hat je eine Kategorie bekommen.
eq(knownContactCategoryIds(), ["friends"], "Reiter-Editor ohne Kategorien: nur friends");
eq(knownContactCategoryIds(["family", "family"]), ["friends", "family"], "Picker mit Standard-Wahl family: friends + family");

store.set("aregoland_contact_categories", JSON.stringify({ a: ["family"], b: [], c: ["work", 7, ""] }));
eq(knownContactCategoryIds(), ["friends", "family", "work"], "getragene Kategorien kommen dazu, Unsinn nicht");
eq(knownContactCategoryIds(["child"]), ["friends", "family", "work", "child"], "veraltete Wahl bleibt abwählbar");

store.set("aregoland_contact_categories", "kaputt");
eq(knownContactCategoryIds(), ["friends"], "kaputter Speicher: nur friends");

if (failed) { console.error(`known-contact-categories: ${failed} failed`); process.exit(1); }
console.log("known-contact-categories: ok");
