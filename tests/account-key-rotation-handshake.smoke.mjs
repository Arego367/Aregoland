// Der Konto-Schlüssel wechselt beim Entfernen und reist auf dem Handschlag
// (1843g, Card `4 People Module.md` 4.118).
//
// Drei Geräte eines Kontos, jedes mit EIGENEM Speicher: M entfernt R, S ist das
// übrige Gerät. Gefahren wird der echte `handleRotationFrame` (offer → request →
// deliver → ack) mit echten Schlüsseln und echter Versiegelung; die Registry
// antwortet über ein nachgestelltes `/identity/list`.
//
// Abgesichert:
//   1. M hält nach dem Wechsel K2 mit Kette, K1 ist bei M abgelöst.
//   2. S bekommt K2 samt Kette über `deliver` und hält danach K2.
//   3. Ein Aussteller, der nicht mehr in der Registry steht (R), bringt S nichts
//      unter — weder sein Geheimnis noch seinen Gegen-Wechsel K1 → K3.
//   4. Hat S das Geheimnis schon, aber den Schlüssel nicht, fragt S beim nächsten
//      Angebot NEU an, statt zu quittieren.
//   5. Der Wechsel steht im Abgleich-Stillstand (gelesen: der Aufruf sitzt im
//      Rückruf zwischen Stopp und Start).
//
// Läuft als:  npx tsx tests/account-key-rotation-handshake.smoke.mjs

const stores = new Map();
let current = new Map();
function useDevice(name) {
  if (!stores.has(name)) stores.set(name, new Map());
  current = stores.get(name);
}
globalThis.localStorage = {
  getItem: (k) => (current.has(k) ? current.get(k) : null),
  setItem: (k, v) => current.set(k, String(v)),
  removeItem: (k) => current.delete(k),
  clear: () => current.clear(),
  key: (i) => Array.from(current.keys())[i] ?? null,
  get length() { return current.size; },
};
globalThis.window = globalThis;
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {}, visibilityState: "visible" };
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: false }, configurable: true }); } catch { /* schon gesetzt */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.CustomEvent = class { constructor(type) { this.type = type; } };
globalThis.setTimeout = ((orig) => (fn, ms, ...a) => (ms >= 500 ? 0 : orig(fn, ms, ...a)))(globalThis.setTimeout);

/** Registry-Antwort je Gerät: wer gerade zum Konto gehört. */
let linked = [];
globalThis.fetch = async (url) => {
  if (String(url).includes("/identity/list")) {
    return { ok: true, json: async () => ({ linked_identities: linked.map((id) => ({ device_id: id, created_at: "2026-01-01T00:00:00.000Z" })) }) };
  }
  return { ok: false, json: async () => ({}) };
};

import { readFileSync } from "fs";
const { handleRotationFrame } = await import("../src/app/auth/account-secret-rotation.ts");
const { setAccountSecret, applyRotatedAccountSecret, getAccountSecret } = await import("../src/app/auth/account-secret.ts");
const accountKey = await import("../src/app/lib/account-key.ts");
const lineage = await import("../src/app/lib/account-key-lineage.ts");
const { deriveDeviceIdFromJwk, exportKeyPairAsJWK, generateIdentityKeyPair } = await import("../src/app/auth/crypto.ts");

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}
const canonicalPub = (jwk) => JSON.stringify({ kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y });
const same = (a, b) => !!a && !!b && canonicalPub(a) === canonicalPub(b);
const newPair = async () => exportKeyPairAsJWK(await generateIdentityKeyPair());

async function makeDevice() {
  const k = await newPair();
  return { ...k, deviceId: await deriveDeviceIdFromJwk(k.publicKeyJwk) };
}
const K1 = await newPair();
const devM = await makeDevice();
const devS = await makeDevice();
const devR = await makeDevice();
const roster = Object.fromEntries([devM, devS, devR].map((d) => [d.deviceId, { deviceId: d.deviceId, publicKeyJwk: d.publicKeyJwk, isMain: false, updatedAt: "2026-01-01T00:00:00.000Z" }]));

