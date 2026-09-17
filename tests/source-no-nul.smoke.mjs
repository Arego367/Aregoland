// Kein NUL-Byte im Quelltext (1843w).
//
// Ein einziges rohes NUL-Byte macht eine Quelldatei für ripgrep zur Binärdatei:
// eine baumweite Suche („wer ruft das noch?", „ist das Symbol weg?") liefert für
// sie NICHTS — und das liest sich genau wie ein sauberes Ergebnis
// (`CC Contents.md`, Messfalle 2). Gefunden in `account-key-lineage.ts`, wo die
// Nachfolge-Regeln stehen, und in drei älteren Dateien.
//
// Ein NUL als Trenner in einem Merker-Schlüssel ist erlaubt — als Escape-Folge
// im Quelltext (Backslash, u, vier Nullen), nie als rohes Byte. Zur Laufzeit ist
// beides derselbe Wert. Hineingekommen war es über ein Schreib-Werkzeug, das die
// Escape-Folge beim Anlegen der Datei aufgelöst hat.
//
// Gegenprobe vor dem Eintragen: ein rohes NUL-Byte an eine Datei unter `src/`
// gehängt → rot, danach zurückgedreht.
//
// Läuft als:  node tests/source-no-nul.smoke.mjs

import { readFileSync, readdirSync, statSync } from "fs";
import { join } from "path";

const roots = ["src", "tests", "scripts", "signaling-server"];
const hits = [];
let scanned = 0;
function walk(dir) {
  let entries;
  try { entries = readdirSync(dir); } catch { return; }
  for (const name of entries) {
    if (name === "node_modules" || name.startsWith(".")) continue;
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) { walk(p); continue; }
    if (!/\.(ts|tsx|mjs|js|cjs)$/.test(name)) continue;
    scanned++;
    const at = readFileSync(p).indexOf(0);
    if (at >= 0) hits.push(`${p} (Byte ${at})`);
  }
}
for (const r of roots) walk(r);

if (scanned < 100) {
  console.error(`✗ nur ${scanned} Dateien gelesen — der Lauf misst nichts`);
  process.exit(1);
}
if (hits.length) {
  console.error(`✗ rohes NUL-Byte im Quelltext — als Escape-Folge schreiben:\n  ${hits.join("\n  ")}`);
  process.exit(1);
}
console.log(`✓ ${scanned} Quelldateien ohne rohes NUL-Byte`);
