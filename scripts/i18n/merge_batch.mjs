// merge_batch.mjs <lang> <enPatch,...> -- <stalePatch>
// Mischt Englisch-Rest-Patches und Drift-Korrekturen zu EINEM Patch pro Sprache
// und prüft jede Zeile gegen die deutsche Quelle, bevor irgendetwas angewandt wird.
import fs from "fs";
import { DIR, flatten, WORK } from "./lib.mjs";

const de = flatten(JSON.parse(fs.readFileSync(`${DIR}/de.json`, "utf8")));
const lang = process.argv[2];
const lo = flatten(JSON.parse(fs.readFileSync(`${DIR}/${lang}.json`, "utf8")));
const enFiles = process.argv[3].split(",");
const staleFile = process.argv[4];

const tok = (s) => (String(s).match(/\{\{[^}]+\}\}/g) || []).sort().join("|");
const html = (s) => (String(s).match(/<[^>]+>/g) || []).sort().join("|");

const patch = {};
const src = {};
let overlap = 0;
for (const f of enFiles) {
  const o = JSON.parse(fs.readFileSync(`${WORK}/${f}.json`, "utf8"));
  for (const [k, v] of Object.entries(o)) { patch[k] = v; src[k] = f; }
}
const stale = JSON.parse(fs.readFileSync(`${WORK}/${staleFile}.json`, "utf8"));
for (const [k, v] of Object.entries(stale)) {
  if (k in patch) overlap++;
  patch[k] = v; src[k] = staleFile;           // Drift-Korrektur gewinnt
}

let bad = 0;
const warn = (m, k, extra = "") => { console.log(`  ⚠ ${m}: ${k} ${extra}`); bad++; };
for (const [k, v] of Object.entries(patch)) {
  if (de[k] === undefined) { warn("Key nicht in de", k); continue; }
  if (typeof v !== "string" || !v.trim()) { warn("leerer Wert", k); continue; }
  if (tok(v) !== tok(de[k])) warn("TOKEN", k, `| de: ${tok(de[k])} | ${lang}: ${tok(v)}`);
  if (html(v) !== html(de[k])) warn("HTML", k, `| de: ${html(de[k])} | ${lang}: ${html(v)}`);
  if (/"|„/.test(v)) warn("gerades/deutsches Anführungszeichen", k);
  if (v === de[k] && !/^[\s\d{}.,:%°/A-Za-z€-]*$/.test(v)) warn("noch deutsch", k);
  // Launch-Codename darf nicht wegübersetzt werden
  if ((k === "spaces.worldTitle" || k === "dashboard.worldComingSoonToast") && !/World/.test(v))
    warn("Launch-Codename World verloren", k, v);
}
fs.writeFileSync(`${WORK}/patch_${lang}_final.json`, JSON.stringify(patch));
console.log(`[${lang}] ${Object.keys(patch).length} Schlüssel (Überschneidung en/drift: ${overlap}) | Probleme: ${bad}`);
