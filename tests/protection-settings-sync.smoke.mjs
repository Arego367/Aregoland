// Die vier Schutz-Schalter reisen zwischen den eigenen Geräten (1685).
//
// Anlass (gemessen in 1685d/e): „Öffentlich auffindbar“, „Kontakt-Anfragen von
// Unbekannten“, „Pakete von Unbekannten“ und die Profil-Sichtbarkeit lagen je
// GERÄT, obwohl sie von „dir“ sprechen. Wer am Handy „blocken“ wählte, blieb am
// Tablet auf der offenen Voreinstellung — und stehen blieb damit der freiere
// Zustand, nicht der sichere (P16).
//
// Dieser Lauf fährt die ECHTEN Empfangsseiten (`internalApply…`) und den ECHTEN
// Verteiler zwischen zwei simulierten Geräten. Er misst:
//   1. Die Erst-Zusammenführung: zwei Geräte, die ihre Stände bisher je für
//      sich hielten, treffen sich — der schützendere Stand gewinnt, auf BEIDEN
//      Seiten, in beiden Reihenfolgen.
//   2. Danach Last-Write-Wins: wer später lockert, lockert kontoweit (die
//      Schutz-Regel gilt nur beim ersten Treffen, sonst liesse sich nie wieder
//      öffnen).
//   3. Die Kopplung aus 470: kommt die Anfragen-Sperre herein, geht „auffindbar“
//      mit aus.
//   4. Der Server-Stand der Anfragen-Sperre überschreibt den lokalen nicht mehr
//      in die offene Richtung: steht lokal „block“, geht „block“ an den Server.
//
// Was er NICHT misst (P14): den echten Transport zwischen Geräten (WebRTC,
// Umschläge) — dafür steht `tests/sync-engine.smoke.mjs`; hier wird der Stand
// eines Geräts dem anderen direkt über `buildFullState`/`applySyncState`
// gereicht, genau wie es der Transport täte.
//
// Lauf:  npx tsx tests/protection-settings-sync.smoke.mjs

let failed = 0;
const ok = (label, cond) => {
  console.log((cond ? "✓ " : "✗ ") + label);
  if (!cond) failed++;
};

// ── Zwei Geräte in einem Prozess: der Speicher wird umgeschaltet ────────────
const speicher = { A: new Map(), B: new Map() };
let aktiv = "A";
const ls = {
  getItem: (k) => (speicher[aktiv].has(k) ? speicher[aktiv].get(k) : null),
  setItem: (k, v) => { speicher[aktiv].set(k, String(v)); },
  removeItem: (k) => { speicher[aktiv].delete(k); },
  clear: () => speicher[aktiv].clear(),
  key: (i) => Array.from(speicher[aktiv].keys())[i] ?? null,
  get length() { return speicher[aktiv].size; },
};
globalThis.localStorage = ls;
globalThis.sessionStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
globalThis.window = globalThis;
const horcher = new Map();
globalThis.addEventListener = (t, fn) => { if (!horcher.has(t)) horcher.set(t, new Set()); horcher.get(t).add(fn); };
globalThis.removeEventListener = (t, fn) => { horcher.get(t)?.delete(fn); };
globalThis.dispatchEvent = (ev) => { for (const fn of horcher.get(ev.type) ?? []) fn(ev); return true; };
if (typeof globalThis.CustomEvent === "undefined") {
  globalThis.CustomEvent = class extends Event { constructor(t, o) { super(t); this.detail = o?.detail; } };
}
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };
if (!globalThis.navigator) globalThis.navigator = { userAgent: "node" };
if (!globalThis.crypto) globalThis.crypto = (await import("node:crypto")).webcrypto;

// Netz: der Server hält die Anfragen-Sperre je Geräte-Kennung.
const serverPolicy = new Map(); // deviceId -> accept (bool)
const netzLog = [];
globalThis.fetch = async (url, opts = {}) => {
  netzLog.push(`${opts.method ?? "GET"} ${url}`);
  const antwort = (status, body) => ({ ok: status < 300, status, json: async () => body, clone() { return this; } });
  if (String(url).startsWith("/contact-request-policy/")) {
    const id = decodeURIComponent(String(url).split("/")[2].split("?")[0]);
    return antwort(200, { accept: serverPolicy.has(id) ? serverPolicy.get(id) : true });
  }
  if (url === "/contact-request-policy" && opts.method === "POST") {
    const b = JSON.parse(opts.body);
    serverPolicy.set(b.deviceId, b.accept);
    return antwort(200, { ok: true });
  }
  if (url === "/directory") return antwort(200, { al_id: null });
  return antwort(404, {});
};

