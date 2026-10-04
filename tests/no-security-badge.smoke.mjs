// 2920 — no security badge comes back (card 4.46).
//
// THE RULE (Aras, card 4.46): there is NO visible security/connection
// indicator — no shield, no banner, no P2P/E2E badge. The honesty sits under
// the hood: nothing is ever sent over an unverified line (§4.48), so there is
// no insecure state a badge would have to tell apart. A badge saying „ready"
// claims something the screen cannot know at that moment.
//
// THE FINDING (Tages-Review 2919): 2818a removed the last one — the pill
// „P2P Verschlüsselung bereit" with a shield in the success view of „Kontakt
// hinzufügen" — and its key from all 27 languages, without a test. Earlier
// 4.46 took `P2PBadge`, `ChatSecurityButton` and `SafetyNumberDialog` out of
// the app. Nothing held any of them down.
//
// What the blocks hold down:
//   1. the success view of AddContactScreen (the `if (success)` branch) shows
//      no shield or lock icon and calls no text about P2P, encryption or
//      security — and, as the counter-check that the branch was really read,
//      it still shows its tick and „Kontakt wurde hinzugefügt."
//   2. the removed components stay out of src/ (no file, no use)
//   3. `addContact.p2pReady` is in none of the 27 languages — a text that goes,
//      goes in all of them
//
// MEASURED (2920), healthy 45 ok. Mutants, one at a time:
//   M1 the pill back in the success view (shield + t('addContact.p2pReady')) → 1
//   M2 `"p2pReady"` back in en.json only                                      → 3
//
// Runs as:  npx tsx tests/no-security-badge.smoke.mjs
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
let pass = 0, fail = 0;
const ok = (c, n) => { c ? pass++ : (fail++, console.error(`  FAIL: ${n}`)); };

// ===== 1. the success view ==================================================
const QUELLE = "src/app/components/AddContactScreen.tsx";
const src = readFileSync(path.join(root, QUELLE), "utf8");
const start = src.indexOf("if (success) {");
ok(start >= 0, `${QUELLE}: the success branch is found`);
// To the `return (` that ends the branch's own parentheses.
let block = "";
if (start >= 0) {
  const auf = src.indexOf("return (", start) + "return ".length;
  let tiefe = 0;
  for (let i = auf; i < src.length; i++) {
    if (src[i] === "(") tiefe++;
    else if (src[i] === ")" && --tiefe === 0) { block = src.slice(auf, i + 1); break; }
  }
}
const ohneKommentare = block.replace(/\{\/\*[\s\S]*?\*\/\}/g, "");
ok(/<CheckCircle2\b/.test(ohneKommentare), "counter-check: the success tick is in the branch read");
ok(ohneKommentare.includes("t('addContact.contactAdded')"), "counter-check: „Kontakt wurde hinzugefügt.“ is in the branch read");
for (const icon of ["ShieldCheck", "Shield", "ShieldAlert", "Lock", "LockKeyhole", "KeyRound"]) {
  ok(!new RegExp(`<${icon}\\b`).test(ohneKommentare), `success view shows no <${icon}>`);
}
const keys = [...ohneKommentare.matchAll(/\bt\(\s*'([^']+)'/g)].map((m) => m[1]);
const verdaechtig = keys.filter((k) => /p2p|e2e|encrypt|crypt|secur|safety|verschl/i.test(k));
ok(verdaechtig.length === 0, `success view calls no security text (${verdaechtig.join(", ")})`);

// ===== 2. the removed components stay out ===================================
const WEG = ["P2PBadge", "ChatSecurityButton", "SafetyNumberDialog"];
function dateien(dir, out = []) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (e.name !== "node_modules" && e.name !== "locales") dateien(p, out); }
    else if (/\.(tsx?|jsx?)$/.test(e.name)) out.push(p);
  }
  return out;
}
const alle = dateien(path.join(root, "src"));
ok(alle.length > 100, `src/ read (${alle.length} files)`);
for (const name of WEG) {
  const datei = alle.filter((f) => path.basename(f).replace(/\.\w+$/, "") === name);
  ok(datei.length === 0, `no file ${name} in src/ (${datei.map((f) => path.relative(root, f))})`);
  const wo = alle.filter((f) => new RegExp(`\\b${name}\\b`).test(readFileSync(f, "utf8").replace(/\/\/.*$|\/\*[\s\S]*?\*\//gm, "")));
  ok(wo.length === 0, `${name} used nowhere in code (${wo.map((f) => path.relative(root, f))})`);
}

// ===== 3. the key is gone in all 27 languages ===============================
const LOC = path.join(root, "src/i18n/locales");
const sprachen = readdirSync(LOC).filter((f) => f.endsWith(".json") && statSync(path.join(LOC, f)).isFile());
ok(sprachen.length === 27, `27 language files (${sprachen.length})`);
for (const f of sprachen) {
  const d = JSON.parse(readFileSync(path.join(LOC, f), "utf8"));
  ok(!(d.addContact && "p2pReady" in d.addContact), `${f}: addContact.p2pReady is gone`);
}

console.log(`no-security-badge: ${pass} ok, ${fail} failed`);
process.exit(fail ? 1 : 0);
