// Geräte-Liste an Verwalter binden (Aufgabe 834o) — der Roster-Empfang auf der
// VERWALTER-LINIE (Kind ← Verwalter) akzeptiert eine Geräte-Liste nur, wenn die
// Beglaubigungs-Kette aus 834n aufgeht (Geräte-Schlüssel self-zertifizierend zur
// verankerten Verwalter-ID → beglaubigt Konto-Schlüssel → signiert die Liste).
//
// Sichert die WIRING in handleIncomingDeviceRoster ab:
//   • Verwalter-Linie + gültige Kette → akzeptiert + gespeichert.
//   • Verwalter-Linie ohne Beglaubigung → abgelehnt + NICHT gespeichert (kein TOFU-Rückfall).
//   • Verwalter-Linie mit abweichendem Absender → abgelehnt.
//   • NORMALE Kontakt-Linie (peer nicht in getVerwalter) → unveränderter verifyIncoming-Weg.
//
// Läuft als:  npx tsx tests/guardian-roster-binding.smoke.mjs

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
  key: (i) => Array.from(store.keys())[i] ?? null,
  get length() { return store.size; },
};
globalThis.window = globalThis;
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };
const listeners = new Map();
globalThis.addEventListener = (t, fn) => { if (!listeners.has(t)) listeners.set(t, new Set()); listeners.get(t).add(fn); };
globalThis.removeEventListener = (t, fn) => { listeners.get(t)?.delete(fn); };
globalThis.dispatchEvent = (ev) => { for (const fn of listeners.get(ev.type) ?? []) fn(ev); return true; };

const { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk, signData } =
  await import("../src/app/auth/crypto.ts");
const { ensureAccountKeyCert } = await import("../src/app/lib/account-key-cert.ts");
const { handleIncomingDeviceRoster } = await import("../src/app/lib/device-roster-share.ts");

let failed = 0;
function ok(cond, msg) { if (!cond) { console.error("FAIL:", msg); failed++; } else console.log("ok:", msg); }

// Spiegelt canonicalRoster aus device-roster-share.ts (kanonische Liste zum Signieren).
function canonicalRoster(devices, updatedAt) {
  const sorted = [...devices]
    .map((d) => ({ deviceId: d.deviceId, publicKeyJwk: d.publicKeyJwk, isMain: d.isMain === true }))
    .sort((a, b) => (a.deviceId < b.deviceId ? -1 : a.deviceId > b.deviceId ? 1 : 0));
  return JSON.stringify({ devices: sorted, updatedAt });
}
const rostersSaved = () => JSON.parse(store.get("aregoland_contact_device_rosters") ?? "{}");

// ── Verwalter aufbauen: Identität + Konto-Schlüssel + Beglaubigung, dann Roster bauen ──
const gPair = await generateIdentityKeyPair();
const { publicKeyJwk: gIdPub, privateKeyJwk: gIdPriv } = await exportKeyPairAsJWK(gPair);
const guardianId = await deriveDeviceIdFromJwk(gIdPub); // 96-bit, self-zertifizierend
const gAcct = await generateIdentityKeyPair();
const { publicKeyJwk: acctPub, privateKeyJwk: acctPriv } = await exportKeyPairAsJWK(gAcct);

store.set("aregoland_identity", JSON.stringify({ deviceId: guardianId, publicKeyJwk: gIdPub, privateKeyJwk: gIdPriv, keyType: "jwk", createdAt: "2026-01-01T00:00:00.000Z" }));
store.set("aregoland_account_key", JSON.stringify({ publicKeyJwk: acctPub, privateKeyJwk: acctPriv, createdAt: "2026-01-01T00:00:00.000Z" }));
const cert = await ensureAccountKeyCert({ allowTouch: false });
ok(!!cert, "Verwalter: Beglaubigung erstellt");

const devices = [{ deviceId: guardianId, publicKeyJwk: gIdPub, isMain: true }];
const updatedAt = "2026-01-02T00:00:00.000Z";
const canonical = canonicalRoster(devices, updatedAt);
const accountSignature = await signData({ keyType: "jwk", privateKeyJwk: acctPriv }, canonical);
const deviceSignature = await signData({ keyType: "jwk", privateKeyJwk: gIdPriv }, canonical);
const roster = { _t: "device_roster", senderDeviceId: guardianId, devices, updatedAt, signature: deviceSignature, accountKeyJwk: acctPub, accountSignature, accountKeyCert: cert };

// ── Auf die KIND-Seite wechseln: Verwalter verankert (getVerwalter = [guardianId]) ──
store.delete("aregoland_account_key");
store.delete("aregoland_account_key_cert");
store.set("aregoland_identity", JSON.stringify({ deviceId: "child00000000000000000000", is_child: true, guardians: [guardianId], keyType: "jwk", createdAt: "2026-01-01T00:00:00.000Z" }));

// ── 1. Verwalter-Linie + gültige Kette → akzeptiert + gespeichert ──
ok(await handleIncomingDeviceRoster(guardianId, roster), "gültige Verwalter-Kette → akzeptiert");
ok(!!rostersSaved()[guardianId], "gültige Kette → Roster gespeichert");

// ── 2. Ohne Beglaubigung → abgelehnt + NICHT (neu) gespeichert ──
store.delete("aregoland_contact_device_rosters");
const noCert = { ...roster, accountKeyCert: undefined };
ok(!(await handleIncomingDeviceRoster(guardianId, noCert)), "Verwalter-Linie ohne Beglaubigung → abgelehnt (kein TOFU-Rückfall)");
ok(!rostersSaved()[guardianId], "ohne Beglaubigung → nicht gespeichert");

// ── 3. Abweichender Absender → abgelehnt ──
const wrongSender = { ...roster, senderDeviceId: "abcabcabcabcabcabcabcabc" };
ok(!(await handleIncomingDeviceRoster(guardianId, wrongSender)), "abweichender Absender → abgelehnt");

// ── 4. Gefälschter Konto-Schlüssel (Server-Injektion) → abgelehnt ──
const forgePair = await generateIdentityKeyPair();
const { publicKeyJwk: forgePub, privateKeyJwk: forgePriv } = await exportKeyPairAsJWK(forgePair);
const forgeSig = await signData({ keyType: "jwk", privateKeyJwk: forgePriv }, canonical);
ok(!(await handleIncomingDeviceRoster(guardianId, { ...roster, accountKeyJwk: forgePub, accountSignature: forgeSig })),
   "gefälschter Konto-Schlüssel ohne passende Beglaubigung → abgelehnt");

// ── 5. NORMALE Kontakt-Linie (peer NICHT verankert) → verifyIncoming-Weg unverändert ──
store.delete("aregoland_contact_device_rosters");
store.set("aregoland_identity", JSON.stringify({ deviceId: "child00000000000000000000", keyType: "jwk", createdAt: "2026-01-01T00:00:00.000Z" })); // keine guardians
ok(await handleIncomingDeviceRoster(guardianId, roster), "normale Linie: gültige Geräte-Signatur → akzeptiert (verifyIncoming unverändert)");
ok(!!rostersSaved()[guardianId], "normale Linie → gespeichert");

if (failed) { console.error(`\n${failed} FAIL`); process.exit(1); }
console.log("\nAlle Verwalter-Roster-Bindungs-Prüfungen grün.");
