// staleage.mjs <lang>
// Findet die Schlüssel, deren DEUTSCHER Text sich zuletzt SPÄTER geändert hat als
// die Übersetzung — also genau die Klasse „sieht übersetzt aus, ist aber ein alter
// Stand". Kein Rateverfahren: die Git-Historie weiß es exakt.
import { execFileSync } from "child_process";
import fs from "fs";
import { ROOT, WORK } from "./lib.mjs";

const REPO = ROOT;
const rel = (l) => `src/i18n/locales/${l}.json`;
const git = (args) => execFileSync("git", ["-C", REPO, ...args], { maxBuffer: 1 << 30 });

const flatten = (o, p = "", out = {}) => {
  for (const [k, v] of Object.entries(o || {})) {
    const key = p ? `${p}.${k}` : k;
    if (v && typeof v === "object" && !Array.isArray(v)) flatten(v, key, out);
    else out[key] = Array.isArray(v) ? JSON.stringify(v) : v;
  }
  return out;
};

// Zeitpunkt der letzten inhaltlichen Änderung je Schlüssel, aus der Datei-Historie.
function lastChanged(lang) {
  const file = rel(lang);
  const log = git(["log", "--format=%H%x09%ct", "--", file]).toString().trim().split("\n").filter(Boolean);
  const commits = log.map((l) => { const [h, t] = l.split("\t"); return { h, t: +t }; }); // neu -> alt
  const at = {};
  let newer = null;
  for (const c of commits) {
    let cur;
    try { cur = flatten(JSON.parse(git(["show", `${c.h}:${file}`]).toString())); }
    catch { continue; } // Datei existierte damals noch nicht / war kaputt
    if (newer) {
      for (const k of Object.keys(newer.map)) {
        if (at[k] !== undefined) continue;
        if (newer.map[k] !== cur[k]) at[k] = newer.t;   // hier hat sich der Wert geändert
      }
    }
    newer = { map: cur, t: c.t };
  }
  // Was nie als Änderung auftauchte, stammt aus dem ältesten Commit.
  if (newer) for (const k of Object.keys(newer.map)) if (at[k] === undefined) at[k] = newer.t;
  return at;
}

const lang = process.argv[2];
if (!lang) { console.error("usage: staleage.mjs <lang>"); process.exit(1); }

// Zwischenergebnisse cachen — de und en werden für jede Sprache gebraucht.
// ACHTUNG: der Cache MUSS am jüngsten Commit der Datei hängen. Ein Cache vom
// Vortag übersieht sonst genau die Texte, die seither geändert wurden — das
// ist der Fehlerfall, den dieses Werkzeug eigentlich finden soll.
const cached = (name, fn) => {
  const head = git(["log", "-1", "--format=%H", "--", rel(name)]).toString().trim();
  const f = `${WORK}/_age_${name}.json`;
  if (fs.existsSync(f)) {
    const c = JSON.parse(fs.readFileSync(f, "utf8"));
    if (c.head === head) return c.at;
    console.log(`  (Cache für ${name} veraltet — wird neu gerechnet)`);
  }
  const at = fn();
  fs.writeFileSync(f, JSON.stringify({ head, at }));
  return at;
};
const deAt = cached("de", () => lastChanged("de"));
const enAt = cached("en", () => lastChanged("en"));
const loAt = lastChanged(lang);
const de = flatten(JSON.parse(fs.readFileSync(`${REPO}/${rel("de")}`, "utf8")));
const lo = flatten(JSON.parse(fs.readFileSync(`${REPO}/${rel(lang)}`, "utf8")));

const stale = [];
for (const k of Object.keys(de)) {
  if (typeof de[k] !== "string" || typeof lo[k] !== "string") continue;
  const d = deAt[k], l = loAt[k], e = enAt[k];
  if (d === undefined || l === undefined) continue;
  // Klasse A: das Deutsche wurde nach der Übersetzung geändert -> Übersetzung ist alt.
  if (d > l) { stale.push({ key: k, grund: "de-neuer", deAt: d, loAt: l, de: de[k], loc: lo[k] }); continue; }
  // Klasse B: das ENGLISCHE ist selbst veraltet. Wer daraus übersetzt hat, hat ein
  // korrektes Datum, aber die falsche Quelle — zeitlich unsichtbar, inhaltlich falsch.
  if (e !== undefined && d > e) stale.push({ key: k, grund: "en-veraltet", deAt: d, enAt: e, loAt: l, de: de[k], loc: lo[k] });
}
stale.sort((a, b) => b.deAt - a.deAt);
fs.writeFileSync(`${WORK}/stale_${lang}.json`, JSON.stringify(stale));
const iso = (t) => new Date(t * 1000).toISOString().slice(0, 10);
const a = stale.filter((s) => s.grund === "de-neuer").length;
console.log(`[${lang}] veraltet: ${stale.length} von ${Object.keys(de).length}  (de-neuer ${a} | en-veraltet ${stale.length - a})`);
if (stale.length) console.log(`  jüngste de-Änderung ${iso(stale[0].deAt)} … älteste ${iso(stale[stale.length - 1].deAt)}`);
