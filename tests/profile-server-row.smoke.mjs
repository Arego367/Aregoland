// Aufgabe 2941e — Server-Zeile und lokaler Stand eines Profils laufen nicht
// auseinander; und die Registry-Antwort „du stehst nicht drin" kommt an.
//
// Vier Befunde aus dem Audit 2.7/2.8, jeder mit seinem kaputten Ausgangszustand:
//
//   A. `deleteProfile` sah die Antwort von /identity/unlink nicht an und löschte
//      den Schnappschuss — samt privatem Schlüssel — auch bei Ablehnung oder
//      ohne Netz. Übrig blieb eine Server-Zeile, die niemand mehr sieht und
//      niemand mehr beweisen kann.
//   B. `createSeparatedProfile` legte die Server-Zeile an und ließ sie stehen,
//      wenn danach das Lokale scheiterte (voller Speicher).
//   C. Ein weggelegtes Profil kam nach verlorener Liste als „nicht abgespalten,
//      nicht versteckt" zurück — ein verstecktes stand offen in der Wahl.
//   D. `/identity/list` → 403 `caller_not_linked_under_eudi` (das Gerät steht
//      nicht mehr unter dem Anker) fiel in „unbeantwortet"; der Hinweis
//      „nicht in der Geräte-Liste" konnte nie kommen. Und `unlinkDevice`
//      lieferte ohne Anker `[]` statt zu scheitern.
//
// Gegenprobe (von Hand, 05.10.2026, Quelle danach zurückgelegt): die
// Antwort-Prüfung in `deleteProfile` abgeschaltet → Block A rot; das
// `dropServerRow()` in `createSeparatedProfile` weg → Block B rot; die Flags in
// `orphanMetaFor` hart auf `false` → Block C rot; `notLinked` in
// `fetchOwnCluster` hart auf `false` → Block D rot.
//
// Lauf:  npx tsx tests/profile-server-row.smoke.mjs

import { webcrypto } from "node:crypto";

let failed = 0;
const ok = (label, cond) => {
  console.log((cond ? "✓ " : "✗ ") + label);
  if (!cond) failed++;
};

