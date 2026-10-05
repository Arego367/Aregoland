// Welt — ein Inhalt über der Altersstufe wird nicht geladen (Aufgabe 2946f,
// Aras 2943s): nicht nur ausblenden, gar nicht erst aufs Gerät holen.
//
// Die Mock-Inhalte liegen je Stufe in `world-items-fsk<N>.ts`, und der
// Adapter holt sie per `import()` nur bis zur Obergrenze. Dieser Lauf hält fest:
//
//   A. Jede Stufen-Datei trägt nur Inhalte ihrer Stufe.
//   B. Nur der Adapter lädt sie, und nur per `import()` — ein statischer
//      Import zöge sie in ein gemeinsames Stück und höbe die Trennung auf.
//   C. Feed und Einzel-Abruf liefern je Konto-Stufe genau, was erlaubt ist;
//      die ID eines höheren Inhalts ergibt `null`.
//   D. Die Sendungs-Suche bietet nur Sendungen bis zur Stufe an (2946h).
//   D2. Übersicht und Editor zählen gewählte Sendungen gleich (2946k).
//   E. nginx liefert die Stufen-Stücke mit `no-store` aus — ein Gerät, dessen
//      Stufe sinkt, behält das höhere Stück nicht im HTTP-Cache (2946h).
//
// Läuft als:  npx tsx tests/world-fsk-not-loaded.smoke.mjs

import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";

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
globalThis.location = {
  protocol: "https:", host: "localhost", hostname: "localhost",
  href: "https://localhost/", origin: "https://localhost",
};
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;

let fehler = 0;
function ok(name, bedingung) {
  if (bedingung) console.log(`ok: ${name}`);
  else { console.error(`FEHLGESCHLAGEN: ${name}`); fehler++; }
}

const LIB = path.resolve(import.meta.dirname, "../src/app/lib");
const stufenDateien = readdirSync(LIB).filter((f) => /^world-items-fsk\d+\.ts$/.test(f));
ok("Aufbau: Stufen-Dateien gefunden", stufenDateien.length >= 3);

// ── A) Jede Datei nur ihre Stufe ─────────────────────────────────────────────
for (const datei of stufenDateien) {
  const stufe = Number(datei.match(/fsk(\d+)/)[1]);
  const mod = await import(path.join(LIB, datei));
  const items = mod[`WORLD_ITEMS_FSK${stufe}`];
  ok(`A ${datei}: alle Inhalte FSK ${stufe}`, Array.isArray(items) && items.length > 0 && items.every((i) => i.fsk === stufe));
}

