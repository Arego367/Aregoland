// 3347t (3337a) — every share link the app hands out opens the app.
//
// 3337a moved contact card, house invitation and theme links from
// `https://aregoland.de/?…` (whose root shows the house and dropped the query)
// to the app host. Only the theme URL was tested. Held here:
//
//   L1  `shareLinkUrl` for each kind: host app.aregoland.eu, path `/`, exactly
//       that one parameter, the value round-trips (also with `+ / =` of base64)
//   L2  the three share sites build through it: contact card (OwnQrCodeCard),
//       house invitation (SpacesScreen), theme (`buildThemeShareUrl`, driven);
//       no code line in src builds `aregoland.de/?` any more
//   L3  a shared invitation link goes into the website block as it is
//       (`einladungsLinkNormal`), and an old `aregoland.de` one still does
//   L4  old links already sent: the root server (aregoland.eu/.de/.com)
//       sends `?qr=` / `?invite=` / `?theme=` on to the app with the query
//       unchanged, before the house page; other queries stay with the house
//
// Runs as:  npx tsx tests/share-link.smoke.mjs

import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const ls = new Map();
globalThis.localStorage = {
  getItem: (k) => (ls.has(k) ? ls.get(k) : null), setItem: (k, v) => ls.set(k, String(v)),
  removeItem: (k) => ls.delete(k), clear: () => ls.clear(), key: (i) => Array.from(ls.keys())[i] ?? null,
  get length() { return ls.size; },
};
globalThis.window = globalThis;
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: { setProperty() {} }, classList: { add() {}, remove() {}, toggle() {} } }, body: {} };
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

let failed = 0;
const ok = (cond, msg) => { if (cond) console.log(`✓ ${msg}`); else { failed++; console.error(`✗ ${msg}`); } };

const { shareLinkUrl } = await import("../src/app/lib/share-link.ts");

// ── L1 ─────────────────────────────────────────────────────────────────────
for (const kind of ["qr", "invite", "theme"]) {
  const value = "eyJhIjoiYitjLz0ifQ==+/=";
  const u = new URL(shareLinkUrl(kind, value));
  ok(u.origin === "https://app.aregoland.eu" && u.pathname === "/" && [...u.searchParams.keys()].join() === kind && u.searchParams.get(kind) === value,
    `L1 ${kind}: app host, one parameter, the value comes back unchanged`);
}

// ── L2 ─────────────────────────────────────────────────────────────────────
// 5181: the share moved with the own-code card into OwnQrCodeCard.tsx.
const qr = readFileSync("src/app/components/OwnQrCodeCard.tsx", "utf8");
ok(/const shareUrl = shareLinkUrl\("qr", shareEncoded\);/.test(qr), "L2 the contact card is shared through shareLinkUrl");
const spaces = readFileSync("src/app/components/SpacesScreen.tsx", "utf8");
// 3397f: the link is built once and used for both the share sheet and the clipboard fallback.
ok(/const inviteUrl = shareLinkUrl\('invite', inviteEncoded\);/.test(spaces) && /url: inviteUrl/.test(spaces) && /clipboard\.writeText\(inviteUrl\)/.test(spaces),
  "L2 the house invitation is shared (and copied) through shareLinkUrl");
const { buildThemeShareUrl } = await import("../src/app/lib/theme.ts");
const themeUrl = new URL(buildThemeShareUrl({ mode: "dark" }));
ok(themeUrl.origin === "https://app.aregoland.eu" && /^AT1\d{10}$/.test(themeUrl.searchParams.get("theme") ?? ""), "L2 the theme link (driven) names the app host");
const builders = [];
const walk = (dir) => {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p);
    else if (/\.(ts|tsx)$/.test(name)) {
      readFileSync(p, "utf8").split("\n").forEach((line, i) => {
        const code = line.replace(/\/\/.*$/, "").trim();
        if (code.startsWith("*") || code.startsWith("/*")) return;
        if (/[`'"]https:\/\/aregoland\.de\/\?/.test(code)) builders.push(`${p}:${i + 1}`);
      });
    }
  }
};
walk("src");
ok(builders.length === 0, `L2 no code line builds an aregoland.de/? link any more${builders.length ? ` (${builders.join(", ")})` : ""}`);

// ── L3 ─────────────────────────────────────────────────────────────────────
const { einladungsLinkNormal } = await import("../src/app/lib/space-site-publish.ts");
ok(einladungsLinkNormal(shareLinkUrl("invite", "HX7K2M")) === "https://app.aregoland.eu/?invite=HX7K2M", "L3 the invitation link the app shares goes into the website block");
ok(einladungsLinkNormal("https://aregoland.de/?invite=HX7K2M") === "https://app.aregoland.eu/?invite=HX7K2M", "L3 …and one sent on the old address still does");

// ── L4 ─────────────────────────────────────────────────────────────────────
const conf = readFileSync("deploy/nginx/aregoland.conf", "utf8");
const rootStart = conf.indexOf("server_name aregoland.eu aregoland.de aregoland.com;");
const rootBlock = conf.slice(rootStart, conf.indexOf("\nserver {", rootStart));
const loc = rootBlock.slice(rootBlock.indexOf("location = / {"));
const m = /if \(\$args ~ "([^"]+)"\) \{\s*return 302 https:\/\/app\.aregoland\.eu\$request_uri;\s*\}/.exec(loc);
ok(rootStart > 0 && !!m, "L4 the root server's `location = /` sends share queries to the app with $request_uri");
ok(!!m && loc.indexOf(m[0]) < loc.indexOf("rewrite ^ /public.html last;"), "L4 …before the house page is served");
if (m) {
  const re = new RegExp(m[1]);
  for (const args of ["qr=AAA", "invite=HX7K2M", "theme=AT10000000001", "utm=x&invite=HX7K2M"]) ok(re.test(args), `L4 ?${args} goes on to the app`);
  for (const args of ["", "lang=de", "xqr=1", "myinvite=2"]) ok(!re.test(args), `L4 ?${args || "(none)"} stays with the house`);
}

if (failed) { console.error(`\n${failed} check(s) failed`); process.exit(1); }
console.log("\nall checks passed");
process.exit(0);
