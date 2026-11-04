// 3630h — the report says how much the web layer holds.
//
// THE FINDING (diagnose #116, 22.10.): `prozess=neu ende=speicher` — Android
// ended the app for memory, and nothing in the report said whether the app had
// grown big or a cached process was simply evicted first.
//
// HOLDS:
//   H1  with `performance.memory` (Chromium) the header carries used and limit in MB
//   H2  without it (Safari, Firefox) the line is left out, nothing invented
//   H3  4306c: the Mac app (`aregoland://`, no ShellInfo) is named, not „Browser/PWA" (#172)
//
// Runs as:  npx tsx tests/diagnostics-web-heap.smoke.mjs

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

const { getProbeText, webHeapLine } = await import("../src/app/lib/diagnostics.ts");

let failed = 0;
const ok = (cond, label) => {
  if (cond) console.log(`  ok  ${label}`);
  else { failed++; console.error(`  XX  ${label}`); }
};
const MB = 1024 * 1024;

Object.defineProperty(globalThis.performance, "memory", { value: { usedJSHeapSize: 84 * MB, jsHeapSizeLimit: 4096 * MB }, configurable: true });
const head = getProbeText("connection", "Verbindung");
ok(head.includes("Speicher der Web-Schicht: 84 MB belegt von höchstens 4096 MB"), `H1 the header carries the heap (${webHeapLine()})`);

Object.defineProperty(globalThis.performance, "memory", { value: undefined, configurable: true });
ok(webHeapLine() === null && !getProbeText("connection", "Verbindung").includes("Speicher der Web-Schicht"), "H2 without performance.memory no line");

ok(getProbeText("connection", "Verbindung").includes("Plattform: Browser/PWA"), "H3 a browser still reads Browser/PWA");
globalThis.location = { href: "aregoland://app.localhost/", origin: "aregoland://app.localhost", hostname: "app.localhost", protocol: "aregoland:" };
ok(getProbeText("connection", "Verbindung").includes("Plattform: PC-Hülle Mac-App"), "H3 the Mac app names itself in the head");

console.log(failed ? `\n${failed} failed` : "\nall green");
process.exit(failed ? 1 : 0);