function setup(name, dev) {
  useDevice(name);
  current.clear();
  current.set("aregoland_identity", JSON.stringify({ deviceId: dev.deviceId, publicKeyJwk: dev.publicKeyJwk, privateKeyJwk: dev.privateKeyJwk, keyType: "jwk", displayName: "" }));
  current.set("aregoland_eudi_hash", "eudi-test");
  current.set("aregoland_account_devices", JSON.stringify(roster));
  current.set("aregoland_account_key", JSON.stringify({ publicKeyJwk: K1.publicKeyJwk, privateKeyJwk: K1.privateKeyJwk, createdAt: "2026-01-01T00:00:00.000Z" }));
  setAccountSecret("SECRET-ALT");
}
/** Gerät wechseln: Speicher UND Sitzungs-Stand der Nachfolge. */
function on(name) { useDevice(name); lineage.resetAccountKeyLineageForTests(); }
const localKeyPub = () => JSON.parse(current.get("aregoland_account_key") ?? "null")?.publicKeyJwk;
const localKeyRec = () => JSON.parse(current.get("aregoland_account_key") ?? "null");

setup("M", devM);
setup("S", devS);
setup("R", devR);

// ── 1. M entfernt R: Geheimnis und Schlüssel wechseln ────────────────────────
on("M");
const rotatedAt = new Date().toISOString();
applyRotatedAccountSecret("SECRET-NEU", rotatedAt);
current.set("aregoland_account_secret_rotation_pending", JSON.stringify({ rotatedAt, targets: [devS.deviceId] }));
const K2rec = await accountKey.rotateAccountKeyForRemoval();
ok(!!K2rec && same(localKeyPub(), K2rec.publicKeyJwk), "1: M hält den neuen Schlüssel K2");
ok((localKeyRec()?.lineage?.length ?? 0) === 1, "1: …mit der Kette K1 → K2");
ok(await lineage.isAccountKeyRetired(K1.publicKeyJwk), "1: bei M ist K1 abgelöst");

// ── Der Handschlag zwischen M und S, mit Postfächern ─────────────────────────
linked = [devM.deviceId, devS.deviceId]; // R steht nicht mehr in der Registry
async function pump(fromName, fromDev, toName, toDev, frames) {
  const outbox = [];
  on(toName);
  for (const f of frames) await handleRotationFrame(JSON.parse(f), fromDev.deviceId, (_pid, raw) => outbox.push(raw));
  on(fromName);
  return outbox;
}
async function offerFrom(name, dev, target, extra = {}) {
  on(name);
  const out = [];
  const { nudgeRotationDelivery } = await import("../src/app/auth/account-secret-rotation.ts");
  nudgeRotationDelivery(target.deviceId, (_p, raw) => out.push(raw));
  // Waits on the offer on the wire with a deadline, not a 50x10 ms budget: under
  // gate load the clock lost (2585).
  const bis = Date.now() + 10_000;
  while (out.length === 0 && Date.now() < bis) await new Promise((r) => setTimeout(r, 10));
  return out.map((raw) => JSON.stringify({ ...JSON.parse(raw), ...extra }));
}
/** Ein Angebot von Hand, in der Form von `nudgeRotationDelivery`, unterschrieben
 *  mit dem echten Geräte-Schlüssel des Ausstellers. */
async function manualOffer(from, to, at, keyFp) {
  const { signData } = await import("../src/app/auth/crypto.ts");
  const sig = await signData({ keyType: "jwk", privateKeyJwk: from.privateKeyJwk }, `${to.deviceId}secret-rotate-offer${from.deviceId}${at}`);
  return JSON.stringify({ _dsrot: "offer", from: from.deviceId, to: to.deviceId, rotated_at: at, sig, ...(keyFp ? { key_fp: keyFp } : {}) });
}

{
  const offer = await offerFrom("M", devM, devS);
  ok(offer.length === 1 && JSON.parse(offer[0]).key_fp === await lineage.accountKeyFingerprint(K2rec.publicKeyJwk), "2: das Angebot nennt den Fingerabdruck von K2");
  const request = await pump("M", devM, "S", devS, offer);
  ok(request.length === 1 && JSON.parse(request[0])._dsrot === "request", "2: S fragt an");
  const deliver = await pump("S", devS, "M", devM, request);
  ok(deliver.length === 1 && JSON.parse(deliver[0])._dsrot === "deliver", "2: M liefert");
  ok(!deliver[0].includes(K2rec.privateKeyJwk.d), "2: der neue private Teil steht nicht offen im Rahmen");
  const ack = await pump("M", devM, "S", devS, deliver);
  on("S");
  ok(getAccountSecret() === "SECRET-NEU", "2: S hält das neue Geheimnis");
  ok(same(localKeyPub(), K2rec.publicKeyJwk), "2: S hält K2");
  ok((localKeyRec()?.lineage?.length ?? 0) === 1, "2: …samt Kette");
  ok(await lineage.isAccountKeyRetired(K1.publicKeyJwk), "2: bei S ist K1 abgelöst");
  ok(ack.some((raw) => JSON.parse(raw)._dsrot === "ack"), "2: S quittiert");
}

