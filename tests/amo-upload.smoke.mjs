// The Firefox Add-ons upload (597dv) — scripts/amo-upload.ts without network:
//   • the JWT: HS256 that verifies with the secret (checked here with node's
//     own HMAC), iss/jti/iat, a life of at most AMO's 5 minutes;
//   • the add-on body from extension/store/listing.json: name, summary and
//     description per language, summary ≤ 250 characters (AMO's limit),
//     categories as AMO v5 wants them ({firefox: [slug]}), the version with
//     upload id, licence and the reviewer's notes;
//   • the guid is the Firefox manifest's add-on id, and the manifest declares
//     that nothing is collected (AMO refuses a new add-on without it).
//
// Runs as:  npx tsx tests/amo-upload.smoke.mjs

import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";

const A = await import("../scripts/amo-upload.ts");
const { buildManifest } = await import("../extension/manifest.ts");

let fail = 0;
const ok = (cond, msg) => { if (cond) console.log(`  ✓ ${msg}`); else { fail++; console.log(`  ✗ ${msg}`); } };

const jwt = A.amoJwt("user:123:45", "s3cret", 1_800_000_000, "fixed-jti");
const [h, b, s] = jwt.split(".");
const dec = (x) => JSON.parse(Buffer.from(x, "base64url").toString("utf8"));
ok(dec(h).alg === "HS256" && dec(h).typ === "JWT", "JWT head HS256");
const claims = dec(b);
ok(claims.iss === "user:123:45" && claims.jti === "fixed-jti" && claims.iat === 1_800_000_000 && claims.exp - claims.iat > 0 && claims.exp - claims.iat <= 300, "claims iss/jti/iat, life ≤ 5 min");
ok(createHmac("sha256", "s3cret").update(`${h}.${b}`).digest("base64url") === s, "the signature verifies with the secret");
ok(createHmac("sha256", "other").update(`${h}.${b}`).digest("base64url") !== s, "and not with another");
ok(A.amoJwt("i", "k").split(".")[1] !== A.amoJwt("i", "k").split(".")[1], "every request gets its own jti");

const listing = JSON.parse(readFileSync(new URL("../extension/store/listing.json", import.meta.url), "utf8"));
const body = A.addonCreateBody(listing, "uuid-1", "all-rights-reserved");
ok(body.default_locale === "de" && body.name.de === "Aregoland Tresor" && body.name["en-US"] === "Aregoland Tresor", "name per language");
ok(["name", "summary", "description"].every((f) => Object.keys(body[f]).every((k) => k === "de" || k === "en-US")), "only locales AMO takes: de, en-US — never bare en (refused at the first press, 597ea)");
ok(Object.values(body.summary).every((t) => t.length > 0 && t.length <= 250), "summary per language, ≤ 250 characters");
ok(Object.values(body.description).every((t) => t.length >= 250), "description per language");
ok(JSON.stringify(body.categories) === JSON.stringify({ firefox: ["privacy-security"] }), "categories as AMO v5 wants them");
ok(body.version.upload === "uuid-1" && body.version.license === "all-rights-reserved" && body.version.approval_notes === listing.certificationNotes, "version: upload id, licence, reviewer notes");
const fx = buildManifest("firefox", "1.0.0");
ok(fx.browser_specific_settings.gecko.id === A.AMO_GUID, "guid = the Firefox manifest's add-on id");
ok(JSON.stringify(fx.browser_specific_settings.gecko.data_collection_permissions) === JSON.stringify({ required: ["authenticationInfo"] }), "Firefox manifest declares authentication information, as the Chrome/Edge entry does (3474a)");

if (fail) { console.log(`\namo-upload: ${fail} check(s) red`); process.exit(1); }
console.log("\namo-upload: all checks green");