const directory = await import("../src/app/lib/directory.ts");
const crp = await import("../src/app/lib/contact-request-policy.ts");
const unknown = await import("../src/app/lib/menschen-unknown.ts");
const vis = await import("../src/app/lib/privacy-visibility.ts");

const identitaet = { deviceId: "dev-A", displayName: "A" };
// Die Server-Seite braucht eine signierte Anfrage; für diesen Lauf zählt nur,
// WAS geschickt wird. Die Signatur kommt aus dem echten Modul, der Schlüssel
// wird zur Laufzeit erzeugt.
const kp = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
identitaet.privateKeyJwk = await crypto.subtle.exportKey("jwk", kp.privateKey);
identitaet.publicKeyJwk = await crypto.subtle.exportKey("jwk", kp.publicKey);

// ── 1. Erst-Zusammenführung, alle vier, in beiden Richtungen ────────────────
function frisch() { speicher.A.clear(); speicher.B.clear(); aktiv = "A"; }

for (const [name, lokal, fern, erwartet, anwenden, lesen, setzen] of [
  ["auffindbar", false, true, false, directory.internalApplyDiscoverable, directory.readDiscoverableSetting, (v) => localStorage.setItem("aregoland_discoverable", String(v))],
  ["auffindbar (andersrum)", true, false, false, directory.internalApplyDiscoverable, directory.readDiscoverableSetting, (v) => localStorage.setItem("aregoland_discoverable", String(v))],
  ["Anfragen", "block", "allow", "block", crp.internalApplyContactRequestPolicy, crp.readContactRequestPolicySetting, (v) => localStorage.setItem("aregoland_contact_request_policy", v)],
  ["Anfragen (andersrum)", "allow", "block", "block", crp.internalApplyContactRequestPolicy, crp.readContactRequestPolicySetting, (v) => localStorage.setItem("aregoland_contact_request_policy", v)],
  ["Unbekannte", "block", "allow", "block", unknown.internalApplyUnknownPolicy, unknown.readUnknownPolicySetting, (v) => localStorage.setItem("aregoland_unknown_policy", v)],
  ["Unbekannte (andersrum)", "allow", "block", "block", unknown.internalApplyUnknownPolicy, unknown.readUnknownPolicySetting, (v) => localStorage.setItem("aregoland_unknown_policy", v)],
]) {
  frisch();
  setzen(lokal);
  anwenden(fern);
  ok(`Erst-Abgleich ${name}: lokal ${lokal} + fern ${fern} → ${erwartet}`, lesen() === erwartet);
}

// Nach dem ersten Abgleich (Stempel liegt) gilt der zuletzt gesetzte Wert.
frisch();
localStorage.setItem("aregoland_unknown_policy", "block");
localStorage.setItem("aregoland_app_setting_at_unknown_policy", new Date().toISOString());
unknown.internalApplyUnknownPolicy("allow");
ok("Nach dem ersten Abgleich lockert ein neuerer Fern-Wert kontoweit", unknown.readUnknownPolicySetting() === "allow");

// Nie gesetzt (keine eigene Wahl) → der Fern-Wert gilt, auch wenn er offen ist.
frisch();
crp.internalApplyContactRequestPolicy("allow");
ok("Ohne eigene Wahl gilt der Fern-Wert", crp.readContactRequestPolicySetting() === "allow");

// Sichtbarkeit: je Feld die engere Stufe, bei zwei eigenen Listen die Schnittmenge.
{
  frisch();
  vis.savePrivacyVisibility({ personal: "all", address: "custom", contact: "none", social: "custom", addressCats: ["family", "friends"], socialCats: ["work"] });
  vis.internalApplyPrivacyVisibility({ personal: "custom", address: "custom", contact: "all", social: "all", personalCats: ["family"], addressCats: ["friends", "school"] });
  const v = vis.loadPrivacyVisibility();
  ok("Sichtbarkeit: all + custom → custom (mit der fremden Liste)", v.personal === "custom" && JSON.stringify(v.personalCats) === '["family"]');
  ok("Sichtbarkeit: custom + custom → Schnittmenge", v.address === "custom" && JSON.stringify(v.addressCats) === '["friends"]');
  ok("Sichtbarkeit: none + all → none", v.contact === "none");
  ok("Sichtbarkeit: custom + all → custom (eigene Liste)", v.social === "custom" && JSON.stringify(v.socialCats) === '["work"]');
}