// ── 3. R als Aussteller: nicht mehr in der Registry ──────────────────────────
{
  on("R");
  // R bereitet einen eigenen Wechsel K1 → K3 vor und bietet ihn S an.
  const rAt = new Date(Date.now() + 1000).toISOString();
  applyRotatedAccountSecret("SECRET-VON-R", rAt);
  current.set("aregoland_account_secret_rotation_pending", JSON.stringify({ rotatedAt: rAt, targets: [devS.deviceId] }));
  const K3rec = await accountKey.rotateAccountKeyForRemoval();
  // S soll zusätzlich noch auf K1 stehen, damit ein Übernehmen sichtbar würde.
  setup("S", devS);
  // Von Hand gebaut, in der Form von `nudgeRotationDelivery`: das drosselt je
  // Ziel zehn Sekunden, und S ist in Abschnitt 2 schon angeboten worden — ein
  // echtes Stupsen käme hier gar nicht an, und „S fragt nicht an" hielte dann
  // aus dem falschen Grund (2592).
  const offer = [await manualOffer(devR, devS, rAt, await lineage.accountKeyFingerprint(K3rec.publicKeyJwk))];
  ok(JSON.parse(offer[0]).from === devR.deviceId && JSON.parse(offer[0]).rotated_at === rAt, "3: R's Angebot liegt vor");
  const request = await pump("R", devR, "S", devS, offer);
  ok(request.length === 0, "3: auf R's Angebot fragt S gar nicht erst an (R steht nicht in der Registry)");
  on("S");
  ok(same(localKeyPub(), K1.publicKeyJwk) && getAccountSecret() === "SECRET-ALT", "3: S hat weder R's Geheimnis noch R's K3");
  ok(!!K3rec, "3: (R hat seinen Gegen-Wechsel wirklich gebaut)");
  // Gegenprobe: dasselbe Angebot, R nur in der Registry — jetzt fragt S an. Das
  // Schweigen oben lag also an der Registry, nicht am Angebot. Die Uhr springt
  // über die Minute, die S die Registry-Antwort behält.
  const before = linked;
  const realNow = Date.now;
  linked = [...before, devR.deviceId];
  Date.now = () => realNow() + 61_000;
  const control = await pump("R", devR, "S", devS, offer);
  Date.now = realNow;
  linked = before;
  ok(control.length === 1 && JSON.parse(control[0])._dsrot === "request", "3: Gegenprobe — steht R in der Registry, fragt S auf dasselbe Angebot an");
}

// ── 4. Geheimnis schon da, Schlüssel nicht: S fragt neu an ───────────────────
// Das Angebot wird hier von Hand gebaut (`manualOffer`): M's Pendenz ist nach
// Abschnitt 2 geschlossen.
{
  on("M");
  current.set("aregoland_account_secret_rotation_pending", JSON.stringify({ rotatedAt, targets: [devS.deviceId] }));
  setup("S", devS);
  applyRotatedAccountSecret("SECRET-NEU", rotatedAt);
  const fp2 = await lineage.accountKeyFingerprint(K2rec.publicKeyJwk);
  const reply = await pump("M", devM, "S", devS, [await manualOffer(devM, devS, rotatedAt, fp2)]);
  ok(reply.length === 1 && JSON.parse(reply[0])._dsrot === "request", "4: mit Geheimnis, aber ohne K2 quittiert S nicht, sondern fragt an");
  const deliver = await pump("S", devS, "M", devM, reply);
  await pump("M", devM, "S", devS, deliver);
  on("S");
  ok(same(localKeyPub(), K2rec.publicKeyJwk), "4: …und hält danach K2");
  // Gegenprobe: jetzt hat S beides — dasselbe Angebot wird nur quittiert.
  const reply2 = await pump("M", devM, "S", devS, [await manualOffer(devM, devS, rotatedAt, fp2)]);
  ok(reply2.length === 1 && JSON.parse(reply2[0])._dsrot === "ack", "4: Gegenprobe — mit Geheimnis UND K2 wird nur quittiert");
  // Aussteller auf altem Stand (kein key_fp): wie bisher quittieren.
  setup("S", devS);
  applyRotatedAccountSecret("SECRET-NEU", rotatedAt);
  const reply3 = await pump("M", devM, "S", devS, [await manualOffer(devM, devS, rotatedAt, "")]);
  ok(reply3.length === 1 && JSON.parse(reply3[0])._dsrot === "ack", "4: Angebot ohne Fingerabdruck (alte Fassung) wird wie bisher quittiert");
}

