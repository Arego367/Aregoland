// 5960: a report about a member who has left the house showed
// „Unbekannt im Mitglieder-Tab öffnen" — the name fell to the placeholder and
// the link pointed at a tab where the person is not. This guard reads
// ReportsTab.tsx and holds the fix in place (card 6.63, checklist P270).
import { readFileSync } from "node:fs";

const src = readFileSync(new URL("../src/app/components/spaces/ReportsTab.tsx", import.meta.url), "utf8");
const de = JSON.parse(readFileSync(new URL("../src/i18n/locales/de.json", import.meta.url), "utf8"));
const en = JSON.parse(readFileSync(new URL("../src/i18n/locales/en.json", import.meta.url), "utf8"));
let failed = 0;
const check = (ok, label) => {
  console.log(`${ok ? "✓" : "✗"} ${label}`);
  if (!ok) failed++;
};

// 1: the Members-tab link stands only behind a roster hit.
check(
  /r\.type === "member" && !target \?/.test(src),
  "1: a member report whose target is not in the roster takes the no-link branch",
);
// 2: the target label never falls to the „Unbekannt" placeholder.
const labelLine = src.split("\n").find((l) => l.includes("const targetLabel ="));
check(
  !!labelLine && !labelLine.includes("resolveSenderDisplayName") && labelLine.includes("formerMemberName"),
  "2: the target label comes from the roster or formerMemberName, never the placeholder cascade",
);
// 3: formerMemberName reads the house's own posts and comments after the known-name cascade.
check(
  /formerMemberName[\s\S]{0,400}resolveKnownSenderName[\s\S]{0,300}selectedSpace\.posts[\s\S]{0,200}comments/.test(src),
  "3: formerMemberName asks the known names, then the house's posts and comments",
);
// 4: both texts exist in de and en.
for (const k of ["reportMemberGone", "reportMemberGoneUnnamed"]) {
  check(!!de.spaces?.[k] && !!en.spaces?.[k], `4: spaces.${k} in de and en`);
}
check(de.spaces?.reportMemberGone?.includes("{{name}}"), "4: reportMemberGone carries the name");

if (failed) {
  console.error(`\n${failed} failed`);
  process.exit(1);
}
console.log("\nall green");
