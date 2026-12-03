// The TypeScript twin of AutofillMatch.kt (597aw/597ax) — `lib/passwords/domain-match.ts`.
//
// Guards: the same cases as the Android `AutofillLogicCheck` (subdomain,
// scheme+path, look-alike suffix/prefix, two-label suffix, app name ≠ web page,
// reversed domain, exact package, package prefix without a dot boundary, empty
// and unknown), plus the host parsing the window relies on.
//
// 3005aa: the registrable domain comes from the public suffix list incl. its
// private section — shared hosts (github.io, pages.dev, …) are one site per
// subdomain; ICANN two-label endings (co.uk) behave as before; wildcard and
// exception rules follow the list's algorithm.
//
// 4460f: the rules are card 13's in the core (part `domain`); this file asks
// them through the adapter, and the core's own copy of the list
// (`core/src/cards/passwords/public_suffix_list.txt`) must hold the same rules.
//
// Runs as:  npx tsx tests/domain-match.smoke.mjs

await (await import("../src/app/lib/core/app-core.ts")).whenCards();
const { entryMatches, hostOf, registrableDomain } = await import("../src/app/lib/passwords/domain-match.ts");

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

// ── 3005aa: shared hosts and the list's rules ─────────────────────────────
check("shared host: another person's site is not mine [core]", entryMatches("alice.github.io", "mallory.github.io", "com.android.chrome"), false);
check("shared host: same site with www", entryMatches("foo.github.io", "www.foo.github.io", "com.android.chrome"), true);
check("shared host: a deeper page of the same site", entryMatches("foo.github.io", "docs.foo.github.io", "com.android.chrome"), true);
check("shared host pages.dev [core]", entryMatches("alice.pages.dev", "mallory.pages.dev", "com.android.chrome"), false);
check("shared host vercel.app", entryMatches("alice.vercel.app", "mallory.vercel.app", "com.android.chrome"), false);
check("two-label ICANN suffix: same site under b.co.uk", entryMatches("a.b.co.uk", "c.b.co.uk", "com.android.chrome"), true);
check("registrable of a github.io site", registrableDomain("x.alice.github.io"), "alice.github.io");
check("a public suffix stands for itself", registrableDomain("github.io"), "github.io");
check("an entry for the bare suffix does not cover its sites", entryMatches("github.io", "alice.github.io", "com.android.chrome"), false);
check("wildcard rule *.ck", registrableDomain("www.shop.co.ck"), "shop.co.ck");
check("exception rule !www.ck", registrableDomain("a.www.ck"), "www.ck");
check("punycode host under an IDN suffix", registrableDomain("shop.example.xn--p1ai"), "example.xn--p1ai");
check("unknown TLD: default rule *", registrableDomain("a.b.example-unknown-tld"), "b.example-unknown-tld");
check("upper case is no other site", registrableDomain("Login.GitHub.com"), "github.com");
// 3429c/3430b (same finding): more shared hosts and multi-label ICANN suffixes.
for (const shared of ["github.io", "herokuapp.com", "vercel.app", "netlify.app", "pages.dev", "blogspot.com"]) {
  check(`shared host ${shared}: alice ≠ evil [core]`, entryMatches(`alice.${shared}`, `evil.${shared}`, "com.android.chrome"), false);
  check(`shared host ${shared}: same site, deeper page`, entryMatches(`alice.${shared}`, `www.alice.${shared}`, "com.android.chrome"), true);
}
check("foo.com.cn does not collapse to com.cn", registrableDomain("shop.foo.com.cn"), "foo.com.cn");
check("two sites under com.cn stay two", entryMatches("foo.com.cn", "bar.com.cn", "com.android.chrome"), false);
check("co.kr", registrableDomain("www.naver.co.kr"), "naver.co.kr");

// ── Both implementations use the same list ─────────────────────────────────
// The Kotlin twin (AutofillMatch.kt, checked by AutofillLogicCheck in the
// android build) reads PublicSuffixData.kt; it must hold exactly the rules the
// TypeScript side reads — both are written by scripts/update-public-suffix-list.mjs.
{
  const { readFileSync } = await import("node:fs");
  const { PUBLIC_SUFFIX_RULES } = await import("../src/app/lib/passwords/public-suffix-data.ts");
  const kt = readFileSync(new URL("../desktop/tauri-plugin-aregolandnative/android/src/main/java/eu/aregoland/plugin/nativebridge/autofill/PublicSuffixData.kt", import.meta.url), "utf8");
  const chunks = [...kt.matchAll(/^    ("(?:[^"\\]|\\.)*"),$/gm)].map((m) => JSON.parse(m[1].replace(/\\\$/g, "$")));
  ok(chunks.length > 0 && chunks.join("") === PUBLIC_SUFFIX_RULES, `Kotlin list = TypeScript list (${PUBLIC_SUFFIX_RULES.split("\n").length} rules) [core]`);
  const ktCheck = readFileSync(new URL("../desktop/tauri-plugin-aregolandnative/android/src/test/java/eu/aregoland/plugin/nativebridge/autofill/AutofillLogicCheck.kt", import.meta.url), "utf8");
  check("AutofillLogicCheck holds the shared-host cases", /mallory\.github\.io/.test(ktCheck) && /"herokuapp\.com"/.test(ktCheck) && /foo\.com\.cn/.test(ktCheck), true);
  const am = readFileSync(new URL("../desktop/tauri-plugin-aregolandnative/android/src/main/java/eu/aregoland/plugin/nativebridge/autofill/AutofillMatch.kt", import.meta.url), "utf8");
  const core = readFileSync(new URL("../core/src/cards/passwords/public_suffix_list.txt", import.meta.url), "utf8")
    .split("\n").filter((l) => l && !l.startsWith("//")).join("\n");
  ok(core === PUBLIC_SUFFIX_RULES, `core list = TypeScript list (4460f) [core]`);
  check("AutofillMatch has no hand list left", /TWO_LABEL_SUFFIXES/.test(am), false);
}

if (fail) { console.log(`\ndomain-match: ${fail} check(s) red`); process.exit(1); }
console.log("\ndomain-match: all checks green");
