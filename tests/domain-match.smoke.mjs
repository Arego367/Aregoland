// The TypeScript twin of AutofillMatch.kt (597aw/597ax) — `lib/passwords/domain-match.ts`.
//
// Guards: the same cases as the Android `AutofillLogicCheck` (subdomain,
// scheme+path, look-alike suffix/prefix, two-label suffix, app name ≠ web page,
// reversed domain, exact package, package prefix without a dot boundary, empty
// and unknown), plus the host parsing the window relies on.
//
// Runs as:  npx tsx tests/domain-match.smoke.mjs

import { entryMatches, hostOf, registrableDomain } from "../src/app/lib/passwords/domain-match.ts";

let fail = 0;
const ok = (cond, msg) => { if (cond) console.log(`  ✓ ${msg}`); else { fail++; console.log(`  ✗ ${msg}`); } };
const check = (msg, got, want) => ok(got === want, `${msg} → ${want}`);

check("subdomain of the entry's site", entryMatches("github.com", "login.github.com", "com.android.chrome"), true);
check("entry with scheme and path", entryMatches("https://www.github.com/login", "github.com", "com.android.chrome"), true);
check("look-alike suffix", entryMatches("github.com", "github.com.evil.example", "com.android.chrome"), false);
check("look-alike prefix", entryMatches("github.com", "evilgithub.com", "com.android.chrome"), false);
check("two-label suffix", entryMatches("example.co.uk", "shop.example.co.uk", "com.android.chrome"), true);
check("other site under the same two-label suffix", entryMatches("example.co.uk", "other.co.uk", "com.android.chrome"), false);
check("an app name never matches a web page", entryMatches("com.github.android", "evil.example", "com.android.chrome"), false);
check("reversed domain", entryMatches("github.com", null, "com.github.android"), true);
check("reversed domain, German bank", entryMatches("sparkasse.de", null, "de.sparkasse.app"), true);
check("exact package in the entry", entryMatches("com.example.bank", null, "com.example.bank"), true);
check("an app merely carrying the name", entryMatches("sparkasse.de", null, "com.fake.sparkasse"), false);
check("package prefix without a dot boundary", entryMatches("github.com", null, "com.githubfake.android"), false);
check("empty entry", entryMatches("", "github.com", "x"), false);
check("no domain, no package", entryMatches("github.com", null, null), false);
check("a plain word is no address", entryMatches("WLAN Zuhause", "wlan.example", null), false);
check("host: user, port and case", hostOf("https://me@Login.GitHub.com:443/x?y#z"), "login.github.com");
check("host: www is dropped", hostOf("www.sparkasse.de"), "sparkasse.de");
check("host: no dot is no host", hostOf("localhost"), null);
check("registrable of a deep host", registrableDomain("a.b.login.github.com"), "github.com");

if (fail) { console.log(`\ndomain-match: ${fail} check(s) red`); process.exit(1); }
console.log("\ndomain-match: all checks green");
