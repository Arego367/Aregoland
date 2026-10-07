// 2920 — every toast and notification a guardian gets about a child resolves
// to a whole German sentence.
//
// THE FINDING (Tages-Review 2919): 2831a moved about fifteen fixed German
// toasts in `use-child-actions.ts` onto `i18n.t('guardianNotice.aboutChild.*')`.
// `i18n-missing-keys.smoke.mjs` already catches a key that is not in `de.json`
// — but only a FIXED key, and it never looks at the values. Two ways stayed
// open, both silent on screen:
//   - the key is CHOSEN (`const textKey = a ? '…Accepted' : '…Rejected'`,
//     then `i18n.t(textKey, …)`) — the missing-keys scan skips that call
//   - the sentence names `{{from}}` but the call passes `sender:` — the
//     guardian reads „Mia hat die Anfrage von {{from}} angenommen."
//
// What the blocks hold down:
//   1. every `i18n.t(` call in the file is found and its key(s) read — fixed,
//      a ternary of fixed ones, or a `const` chosen just above the call; a
//      call this test cannot read fails here instead of being skipped
//   2. each key stands in `de.json` as a text (not a branch)
//   3. each `{{placeholder}}` of that text is passed by the call, and the real
//      lookup puts the passed value in: no `{{` is left, every value shows
//   4. the counter-check: the same lookup with one value left out DOES leave
//      `{{` — without it block 3 could be green for a lookup that hides gaps
//
// MEASURED (2920), healthy 221 ok. Mutants, one at a time:
//   M1 `from: fromName` → `sender: fromName` at the decision toast → 3 (×3 keys)
//   M2 `decisionBlocked` renamed in de.json only                  → 2
//   M3 `{ fsk: msg.new_fsk }` → `{ level: msg.new_fsk }`          → 3
// 3023: the decision and calendar toasts went (from 12 nothing goes to a
// guardian), and with them the only CHOSEN keys of the file. The reader for
// them stays — a chosen key put back is read, not skipped. M1/M2 now apply to
// `newAlId` (`alId:` → `id:`, renamed in de.json).
//
// Runs as:  npx tsx tests/child-notice-texts.smoke.mjs
import { readFileSync } from "node:fs";
import path from "node:path";

import { createLookup } from "../src/i18n/lookup.ts";

const root = path.resolve(import.meta.dirname, "..");
const QUELLE = "src/app/hooks/use-child-actions.ts";
const src = readFileSync(path.join(root, QUELLE), "utf8");
const DE = JSON.parse(readFileSync(path.join(root, "src/i18n/locales/de.json"), "utf8"));

let pass = 0, fail = 0;
const ok = (c, n) => { c ? pass++ : (fail++, console.error(`  FAIL: ${n}`)); };

const zeile = (i) => src.slice(0, i).split("\n").length;

// The text from an opening bracket to its partner. Strings are skipped, so a
// bracket inside a text does not close the call early.
function bisZu(start) {
  const auf = src[start];
  const zu = { "(": ")", "{": "}" }[auf];
  let tiefe = 0, quote = null;
  for (let i = start; i < src.length; i++) {
    const c = src[i];
    if (quote) {
      if (c === "\\") { i++; continue; }
      if (c === quote) quote = null;
      continue;
    }
    if (c === "'" || c === '"' || c === "`") { quote = c; continue; }
    if (c === "(" || c === "{" || c === "[") tiefe++;
    else if (c === ")" || c === "}" || c === "]") {
      tiefe--;
      if (tiefe === 0) return src.slice(start + 1, i);
    }
  }
  throw new Error(`no closing ${zu} for line ${zeile(start)}`);
}

// Split on commas at the top level only.
function teile(text) {
  const out = [];
  let tiefe = 0, quote = null, von = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quote) {
      if (c === "\\") { i++; continue; }
      if (c === quote) quote = null;
      continue;
    }
    if (c === "'" || c === '"' || c === "`") { quote = c; continue; }
    if ("({[".includes(c)) tiefe++;
    else if (")}]".includes(c)) tiefe--;
    else if (c === "," && tiefe === 0) { out.push(text.slice(von, i).trim()); von = i + 1; }
  }
  const rest = text.slice(von).trim();
  if (rest) out.push(rest);
  return out;
}

