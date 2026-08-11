// Smoke-Test: der gebündelte Bedienungs-Index ist auf dem Stand der Kapitel.
//
// Die Kette von der Quelle bis zum Nutzer hat DREI Glieder, und jedes ist schon
// einmal gerissen:
//
//   1. KZ-Doku (`/root/kz/Doku/Bedienung/`) — hier schreibt der CEO.
//   2. `public/bedienung/*.md` — die App-Kopie, per `scripts/sync-bedienung.mjs`.
//   3. `src/app/data/bedienung-index.generated.ts` — was die App WIRKLICH liest.
//      Der Index entsteht beim Bauen (vite-Plugin) und ist git-getrackt, weil
//      der Deploy-Server die Quelle nicht hat.
//
// Glied 1→2 bewacht `tests/bedienung-tagebuch.spec.ts` (byte-genauer Vergleich,
// läuft nur dort, wo die Quelle liegt). Glied 2→3 war ungedeckt: wer spiegelt,
// aber nicht baut, committet eine App, die weiter den alten Text ausliefert —
// und niemand sieht es, weil beide Markdown-Dateien ja stimmen. Genau die
// Bruchart, wegen der das Tagebuch-Kapitel die App monatelang nie erreicht hat.
//
// Läuft als:  npx tsx tests/bedienung-index-aktuell.smoke.mjs
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const kapitelDir = path.join(root, "public/bedienung");

let pass = 0, fail = 0;
const ok = (c, n) => { c ? pass++ : (fail++, console.error(`  FAIL: ${n}`)); };

const dateien = readdirSync(kapitelDir).filter((f) => f.endsWith(".md")).sort();
const index = (await import("../src/app/data/bedienung-index.generated.ts")).default;

const imIndex = index.map((e) => e.file).sort();
ok(JSON.stringify(imIndex) === JSON.stringify(dateien),
  `der Index kennt genau die vorhandenen Kapitel (Index: ${imIndex.length}, Ordner: ${dateien.length})`);
ok(dateien.length > 5, `es wurden überhaupt Kapitel gefunden (${dateien.length})`);

let veraltet = 0;
for (const datei of dateien) {
  const eintrag = index.find((e) => e.file === datei);
  if (!eintrag) continue;
  const text = readFileSync(path.join(kapitelDir, datei), "utf8");
  if (eintrag.body !== text) {
    veraltet++;
    console.error(`     ! ${datei}: gebündelter Text weicht ab (${eintrag.body.length} statt ${text.length} Zeichen)`);
  }
  const titel = (/^#\s+(.+?)\s*$/m.exec(text)?.[1] ?? "").trim();
  if (titel && eintrag.title !== titel) {
    veraltet++;
    console.error(`     ! ${datei}: Titel im Index „${eintrag.title}" statt „${titel}"`);
  }
}
ok(veraltet === 0,
  `jedes Kapitel steht im Index so drin, wie es in public/bedienung liegt — sonst: pnpm build (${veraltet} Abweichungen)`);

// Der Prüfpunkt darf nicht still leerlaufen: der Index muss auch wirklich Text
// tragen (er bettet die Kapitel ganz ein, damit die Suche ohne Nachladen geht).
const zeichen = index.reduce((n, e) => n + e.body.length, 0);
ok(zeichen > 50_000, `der Index trägt die Volltexte (${zeichen} Zeichen)`);

console.log(`\n${fail === 0 ? "OK" : "ROT"}: ${pass} bestanden, ${fail} gefallen · ${dateien.length} Kapitel`);
process.exit(fail === 0 ? 0 : 1);