// ── 5. Gelesen: der Wechsel sitzt im Stillstand des Abgleichs ────────────────
{
  const src = readFileSync(new URL("../src/app/auth/account-secret-rotation.ts", import.meta.url), "utf8");
  const begin = src.slice(src.indexOf("export async function beginAccountSecretRotation"));
  const body = begin.slice(0, begin.indexOf("\n}\n"));
  const stopIdx = src.indexOf("m.stopDeviceSync();");
  const cbIdx = src.indexOf("await whileStopped()");
  const startIdx = src.indexOf("await m.startDeviceSync();");
  ok(stopIdx > 0 && stopIdx < cbIdx && cbIdx < startIdx, "5: der Rückruf läuft zwischen Stopp und Start");
  ok(/restartDeviceSync\(async \(\) => \{[\s\S]*rotateAccountKeyForRemoval\(\)/.test(body), "5: der Wechsel läuft in diesem Rückruf");
  ok(!/rotateAccountKeyForRemoval[\s\S]*applyRotatedAccountSecret/.test(body), "5: …und erst nach dem neuen Geheimnis");
}

// ── 6. Was der Mensch sieht (1843r) — gelesen und gefahren ───────────────────
{
  const src = readFileSync(new URL("../src/app/components/settings/CloudDeviceBackupTab.tsx", import.meta.url), "utf8");
  const fn = src.slice(src.indexOf("const removeOtherDevice = async"), src.indexOf("const removeOwnDevice = async"));
  ok(/const \{ keyRotated \} = await beginAccountSecretRotation/.test(fn) && fn.includes("noteDeviceRemoved(device.deviceId, deviceLabel(device.deviceId), flagOk, keyRotated)"), "6: die Notiz erfährt, ob der Schlüssel-Wechsel wirklich lief");
  const touchAt = fn.indexOf("ensureAccountKeyCert({ allowTouch: true })");
  ok(touchAt > fn.indexOf("finally {") && touchAt > fn.indexOf("noteDeviceRemoved("), "6: die Fingerabdruck-Abfrage kommt NACH dem Entfernen — das Entfernen hängt nicht an ihr");
  ok(/if \(rotated && requiresTouchToSign\(loadIdentity\(\)\)\)/.test(fn), "6: …nur bei gelaufenem Wechsel und nur bei einem Fingerabdruck-Konto");
  ok(/try \{ await ensureAccountKeyCert\(\{ allowTouch: true \}\); \} catch/.test(fn), "6: …und ein Abbruch oder Fehler hält nichts an");
  ok(/note\.keyRotated \? \[t\('settings\.deviceRemovedNoteKeyRotated'\)\]/.test(src), "6: der Satz steht nur bei einer Notiz mit gelaufenem Wechsel");
  const de = JSON.parse(readFileSync(new URL("../src/i18n/locales/de.json", import.meta.url), "utf8"));
  ok(de.settings.deviceRemovedNoteKeyRotated === "Dieses Gerät kann sich nicht mehr als dein Konto ausweisen.", "6: der Satz ist wörtlich der entschiedene");
  on("M");
  const { noteDeviceRemoved, getRemovedDeviceNotes } = await import("../src/app/lib/removed-devices.ts");
  noteDeviceRemoved("geraet-mit", "A", true, true);
  noteDeviceRemoved("geraet-ohne", "B", true);
  const notes = getRemovedDeviceNotes();
  ok(notes.find((n) => n.id === "geraet-mit")?.keyRotated === true && !notes.find((n) => n.id === "geraet-ohne")?.keyRotated, "6: die Notiz trägt das Merkmal nur, wo es gesetzt wurde (Verwalter-Weg: ohne)");
  const modal = readFileSync(new URL("../src/app/components/ContactDetailModal.tsx", import.meta.url), "utf8");
  const region = modal.slice(modal.indexOf('<LiveRegion tone="polite" className="w-full mb-6">'));
  ok(region.length > 0 && region.indexOf("keyAmbiguous &&") < region.indexOf("</LiveRegion>") && region.indexOf("contactDetail.keyAmbiguousTitle") < region.indexOf("</LiveRegion>"), "6: der Kontakt-Hinweis füllt einen Ansage-Bereich, der vorher schon steht");
  ok(de.contactDetail.keyAmbiguousTitle.startsWith("Von {{name}} erreichst du gerade nur das eine Gerät") && de.contactDetail.keyAmbiguousDesc.startsWith("Koppelt euch neu"), "6: der Kontakt-Hinweis ist wörtlich der entschiedene");
}

if (failed) { console.error(`\n${failed} Prüfung(en) rot`); process.exit(1); }
console.log("\nalle Prüfungen grün");
process.exit(0);