// Only key-shaped literals (`section.key`) — `decision === 'accepted'` is a
// comparison, not a key.
const literale = (text) => [...text.matchAll(/'([A-Za-z0-9_]+(?:\.[A-Za-z0-9_]+)+)'/g)].map((m) => m[1]);

// ===== 1. every call read ===================================================
const aufrufe = [];
for (const m of src.matchAll(/\bi18n\.t\(/g)) {
  const klammer = m.index + m[0].length - 1;
  const at = zeile(m.index);
  const [erstes, zweites] = teile(bisZu(klammer));
  let keys;
  if (/^'[^']+'$/.test(erstes)) keys = [erstes.slice(1, -1)];
  else if (/^[A-Za-z_$][\w$.]*\s*\?/.test(erstes)) keys = literale(erstes);
  else if (/^[A-Za-z_$][\w$]*$/.test(erstes)) {
    // A key chosen just above: the nearest `const <name> =` before the call.
    const vorher = src.slice(0, m.index);
    const decl = vorher.lastIndexOf(`const ${erstes} =`);
    keys = decl < 0 ? [] : literale(vorher.slice(decl, vorher.indexOf(";", decl)));
  } else keys = [];
  ok(keys.length > 0, `${QUELLE}:${at} — key of i18n.t(${erstes}) is readable`);
  // Passed values: `name: x` and the shorthand `level`.
  const werte = new Set();
  if (zweites && zweites.startsWith("{")) {
    for (const feld of teile(zweites.slice(1, -1))) {
      const k = feld.match(/^([A-Za-z_$][\w$]*)\s*(?::|$)/);
      if (k) werte.add(k[1]);
    }
  }
  for (const key of keys) aufrufe.push({ at, key, werte });
}
ok(aufrufe.length >= 20, `all calls found (${aufrufe.length}, at least 20 expected)`);
ok(aufrufe.some((a) => a.key === "guardianNotice.aboutChild.newAlId"), "the AL-ID notice is read");

// ===== 2.–3. each key a text, each placeholder passed and filled ============
const blatt = (key) => key.split(".").reduce((o, k) => (o && typeof o === "object" ? o[k] : undefined), DE);
const werk = createLookup();
await werk.init({ lng: "de", resources: { de: { translation: DE } }, parseMissingKey: (k) => `«${k}»` });

for (const { at, key, werte } of aufrufe) {
  const wo = `${QUELLE}:${at} ${key}`;
  const text = blatt(key);
  ok(typeof text === "string", `${wo} — stands in de.json as a text`);
  if (typeof text !== "string") continue;
  const platz = [...text.matchAll(/\{\{\s*([\w]+)/g)].map((p) => p[1]);
  for (const p of platz) ok(werte.has(p), `${wo} — {{${p}}} is passed (passed: ${[...werte].join(", ") || "nothing"})`);
  const opts = Object.fromEntries([...werte].map((w) => [w, `‹${w}›`]));
  const aus = werk.t(key, opts);
  ok(!aus.includes("{{"), `${wo} — no {{ left: ${JSON.stringify(aus)}`);
  ok(!aus.startsWith("«"), `${wo} — not the missing-key fallback`);
  for (const p of platz) ok(aus.includes(`‹${p}›`), `${wo} — value of {{${p}}} shows`);
}

// ===== 4. counter-check: a value left out leaves {{ =========================
const probe = werk.t("guardianNotice.aboutChild.newAlId", { name: "Mia" });
ok(probe.includes("{{alId}}"), `a missing value stays visible as {{alId}}: ${JSON.stringify(probe)}`);

console.log(`child-notice-texts: ${pass} ok, ${fail} failed`);
process.exit(fail ? 1 : 0);
