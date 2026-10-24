// 3630j — a line that repeats is counted, not stored again.
//
// THE FINDING (diagnose #116/#119/#125/#132, 22.10.): the 240 entries of a
// probe were spent on noise — 30× „reminder scheduled kind=event count=0" in
// one millisecond, eight identical „ICE relay" lines per setup, the identity
// checks every minute (#132: 233 entries were one hour) — and the older,
// useful lines were cut.
//
// HOLDS:
//   C1  thirty identical lines in a row are one entry „×30"
//   C2  a trio that takes turns (A B C A B C …) is three entries, a request's
//       trailing duration does not make it new
//   C3  a changed detail is a new line
//   C4  after the window an identical line is a new entry
//   C5  the daily „since" still finds a line whose last repeat is new
//
// Counter-check (3642bk: the rule runs in the core): in `Diag::log` of
// core/src/cards/app/diag.rs `if !count_repeat(b, …)?` → `if true`, `pnpm core:wasm` → C1 red.
//
// Runs as:  npx tsx tests/diagnostics-repeat-collapse.smoke.mjs

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  key: (i) => [...store.keys()][i] ?? null,
  get length() { return store.size; },
  clear: () => store.clear(),
};
globalThis.window = globalThis;
globalThis.location = { href: "https://app.aregoland.eu/", origin: "https://app.aregoland.eu", hostname: "app.aregoland.eu" };
globalThis.addEventListener = () => {};

const { logDiag, setProbeEnabled, clearProbe, probeCount, getProbeText, REPEAT_WINDOW_MS } = await import("../src/app/lib/diagnostics.ts");

let failed = 0;
const ok = (cond, label) => {
  if (cond) console.log(`  ok  ${label}`);
  else { failed++; console.error(`  XX  ${label}`); }
};
let NOW = 1_800_000_000_000;
Date.now = () => NOW;

setProbeEnabled("day", true);
clearProbe("day");
for (let i = 0; i < 30; i++) logDiag("day", "reminder scheduled", "kind=event count=0");
ok(probeCount("day") === 1, `C1 thirty identical lines are one entry (${probeCount("day")})`);
NOW += 5_000;
logDiag("day", "reminder scheduled", "kind=event count=0");
ok(/count=0  ×31, zuletzt /.test(getProbeText("day", "Alltag")), "C1 … it says how often and until when");

setProbeEnabled("network", true);
clearProbe("network");
for (let i = 0; i < 20; i++) {
  NOW += 20_000;
  logDiag("network", "POST 200", "path=/identity/list");
  logDiag("network", "POST 200", `path=/identity/revocation-check sent=40B +${600 + i}ms`);
  logDiag("network", "POST 200", "path=/identity/suspension-check");
}
ok(probeCount("network") === 3, `C2 a trio that takes turns is three entries (${probeCount("network")})`);

clearProbe("day");
logDiag("day", "reminder scheduled", "kind=event count=0");
logDiag("day", "reminder scheduled", "kind=event count=1");
ok(probeCount("day") === 2, "C3 a changed detail is a new line");

clearProbe("day");
logDiag("day", "tick", "x");
NOW += REPEAT_WINDOW_MS + 1;
logDiag("day", "tick", "x");
ok(probeCount("day") === 2, "C4 after the window the same line is a new entry");

clearProbe("day");
logDiag("day", "tick", "y");
const since = NOW + 1;
NOW += 60_000;
logDiag("day", "tick", "y");
ok(probeCount("day", since) === 1 && getProbeText("day", "Alltag", since).includes("×2"), "C5 the daily since finds the line whose last repeat is new");

console.log(failed ? `\n${failed} failed` : "\nall green");
process.exit(failed ? 1 : 0);
