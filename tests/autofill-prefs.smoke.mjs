// 3372c — the two device markers of the autofill card (autofill-prefs.ts,
// 597j): Chrome's tick (the app cannot see Chrome's setting, so the person
// ticks it) and the dismissed hint. Unset reads as no, set/unset round-trips,
// and the two never stand in for each other.
//
// Runs as:  npx tsx tests/autofill-prefs.smoke.mjs

let failed = 0;
const ok = (cond, label) => { console.log((cond ? "  ok  " : "  XX  ") + label); if (!cond) failed++; };

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => { store.set(k, String(v)); },
  removeItem: (k) => { store.delete(k); },
  clear: () => store.clear(),
  key: (i) => [...store.keys()][i] ?? null,
  get length() { return store.size; },
};

const p = await import("../src/app/lib/passwords/autofill-prefs.ts");
// 3828d: the rules run in the core's cards module (card 0.134.5).
await (await import("../src/app/lib/core/app-core.ts")).whenCards();

ok(p.isChromeAutofillTicked() === false, "Chrome not ticked by default");
ok(p.isAutofillHintDismissed() === false, "hint not dismissed by default");

p.setChromeAutofillTicked(true);
ok(p.isChromeAutofillTicked() === true, "Chrome tick is remembered");
ok(p.isAutofillHintDismissed() === false, "ticking Chrome does not dismiss the hint");
p.setChromeAutofillTicked(false);
ok(p.isChromeAutofillTicked() === false, "un-ticking is remembered");

p.dismissAutofillHint();
ok(p.isAutofillHintDismissed() === true, "a dismissed hint stays dismissed");
ok(p.isChromeAutofillTicked() === false, "dismissing the hint does not tick Chrome");

store.set("aregoland_autofill_chrome_ticked", "true");
ok(p.isChromeAutofillTicked() === false, "only the stored '1' counts as ticked");

if (failed) { console.error(`\n${failed} check(s) failed`); process.exit(1); }
console.log("\nautofill-prefs: all checks green");
