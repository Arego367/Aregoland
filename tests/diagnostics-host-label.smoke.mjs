// Smoke-Test 3396: die Netz-Sonde der Diagnose schreibt einen Host nur bei
// Aregolands eigenen Servern im Klartext. Der eigene S3-/WebDAV-Server einer
// Person, ihre Heim-IP oder ein DynDNS-Name stehen nur als Art im Mitschnitt,
// ihr Pfad (Bucket-Namen) gar nicht — der Mitschnitt geht in der
// Entwicklungsphase täglich mit der AL-ID an uns.
//
// Läuft als:  npx tsx tests/diagnostics-host-label.smoke.mjs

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
globalThis.fetch = async () => ({ status: 200, headers: { get: () => null } });

const { initDiagnosticsProbes, setProbeEnabled, getProbeText, diagHostLabel } = await import("../src/app/lib/diagnostics.ts");

let failed = 0;
function check(name, actual, expected) {
  const ok = actual === expected;
  if (!ok) failed++;
  console.log(`${ok ? "✓" : "✗"} ${name}${ok ? "" : ` — erwartet ${expected}, bekommen ${actual}`}`);
}
const label = (u, app = "app.aregoland.eu") => diagHostLabel(new URL(u), app).host;

check("eigener Server bleibt", label("https://app.aregoland.eu/push"), "app.aregoland.eu");
check("eigene Subdomain bleibt", label("https://s3.aregoland.de/x"), "s3.aregoland.de");
check("Ort der App bleibt", label("http://tauri.localhost/assets/x.js", "tauri.localhost"), "tauri.localhost");
check("Google als Art", label("https://www.googleapis.com/drive/v3/files"), "google");
check("Heimnetz als Art", label("http://192.168.1.20:9555/nest/sync"), "lan");
check("localhost als Art", label("http://localhost:8080/x"), "lan");
check(".local als Art", label("http://nas.local/dav"), "lan");
check("andere IP als Art", label("http://84.12.3.4:9555/nest"), "ip");
check("IPv6 als Art", label("http://[2a01:4f8::1]/x"), "ip");
check("öffentlicher Dienst als Art", label("https://api.open-meteo.com/v1/forecast"), "public");
check("eigener Speicher als Art", label("https://meine-nextcloud.de/remote.php/dav"), "own-storage");
check("DynDNS als Art", label("https://familie-mueller.dyndns.org/nest"), "own-storage");
check("fremde Domain, die aregoland nur enthält, ist nicht unsere", label("https://aregoland.eu.evil.example/x"), "own-storage");

initDiagnosticsProbes();
setProbeEnabled("network", true);
await fetch("https://familienfotos-mueller.nbg1.your-objectstorage.com/familienfotos-mueller/blob-1", { method: "PUT", body: "abcd" });
await fetch("https://app.aregoland.eu/spaces/mine");
const text = getProbeText("network", "network");
check("kein Bucket-Name im Mitschnitt", text.includes("familienfotos"), false);
check("kein fremder Host im Mitschnitt", text.includes("your-objectstorage"), false);
check("fremder Aufruf als Art mit ganz verdecktem Pfad", text.includes("host=own-storage path=…"), true);
check("eigener Aufruf mit Host und Weg", text.includes("host=app.aregoland.eu path=/spaces/mine"), true);

if (failed) {
  console.error(`\n${failed} Prüfung(en) rot.`);
  process.exit(1);
}
console.log("\nalle Prüfungen grün.");
