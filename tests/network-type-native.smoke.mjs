// 3630k — the iPhone's network type comes from its shell.
//
// THE FINDING (diagnose #123, 22.10.): every iPhone report read „Netz dieses
// Geräts: unbekannt (der Browser verrät es nicht)" — WKWebView has no
// `navigator.connection`. The shell's path monitor knows (NetworkPath.swift).
//
// HOLDS:
//   N1  without browser interface and shell answer: „unbekannt"
//   N2  the shell's `shell_info` type names the network
//   N3  a change event from the shell updates it
//   N4  the browser interface, where there is one, goes first
//   N5  isOnCellular stays with the browser interface (no new braking on iOS)
//
// Runs as:  npx tsx tests/network-type-native.smoke.mjs

const win = new EventTarget();
globalThis.window = win;
Object.defineProperty(globalThis, "navigator", { value: { userAgent: "smoke" }, configurable: true });
globalThis.CustomEvent ??= class extends Event { constructor(t, i) { super(t); this.detail = i?.detail; } };

const N = await import("../src/app/lib/network-type.ts");

let failed = 0;
const ok = (cond, label) => {
  if (cond) console.log(`  ok  ${label}`);
  else { failed++; console.error(`  XX  ${label}`); }
};

ok(N.networkTypeLabel() === N.NETWORK_UNKNOWN, "N1 nothing known: unbekannt");
N.setNativeNetworkType("wifi");
ok(N.networkTypeLabel() === "WLAN", `N2 the shell's type names it (${N.networkTypeLabel()})`);
win.dispatchEvent(new CustomEvent(N.NATIVE_NETWORK_TYPE_EVENT, { detail: { type: "cellular" } }));
ok(N.networkTypeLabel() === "Mobilfunk", `N3 a change event updates it (${N.networkTypeLabel()})`);
ok(N.isOnCellular() === false, "N5 isOnCellular stays with the browser interface");
Object.defineProperty(globalThis, "navigator", { value: { userAgent: "smoke", connection: { type: "ethernet" } }, configurable: true });
ok(N.networkTypeLabel() === "Kabel", "N4 the browser interface goes first");

console.log(failed ? `\n${failed} failed` : "\nall green");
process.exit(failed ? 1 : 0);