// ── Minimal-Browser mit abschaltbarem Schreiben je Schlüssel ────────────────
const store = new Map();
const refuse = new Set(); // Schlüssel, deren Schreiben „voll" meldet
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => {
    if (refuse.has(k)) {
      const err = new Error("quota");
      err.name = "QuotaExceededError";
      err.code = 22;
      throw err;
    }
    store.set(k, String(v));
  },
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
  key: (i) => [...store.keys()][i] ?? null,
  get length() { return store.size; },
};
globalThis.window = {
  localStorage: globalThis.localStorage,
  location: { reload: () => {} },
  addEventListener: () => {},
  removeEventListener: () => {},
  dispatchEvent: () => true,
};
globalThis.CustomEvent ??= class CustomEvent { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
Object.defineProperty(globalThis, "navigator", { value: {}, configurable: true });
if (!globalThis.crypto?.subtle) globalThis.crypto = webcrypto;

// ── Der gestellte Server ────────────────────────────────────────────────────
let answer = {};            // url → () => Response-Stand
const calls = [];
globalThis.fetch = async (url, init = {}) => {
  const body = init.body ? JSON.parse(init.body) : null;
  calls.push({ url: String(url), body, headers: init.headers ?? {} });
  const a = answer[String(url)];
  if (!a) return { ok: false, status: 500, json: async () => ({}) };
  const r = a(body);
  if (r === "network") throw new TypeError("Failed to fetch");
  return { ok: r.status >= 200 && r.status < 300, status: r.status, json: async () => r.json ?? {} };
};
window.fetch = globalThis.fetch;
const res = (status, json) => () => ({ status, json });

const { subtle } = globalThis.crypto;
const kp = await subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
const caller = {
  deviceId: "main-device",
  displayName: "Haupt",
  publicKeyJwk: await subtle.exportKey("jwk", kp.publicKey),
  privateKeyJwk: await subtle.exportKey("jwk", kp.privateKey),
  createdAt: new Date().toISOString(),
  keyMaterial: "software",
  keyType: "jwk",
};
const HASH = "anchor-2941e";

const {
  listProfiles, getActiveProfileId, deleteProfile, createSeparatedProfile, switchProfile,
  setProfileHidden, listOrphanProfileSnapshots, PROFILE_STORAGE_FULL,
} = await import("../src/app/lib/profiles.ts");
const { IDENTITY_STORAGE_KEY, EUDI_HASH_KEY, readOwnClusterDevices, unlinkDevice } =
  await import("../src/app/auth/identity.ts");

function seedTwoProfiles() {
  store.clear();
  refuse.clear();
  store.set(IDENTITY_STORAGE_KEY, JSON.stringify(caller));
  store.set(EUDI_HASH_KEY, HASH);
  store.set("aregoland_profiles", JSON.stringify([
    { id: "main-device", name: "Persönlich", deviceId: "main-device", isSeparated: false, isHidden: false, createdAt: "2026-01-01T00:00:00.000Z" },
    { id: "sep-device", name: "Geheim", deviceId: "sep-device", isSeparated: true, isHidden: false, createdAt: "2026-01-02T00:00:00.000Z" },
  ]));
  store.set("aregoland_active_profile_id", "main-device");
  store.set("__p_sep-device__aregoland_identity", JSON.stringify({ deviceId: "sep-device", displayName: "Sep", privateKeyJwk: { k: "geheim" } }));
}
const sepSnapshotKeys = () => [...store.keys()].filter((k) => k.startsWith("__p_sep-device__"));

// ── A. deleteProfile entfernt lokal erst, wenn der Server-Eintrag weg ist ────
for (const [label, how] of [
  ["Ablehnung 403", res(403, { error: "device_not_verified" })],
  ["kein Netz", () => "network"],
  ["Serverfehler 500", res(500, {})],
  ["404 aus anderem Grund", res(404, { error: "irgendwas" })],
]) {
  seedTwoProfiles();
  answer = { "/identity/unlink": how };
  let threw = null;
  try { await deleteProfile("sep-device", HASH, caller); } catch (e) { threw = e?.message; }
  ok(`A ${label}: wirft`, threw === "server_unlink_failed");
  ok(`A ${label}: Schnappschuss samt Schlüssel bleibt`, sepSnapshotKeys().length === 1);
  ok(`A ${label}: Listen-Eintrag bleibt`, listProfiles().some((p) => p.id === "sep-device"));
}
for (const [label, how] of [
  ["angenommen 200", res(200, { ok: true })],
  ["schon weg (404 target_not_linked)", res(404, { error: "target_not_linked" })],
]) {
  seedTwoProfiles();
  answer = { "/identity/unlink": how };
  let threw = null;
  try { await deleteProfile("sep-device", HASH, caller); } catch (e) { threw = e?.message ?? "x"; }
  ok(`A ${label}: kein Fehler`, threw === null);
  ok(`A ${label}: Schnappschuss weg`, sepSnapshotKeys().length === 0);
  ok(`A ${label}: Listen-Eintrag weg`, !listProfiles().some((p) => p.id === "sep-device"));
}

// ── B. createSeparatedProfile nimmt die Server-Zeile bei lokalem Scheitern zurück
seedTwoProfiles();
answer = {
  "/identity/separate": res(200, { ok: true }),
  "/identity/unlink": res(200, { ok: true }),
};
calls.length = 0;
refuse.add("aregoland_profiles"); // die Liste nimmt den neuen Eintrag nicht
let threwB = null;
try { await createSeparatedProfile("Neu", HASH, caller); } catch (e) { threwB = e?.message; }
const sep = calls.find((c) => c.url === "/identity/separate");
const back = calls.find((c) => c.url === "/identity/unlink");
ok("B lokales Scheitern meldet vollen Speicher", threwB === PROFILE_STORAGE_FULL);
ok("B Server-Zeile wurde angelegt", !!sep);
ok("B … und wieder entlinkt", !!back && back.body?.target_device_id === sep?.body?.new_device_id);
ok("B entlinkt signiert vom Aufrufer", back?.body?.device_id === "main-device" && typeof back?.body?.signature === "string");
ok("B voriges Profil ist wieder aktiv und ganz", getActiveProfileId() === "main-device" && store.get(EUDI_HASH_KEY) === HASH);

seedTwoProfiles();
calls.length = 0;
const made = await createSeparatedProfile("Neu", HASH, caller);
ok("B ohne Scheitern kein Entlinken", !calls.some((c) => c.url === "/identity/unlink") && !!made?.id);

// ── C. Weggelegtes Profil bringt seine Flags mit ────────────────────────────
// Ausgangslage: Haupt-Profil aktiv, ein verstecktes abgespaltenes daneben.
seedTwoProfiles();
switchProfile("sep-device");                       // Haupt weglegen, Sep hervorholen
setProfileHidden("sep-device", true);              // aktiv versteckt
switchProfile("main-device");                      // Sep (versteckt) weglegen
setProfileHidden("sep-device", true);              // (idempotent, inaktiv)
store.delete("aregoland_profiles");                // die Liste geht verloren (2098l)
const orphan = listOrphanProfileSnapshots().find((p) => p.id === "sep-device");
ok("C weggelegtes Profil wird gefunden", !!orphan);
ok("C abgespalten bleibt abgespalten", orphan?.isSeparated === true);
ok("C versteckt bleibt versteckt", orphan?.isHidden === true);
ok("C interner Name kommt mit", orphan?.name === "Geheim");

// Ein inaktives Profil umstellen → die Kopie im Schnappschuss folgt.
seedTwoProfiles();
switchProfile("sep-device");
switchProfile("main-device");
setProfileHidden("sep-device", true);
store.delete("aregoland_profiles");
ok("C Verstecken eines inaktiven Profils reist in den Schnappschuss",
  listOrphanProfileSnapshots().find((p) => p.id === "sep-device")?.isHidden === true);

// ── D. Registry: „du stehst nicht drin" kommt an; unlinkDevice scheitert laut
seedTwoProfiles();
(await import("../src/app/auth/session-token.ts")).setSessionToken("tok");
answer = { "/identity/list": res(403, { error: "caller_not_linked_under_eudi" }) };
ok("D 403 caller_not_linked_under_eudi → missing", (await readOwnClusterDevices()).self === "missing");
answer = { "/identity/list": res(401, { error: "auth_required" }) };
ok("D 401 (kein Ausweis) → unanswered", (await readOwnClusterDevices()).self === "unanswered");
// 3359: the refused token stops counting; without one nothing goes out.
const { getSessionToken } = await import("../src/app/auth/session-token.ts");
ok("D 401 → der Token gilt nicht mehr", getSessionToken() === null);
answer = { "/identity/list": res(200, { linked_identities: [{ device_id: "main-device", is_separated: 0 }] }) };
const askedBefore = calls.length;
ok("D ohne Token → unanswered, keine Anfrage",
  (await readOwnClusterDevices()).self === "unanswered" && calls.length === askedBefore);
(await import("../src/app/auth/session-token.ts")).setSessionToken("tok");
answer = { "/identity/list": res(403, { error: "anderes" }) };
ok("D 403 aus anderem Grund → unanswered", (await readOwnClusterDevices()).self === "unanswered");
answer = { "/identity/list": () => "network" };
ok("D kein Netz → unanswered", (await readOwnClusterDevices()).self === "unanswered");
answer = { "/identity/list": res(200, { linked_identities: [{ device_id: "main-device", is_separated: 0 }] }) };
ok("D eigene Zeile drin → listed", (await readOwnClusterDevices()).self === "listed");

// 3301 (F2): a separated profile is a cluster of its own (`profile_root`).
switchProfile("sep-device");
(await import("../src/app/auth/session-token.ts")).setSessionToken("tok-sep");
store.set(EUDI_HASH_KEY, HASH);
answer = { "/identity/list": res(200, { linked_identities: [
  { device_id: "sep-device", is_separated: 1, profile_root: "sep-device" },
  { device_id: "sep-second", is_separated: 1, profile_root: "sep-device" },
  { device_id: "other-profile", is_separated: 1, profile_root: "other-profile" },
] }) };
const profileCluster = await readOwnClusterDevices();
ok("D Profil-Gerät → die Geräte SEINES Profils, kein anderes Profil",
  profileCluster.self === "listed" && profileCluster.devices.map((d) => d.deviceId).sort().join(",") === "sep-device,sep-second");
answer = { "/identity/list": res(200, { linked_identities: [{ device_id: "sep-device", is_separated: 1 }] }) };
const oldServer = await readOwnClusterDevices();
ok("D älterer Server ohne profile_root → nur die eigene Zeile wie bisher",
  oldServer.devices.length === 1 && oldServer.devices[0].deviceId === "sep-device");
switchProfile("main-device");

store.delete(EUDI_HASH_KEY);
let threwD = null;
try { await unlinkDevice("other-device"); } catch (e) { threwD = e?.message; }
ok("D unlinkDevice ohne Anker wirft statt [] zu liefern", threwD === "unlink_failed");

console.log(failed === 0 ? "\nAlle Prüfungen bestanden." : `\n${failed} Prüfung(en) fehlgeschlagen.`);
process.exit(failed === 0 ? 0 : 1);
