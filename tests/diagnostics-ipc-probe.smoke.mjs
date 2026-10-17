// Smoke-Test 3360a: die Netz-Sonde der Diagnose schreibt Aufrufe über die
// IPC-Brücke der PC-App (Tauri `invoke` als fetch) NICHT mit. Sonst schrieb jede
// Zeile einen Speicher-Spiegel-Vorgang (`app_storage_write` über IPC), der wieder
// eine Zeile schrieb — ohne Ende (Windows-Gerät aus Support #17).
//
// Läuft als:  npx tsx tests/diagnostics-ipc-probe.smoke.mjs

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  key: (i) => [...store.keys()][i] ?? null,
  get length() { return store.size; },
  clear: () => store.clear(),
};
const fetched = [];
const listeners = {};
globalThis.window = globalThis;
globalThis.location = { href: "http://tauri.localhost/", origin: "http://tauri.localhost", hostname: "tauri.localhost" };
globalThis.addEventListener = (n, f) => ((listeners[n] ??= []).push(f));
globalThis.fetch = async (input) => {
  fetched.push(typeof input === "string" ? input : String(input));
  return { status: 200 };
};

const { initDiagnosticsProbes, isTauriIpcUrl, setProbeEnabled, probeCount } = await import("../src/app/lib/diagnostics.ts");

let failed = 0;
function check(name, actual, expected) {
  const ok = actual === expected;
  if (!ok) failed++;
  console.log(`${ok ? "✓" : "✗"} ${name}${ok ? "" : ` — erwartet ${expected}, bekommen ${actual}`}`);
}

check("Windows-IPC erkannt", isTauriIpcUrl("http://ipc.localhost/app_storage_write"), true);
check("macOS/Linux-IPC erkannt", isTauriIpcUrl("ipc://localhost/app_storage_rename"), true);
check("Kanal-Aufruf erkannt", isTauriIpcUrl("http://ipc.localhost/plugin%3A__TAURI_CHANNEL__%7Cfetch"), true);
check("Server ist kein IPC", isTauriIpcUrl("https://app.aregoland.eu/push/sync-wakeup"), false);
check("lokales Bundle ist kein IPC", isTauriIpcUrl("http://tauri.localhost/assets/x.js"), false);
check("relativer Pfad ist kein IPC", isTauriIpcUrl("/push/sync-wakeup"), false);

initDiagnosticsProbes();
setProbeEnabled("network", true);
const before = probeCount("network");

await fetch("http://ipc.localhost/app_storage_write", { method: "POST", body: "abcd" });
await fetch("ipc://localhost/app_storage_rename", { method: "POST" });
check("IPC-Aufrufe gehen durch", fetched.length, 2);
check("IPC-Aufrufe stehen nicht im Mitschnitt", probeCount("network") - before, 0);

await fetch("https://app.aregoland.eu/push/sync-wakeup", { method: "POST" });
check("Server-Aufruf geht durch", fetched.length, 3);
check("Server-Aufruf steht im Mitschnitt", probeCount("network") - before, 1);

if (failed) {
  console.error(`\n${failed} Prüfung(en) rot.`);
  process.exit(1);
}
console.log("\nalle Prüfungen grün.");
process.exit(0);
