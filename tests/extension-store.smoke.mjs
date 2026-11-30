// The store entry of the vault extension (597dh, card 13.9) against its manifest.
//
// Guards:
//   • every permission the store build asks for has its justification in
//     extension/store/listing.json, and no justification stands for one it
//     does not ask for (a store reviewer reads both side by side);
//   • content scripts on every page ↔ the justification `contentScriptsAllSites`;
//   • the store build carries no host_permissions (only the test build does);
//   • the listing's short description per language is the description in
//     that language's _locales, ≤ 132 characters (the Chrome/Edge limit), and
//     the package carries every listing language (Edge lists no other, 5494);
//   • the privacy policy URL is the page that names the vault and the
//     extension (public/datenschutz.html carries officialPrivacyS6P3).
//
// Runs as:  npx tsx tests/extension-store.smoke.mjs

import { readFileSync } from "node:fs";

delete process.env.AREGOLAND_EXTENSION_TEST_HOSTS;
const { buildManifest, buildLocales } = await import("../extension/manifest.ts");
const listing = JSON.parse(readFileSync(new URL("../extension/store/listing.json", import.meta.url), "utf8"));
const de = JSON.parse(readFileSync(new URL("../src/i18n/locales/de.json", import.meta.url), "utf8"));
const html = readFileSync(new URL("../public/datenschutz.html", import.meta.url), "utf8").replace(/\s+/g, " ");

let fail = 0;
const ok = (cond, msg) => { if (cond) console.log(`  ✓ ${msg}`); else { fail++; console.log(`  ✗ ${msg}`); } };

const m = buildManifest("chromium", "1.0.0");
const just = listing.permissionJustifications;
const asked = [...m.permissions];
const allSites = (m.content_scripts ?? []).some((c) => c.matches.some((x) => /^\*?https?:\/\/\*\/\*$/.test(x) || x === "<all_urls>"));
if (allSites) asked.push("contentScriptsAllSites");
ok(asked.every((p) => typeof just[p] === "string" && just[p].length > 40), `every permission has its justification (${asked.join(", ")})`);
ok(Object.keys(just).every((p) => asked.includes(p)), "no justification for a permission the package does not ask for");
ok(!("host_permissions" in m), "the store build asks for no host_permissions");
{
  // 5494: Edge lists only the languages the package carries — en (default) and de.
  const loc = buildLocales();
  const langs = Object.keys(listing.listing);
  ok(m.default_locale === "en" && "en" in loc && "de" in loc && langs.every((l) => l in loc), "the package carries every listing language, default en (_locales)");
  ok(m.name === "__MSG_extName__" && m.description === "__MSG_extDescription__", "manifest name and description come from _locales");
  ok(langs.every((l) => loc[l].extDescription.message === listing.listing[l].shortDescription && loc[l].extDescription.message.length <= 132), "short description per language = locale description, ≤ 132 characters");
  ok(langs.every((l) => loc[l].extName.message === listing.name && listing.name.length <= 75), "listing name = locale name, ≤ 75 characters");
}
ok(listing.privacyPolicyUrl === "https://aregoland.eu/datenschutz" && html.includes(de.spaces.officialPrivacyS6P3), "the privacy page names the vault and the extension");
ok(/never the -dev or -test zip/.test(listing._comment) && listing.package.includes("chromium"), "the listing names the live chromium zip");
{
  const { existsSync } = await import("node:fs");
  const langs = Object.values(listing.listing);
  const pics = langs.flatMap((l) => [l.logo300, l.promoTile440x280, ...(l.screenshots1280x800 ?? [])]);
  ok(langs.every((l) => l.description && l.description.length >= 250 && /(Mit KI erstellt|Made with AI)\.\s*$/.test(l.description)), "every description ≥ 250 characters and ends with the AI line");
  ok(langs.every((l) => Array.isArray(l.searchTerms) && l.searchTerms.length > 0 && l.searchTerms.length <= 7), "search words: 1 to 7");
  ok(pics.length >= 3 && pics.every((f) => f && existsSync(new URL(`../${f}`, import.meta.url))), "every picture the listing names lies in the repo");
  const png = (f) => { const b = readFileSync(new URL(`../${f}`, import.meta.url)); return [b.readUInt32BE(16), b.readUInt32BE(20)]; };
  const de = listing.listing.de;
  ok(listing.certificationNotes.length <= 500, `reviewer notes ≤ 500 characters (Chrome's field; ${listing.certificationNotes.length})`);
  ok(!("supportUrl" in listing) && /@aregoland\.de$/.test(listing.supportEmail), "support by e-mail — aregoland.eu has no help page (597ex)");
  ok(png(de.storeIcon128).join() === "128,128", "the store icon is 128×128 (Chrome)");
  ok(!/wakes/.test(listing.permissionJustifications.alarms) && /15 minutes/.test(listing.permissionJustifications.alarms), "alarms: only the auto-lock, as the code does");
  ok(png(de.logo300).join() === "300,300" && png(de.promoTile440x280).join() === "440,280" && de.screenshots1280x800.every((f) => png(f).join() === "1280,800"), "picture sizes as the stores want them");
}

if (fail) { console.log(`\nextension-store: ${fail} check(s) red`); process.exit(1); }
console.log("\nextension-store: all checks green");