// ── 3. Kopplung: Sperre schaltet „auffindbar“ mit ab ────────────────────────
frisch();
localStorage.setItem("aregoland_discoverable", "true");
localStorage.setItem("aregoland_contact_request_policy", "allow");
localStorage.setItem("aregoland_app_setting_at_contact_request_policy", new Date().toISOString());
crp.internalApplyContactRequestPolicy("block");
ok("Kommt die Anfragen-Sperre herein, geht „auffindbar“ mit aus", directory.readDiscoverableSetting() === false);
frisch();
localStorage.setItem("aregoland_contact_request_policy", "block");
directory.internalApplyDiscoverable(true);
ok("„auffindbar“ kommt nicht an, solange hier die Sperre steht", directory.readDiscoverableSetting() !== true);

// ── 4. Der Server holt die offene Richtung nicht mehr zurück ────────────────
frisch();
serverPolicy.set("dev-A", true); // Server-Zeile dieses Geräts: noch offen
localStorage.setItem("aregoland_contact_request_policy", "block"); // kam über den Topf
const gelesen = await crp.fetchContactRequestPolicy(identitaet);
ok("fetch: lokal „block“, Server offen → es bleibt „block“", gelesen === "block" && crp.readContactRequestPolicySetting() === "block");
ok("… und „block“ geht an den Server dieses Geräts", serverPolicy.get("dev-A") === false);
// Gegenprobe: ohne eigene Wahl übernimmt fetch den Server-Stand wie bisher.
frisch();
serverPolicy.set("dev-A", false);
const gelesen2 = await crp.fetchContactRequestPolicy(identitaet);
ok("Gegenprobe: ohne eigene Wahl gilt der Server-Stand", gelesen2 === "block" && crp.readContactRequestPolicySetting() === "block");

// ── 2. Zwei Geräte über den echten Verteiler ────────────────────────────────
// Der Verteiler hält seine Anmeldungen im Arbeitsspeicher, beide „Geräte“ teilen
// sich also dieselben Töpfe — nur der Speicher wird umgeschaltet. Das ist genau
// das, was hier gemessen werden soll: dieselbe Empfangsseite auf zwei Ständen.
{
  frisch();
  const engine = await import("../src/app/lib/sync-engine.ts");
  const { initSettingsSync } = await import("../src/app/lib/settings-sync.ts");
  engine.initSyncEngine();
  initSettingsSync();
  const nurSchalter = (p) => p === "setting_unknown_policy";

  aktiv = "A";
  localStorage.setItem("aregoland_unknown_policy", "block");
  aktiv = "B";
  localStorage.setItem("aregoland_unknown_policy", "allow");

  // Beide Stände lagen bisher je Gerät, ohne Stempel — beide bieten sich an.
  aktiv = "A";
  const standA = engine.buildFullState(nurSchalter);
  aktiv = "B";
  const standB = engine.buildFullState(nurSchalter);
  ok("Beide Geräte bieten ihren bisherigen Stand an", !!standA.pots.setting_unknown_policy?.length && !!standB.pots.setting_unknown_policy?.length);

  // B bekommt A's Stand, A bekommt B's Stand — die Reihenfolge, die ohne die
  // Schutz-Regel zum TAUSCH führte.
  aktiv = "B";
  await engine.applySyncState(standA, "dev-A");
  aktiv = "A";
  await engine.applySyncState(standB, "dev-B");
  aktiv = "A";
  const a = unknown.readUnknownPolicySetting();
  aktiv = "B";
  const b = unknown.readUnknownPolicySetting();
  ok(`Erstes Treffen: beide Geräte stehen auf „block“ (A=${a}, B=${b})`, a === "block" && b === "block");
}

console.log(failed ? `\n✗ protection-settings-sync: ${failed} Fehler` : "\n✓ protection-settings-sync: alles grün");
process.exit(failed ? 1 : 0);
