// 3301dr — the „Rolle geändert" announcement names the member as the member
// list does: a name the member shared, a name this device knows (never its
// local nickname — the post travels), and before „Unbekannt" the AL-ID the
// roster carries. Before, the post read „Unbekannt hat die Rolle „Admin“
// erhalten." while the list showed AL-1004V.
//
// Runs as:  npx tsx tests/member-shareable-name.smoke.mjs

import { readFileSync } from "node:fs";
const ls = new Map();
globalThis.localStorage = {
  getItem: (k) => (ls.has(k) ? ls.get(k) : null),
  setItem: (k, v) => ls.set(k, String(v)),
  removeItem: (k) => ls.delete(k),
  clear: () => ls.clear(),
  key: (i) => Array.from(ls.keys())[i] ?? null,
  get length() { return ls.size; },
};
globalThis.window = globalThis;
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;

const i18n = (await import("../src/i18n/i18n.ts")).default;
await i18n.changeLanguage("de");
const { resolveMemberShareableName } = await import("../src/app/lib/app-helpers.ts");
const { memberDisplayName } = await import("../src/app/lib/spaces-domain.ts");

let failed = 0;
const ok = (c, m) => { if (c) console.log(`✓ ${m}`); else { failed++; console.error(`✗ ${m}`); } };
const UNKNOWN = i18n.t("menschen.unknownLabel");
const DEV = "AC-1A2B-3C4D-5E6F-7A8B-9C0D-1E2F";

const nameless = { deviceId: DEV, displayName: "", alId: "AL-1004V" };
ok(resolveMemberShareableName(nameless) === "AL-1004V", "a nameless member with an AL-ID in the roster is named by it");
ok(resolveMemberShareableName(nameless) === memberDisplayName(nameless), "the same answer the member list gives");
ok(resolveMemberShareableName({ deviceId: DEV, displayName: "Jonas", alId: "AL-1004V" }) === "Jonas", "a shared name stays first");
ok(resolveMemberShareableName({ deviceId: DEV, displayName: DEV }) === UNKNOWN, "no name and no AL-ID: „Unbekannt“, never the device id");
ls.set("aregoland_contact_notes", JSON.stringify({ [DEV]: { nickname: "Mein Spitzname" } }));
ok(resolveMemberShareableName(nameless) !== "Mein Spitzname", "never my local nickname (the post goes to everyone)");
const screen = readFileSync("src/app/components/SpacesScreen.tsx", "utf8");
ok(/t\('spaces\.roleChangedText', \{ name: resolveMemberShareableName\(member\)/.test(screen), "the announcement uses it");

if (failed) { console.error(`\n${failed} check(s) failed`); process.exit(1); }
console.log("\nall checks passed");
process.exit(0);