// ── B) Nur der Adapter, nur per import() ─────────────────────────────────────
const SRC = path.resolve(import.meta.dirname, "../src");
function alleDateien(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? alleDateien(path.join(dir, e.name)) : /\.(ts|tsx)$/.test(e.name) ? [path.join(dir, e.name)] : []);
}
const statischeImporte = [];
const nachlader = [];
for (const datei of alleDateien(SRC)) {
  const text = readFileSync(datei, "utf8");
  if (/(?:^|\n)\s*(?:import|export)[^;]*?from\s+["'][^"']*world-items-fsk/.test(text)) statischeImporte.push(path.relative(SRC, datei));
  if (/import\(\s*["'][^"']*world-items-fsk/.test(text)) nachlader.push(path.relative(SRC, datei));
}
ok(`B kein statischer Import einer Stufen-Datei (${statischeImporte.join(", ") || "keiner"})`, statischeImporte.length === 0);
ok(`B nur der Adapter lädt Stufen nach (${nachlader.join(", ")})`, nachlader.length === 1 && nachlader[0].endsWith("world-content-source.ts"));

// ── C) Je Stufe genau das Erlaubte ───────────────────────────────────────────
const { STORAGE_KEY } = await import("../src/app/auth/fsk.ts");
const { createContentSource } = await import("../src/app/lib/world-content-source.ts");
const source = createContentSource("ard-zdf");
const leererFilter = {
  id: "f", kind: "filter", name: "F", broadcasters: [], categories: [], shows: [],
  contentTypes: [], hideKeywords: [], sort: "newest", hideSeen: false,
};
const TATORT = "ard-zdf:tatort-2026-05-24"; // FSK 12
const TERRA_X = "ard-zdf:terra-x-2026-05-18"; // FSK 6

for (const [stufe, erwartet] of [[0, 1], [6, 3], [12, 8]]) {
  store.set(STORAGE_KEY, JSON.stringify({ level: stufe, method: "account" }));
  const feed = await source.fetchFeed(leererFilter);
  ok(`C FSK ${stufe}: Feed hat ${erwartet} Inhalte (ist ${feed.length})`, feed.length === erwartet);
  ok(`C FSK ${stufe}: nichts über der Stufe`, feed.every((i) => i.fsk <= stufe));
  ok(`C FSK ${stufe}: Tatort (12) per ID ${stufe >= 12 ? "da" : "null"}`, ((await source.fetchItem(TATORT)) !== null) === stufe >= 12);
  ok(`C FSK ${stufe}: Terra X (6) per ID ${stufe >= 6 ? "da" : "null"}`, ((await source.fetchItem(TERRA_X)) !== null) === stufe >= 6);
}
// Ein Filter-Override macht strenger: Konto 12, Filter 6 → keine 12er.
const strenger = await source.fetchFeed({ ...leererFilter, fskOverride: 6 });
ok("C Override 6 bei Konto 12: keine 12er", strenger.length === 3 && strenger.every((i) => i.fsk <= 6));

// ── D) Sendungen nur bis zur Stufe ───────────────────────────────────────────
for (const [stufe, erwartet] of [[0, ["maus"]], [6, ["logo", "maus", "terra-x"]]]) {
  store.set(STORAGE_KEY, JSON.stringify({ level: stufe, method: "account" }));
  const ids = source.listShows().map((s) => s.id).sort();
  ok(`D FSK ${stufe}: Sendungen ${erwartet.join(", ")} (ist ${ids.join(", ")})`, ids.join() === erwartet.join());
  ok(`D FSK ${stufe}: Suche „tat" findet keinen Tatort`, source.listShows("tat").length === 0);
}
store.set(STORAGE_KEY, JSON.stringify({ level: 12, method: "account" }));
ok("D FSK 12: alle 10 Sendungen", source.listShows().length === 10);

// ── D2) Eine Zähl-Regel für Übersicht und Editor ─────────────────────────────
const { visibleShowIds } = await import("../src/app/lib/world-content-source.ts");
const talks = { ...leererFilter, source: "ard-zdf", shows: ["markus-lanz", "maybrit-illner", "anne-will"] };
const gemischt = { ...leererFilter, source: "ard-zdf", shows: ["maus", "tatort"] };
store.set(STORAGE_KEY, JSON.stringify({ level: 6, method: "account" }));
ok("D2 FSK 6: Talks zählen 0", visibleShowIds(talks).length === 0);
ok("D2 FSK 6: Maus + Tatort zählen nur Maus", visibleShowIds(gemischt).join() === "maus");
store.set(STORAGE_KEY, JSON.stringify({ level: 12, method: "account" }));
ok("D2 FSK 12: Talks zählen 3", visibleShowIds(talks).length === 3);
for (const datei of ["components/WorldScreen.tsx", "components/WorldFilterEditor.tsx"]) {
  const text = readFileSync(path.join(SRC, "app", datei), "utf8");
  ok(`D2 ${datei} zählt über visibleShowIds`, /visibleShowIds\(/.test(text) && !/filter\.shows\.length \}/.test(text) && !/count: draft\.shows\.length/.test(text));
}

// ── E) nginx: Stufen-Stücke nie im HTTP-Cache ────────────────────────────────
const snippet = readFileSync(path.resolve(import.meta.dirname, "../deploy/nginx/snippets/aregoland-api-locations.conf"), "utf8");
const block = snippet.match(/location ~ (\^\/assets\/world-items-fsk[^ ]+) \{([^}]*)\}/);
ok("E nginx-Location für die Stufen-Stücke steht da", block !== null);
if (block) {
  const re = new RegExp(block[1]);
  // Namensmuster des Baus: assets/[name]-[hash].js (vite.config.ts chunkFileNames).
  ok("E sie trifft ein gebautes Stufen-Stück", re.test("/assets/world-items-fsk12-Cq5jqAy1.js"));
  ok("E sie trifft kein anderes Stück", !re.test("/assets/WorldScreen-BFytk25t.js"));
  ok("E no-store, mit HSTS", /Cache-Control "no-store" always/.test(block[2]) && /hsts\.conf/.test(block[2]));
}

if (fehler > 0) { console.error(`\n${fehler} Prüfung(en) fehlgeschlagen`); process.exit(1); }
console.log("\nalle Prüfungen bestanden");
