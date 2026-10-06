// Kontakte folgen der Konto-Schlüssel-Nachfolge (1843h, Card `4 People Module.md` 4.118).
//
// Nachgebaut ist Weg 2 aus 1843b: EIN Konto mit Hauptgerät M und Zweitgerät R,
// beide mit dem Konto-Schlüssel K1. R wird entfernt und behält K1. Kontakt C
// hat sich mit R gekoppelt (sein Kontakt-Eintrag IST R) — der Fall, in dem R
// als Kanal-Partner eine Liste ausliefert. Jedes Gerät hat seinen EIGENEN
// Speicher; gefahren wird der echte Sende- und Empfangs-Weg
// (`buildMyDeviceRosterMessage` → `handleIncomingDeviceRoster`).
//
// Abgesichert:
//   1. Vorher (der Befund): R's Liste mit R und M ist bei C belegt.
//   2. M wechselt; C lernt die Kette aus M's Liste — auch ohne M als Kontakt.
//      Danach ist R's Liste nicht mehr belegt: neu datiert nicht, beliebig oft
//      nicht, mit einer frisch beglaubigten Kennung nicht.
//   3. Ein Beleg, der VOR dem Lernen angenommen wurde, verliert seinen Schluss
//      mitten in der Sitzung.
//   4. R's Gegen-Wechsel K1 → K3: gegen C's Bindung an K1 mehrdeutig, KEINE
//      Liste zählt — auch M's nicht (benannte Sperre, kein Zurückkommen).
//   5. Nur R's Gegen-Wechsel bekannt: R zählt (benanntes Fenster, P14).
//   6. Kontakt an M gekoppelt: M's Liste unter K2 ist belegt (Nachfolger).
//   7. Neu koppeln löst die Bindung an einen abgelösten Schlüssel.
//
// Läuft als:  npx tsx tests/account-key-contacts.smoke.mjs

const stores = new Map();
let current = new Map();
function useStore(name) {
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
const bus = new EventTarget();
globalThis.window = globalThis;
globalThis.addEventListener = (t, fn) => bus.addEventListener(t, fn);
globalThis.removeEventListener = (t, fn) => bus.removeEventListener(t, fn);
globalThis.dispatchEvent = (e) => bus.dispatchEvent(e);
globalThis.CustomEvent = class extends Event { constructor(type, init) { super(type); this.detail = init?.detail; } };
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {}, visibilityState: "visible" };
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: false }, configurable: true }); } catch { /* schon gesetzt */ }
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

const { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk, signData } = await import("../src/app/auth/crypto.ts");
const { ensureAccountKeyCert } = await import("../src/app/lib/account-key-cert.ts");
const { buildMyDeviceRosterMessage, handleIncomingDeviceRoster } = await import("../src/app/lib/device-roster-share.ts");
const { getAttestedContactDevices, clearProvenAttestations, verifyStoredAttestations } = await import("../src/app/lib/contact-device-rosters.ts");
const accountKey = await import("../src/app/lib/account-key.ts");
const lineage = await import("../src/app/lib/account-key-lineage.ts");
const contacts = await import("../src/app/auth/contacts.ts");

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}
const CERT_DOMAIN = "aregoland-account-key-cert:v1:";
const canonicalPub = (jwk) => JSON.stringify({ kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y });
const pair = async () => {
  const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(await generateIdentityKeyPair());
  return { deviceId: await deriveDeviceIdFromJwk(publicKeyJwk), publicKeyJwk, privateKeyJwk };
};
const settle = () => new Promise((r) => setTimeout(r, 30));
/** Waits for `cond` with a deadline; if it never holds, the check after it goes red (2585). */
const until = async (cond) => {
  const bis = Date.now() + 10_000;
  while (!cond() && Date.now() < bis) await new Promise((r) => setTimeout(r, 10));
};
let clock = Date.parse("2026-09-01T00:00:00.000Z");
const stamp = () => new Date((clock += 60_000)).toISOString();

const M = await pair();
const R = await pair();
const Rfresh = await pair(); // eine Kennung, die R sich nach dem Entfernen neu beglaubigt
const C = await pair();
const K1 = await exportKeyPairAsJWK(await generateIdentityKeyPair());

/** Auf ein Gerät wechseln — Speicher UND Sitzungs-Stand der Nachfolge und des Beweis-Topfs. */
function on(name) {
  useStore(name);
  lineage.resetAccountKeyLineageForTests();
  clearProvenAttestations();
}

async function certOver(dev, accountPub) {
  return signData({ privateKeyJwk: dev.privateKeyJwk }, CERT_DOMAIN + canonicalPub(accountPub));
}

/** Ein Konto-Gerät einrichten: Identität, Konto-Schlüssel, Liste mit Beglaubigungen. */
async function setupAccountDevice(name, self, key, members, updatedAt) {
  on(name);
  current.clear();
  current.set("aregoland_identity", JSON.stringify({ deviceId: self.deviceId, publicKeyJwk: self.publicKeyJwk, privateKeyJwk: self.privateKeyJwk, keyType: "jwk", createdAt: "2026-01-01T00:00:00.000Z" }));
  current.set("aregoland_account_key", JSON.stringify({ publicKeyJwk: key.publicKeyJwk, privateKeyJwk: key.privateKeyJwk, createdAt: "2026-01-01T00:00:00.000Z", ...(key.lineage ? { lineage: key.lineage } : {}) }));
  await rosterAt(name, members, key, updatedAt);
}
async function rosterAt(name, members, key, updatedAt) {
  on(name);
  const roster = {};
  for (const d of members) {
    roster[d.deviceId] = { deviceId: d.deviceId, publicKeyJwk: d.publicKeyJwk, isMain: d === M, updatedAt, accountKeyCert: await certOver(d, key.publicKeyJwk) };
  }
  current.set("aregoland_account_devices", JSON.stringify(roster));
  current.set("aregoland_account_devices_share_at", updatedAt);
  current.delete("aregoland_account_devices_share_sig");
  current.delete("aregoland_account_key_cert");
  await ensureAccountKeyCert({ allowTouch: false });
}
async function rosterFrom(name) { on(name); return buildMyDeviceRosterMessage(); }

/** Kontakt C einrichten, gekoppelt mit `paired` (Eintrag unter dessen Kennung). */
async function setupContact(name, paired) {
  on(name);
  current.clear();
  current.set("aregoland_identity", JSON.stringify({ deviceId: C.deviceId, publicKeyJwk: C.publicKeyJwk, privateKeyJwk: C.privateKeyJwk, keyType: "jwk", createdAt: "2026-01-01T00:00:00.000Z" }));
  current.set("aregoland_contacts", JSON.stringify(paired.map((p) => ({ deviceId: p.deviceId, displayName: "Anna", publicKeyJwk: p.publicKeyJwk, addedAt: "2026-02-01T00:00:00.000Z" }))));
}
async function deliver(toName, anchor, msg) {
  on(toName);
  await handleIncomingDeviceRoster(anchor.deviceId, msg);
  await settle();
  return getAttestedContactDevices(anchor.deviceId).map((d) => d.deviceId).sort();
}
const ids = (...d) => d.map((x) => x.deviceId).sort();

// ── 1. Der Befund ────────────────────────────────────────────────────────────
const t0 = stamp();
await setupAccountDevice("M", M, K1, [M, R], t0);
await setupAccountDevice("R", R, K1, [M, R], t0);
await setupContact("C", [R]);
const before = await deliver("C", R, await rosterFrom("R"));
ok(JSON.stringify(before) === JSON.stringify(ids(M, R)), "1: vor dem Wechsel belegt R's Liste R und M bei C (der Befund aus 1843b)");
on("C");
ok(!!JSON.parse(current.get("aregoland_contacts"))[0].accountKeyJwk, "1: C hat den Kontakt an K1 gebunden");
const cAfterStep1 = new Map(current);
// Die Listen „von vorher" JETZT bauen: der Versions-Stempel einer Liste kommt
// aus der echten Uhr, und eine später gebaute alte Liste wäre neuer als die
// neue — das gäbe es im Betrieb nicht.
const oldFromM = await rosterFrom("M");
const oldFromR = await rosterFrom("R");

// ── 2. M wechselt, C lernt die Kette aus M's Liste ───────────────────────────
on("M");
const K2rec = await accountKey.rotateAccountKeyForRemoval();
await rosterAt("M", [M], K2rec, stamp());
const mMsg = await rosterFrom("M");
ok(Array.isArray(mMsg?.accountKeyLineage) && mMsg.accountKeyLineage.length === 1, "2: M's Liste trägt die Kette K1 → K2");
on("C");
// 2943 (H LOW 10e): `findContactByDevice` only counts devices proven in THIS
// session — as at app start (App.tsx), C re-checks its stored lists first.
await verifyStoredAttestations();
// M ist bei C KEIN Kontakt — der Empfangs-Weg nimmt die Kette trotzdem auf (p2p-manager).
const { P2PManager } = await import("../src/app/lib/p2p-manager.ts").catch(() => ({}));
if (P2PManager?.prototype?.onDeviceRoster) {
  const fake = Object.create(P2PManager.prototype);
  // Die Gegenstelle der Leitung — im Betrieb aus der Raum-Kennung der lebenden Verbindung.
  fake.peerForRoom = () => M.deviceId;
  let handed = false;
  P2PManager.prototype.onDeviceRoster.call(fake, () => { handed = true; });
  let absorbed = false;
  const onLearned = () => { absorbed = true; };
  addEventListener(lineage.ACCOUNT_KEY_LINEAGE_CHANGED_EVENT, onLearned);
  fake.deviceRosterCb("raum", mMsg);
  // Waits on the lineage-changed event that ends the background absorb, not a
  // fixed 60 ms: under gate load the clock lost (2585).
  await until(() => absorbed);
  removeEventListener(lineage.ACCOUNT_KEY_LINEAGE_CHANGED_EVENT, onLearned);
  ok(handed, "2: der Empfangs-Weg reicht die Liste weiter");
  // 1843s: Ein Fremder (weder Listen-Partner noch in einer Kontakt-Liste) legt
  // über den Empfangs-Weg nichts ab — sonst wäre jede Leitung eine neue Herkunft.
  const stranger = await pair();
  const sK = await exportKeyPairAsJWK(await generateIdentityKeyPair());
  const sChain = [await lineage.createAccountKeySuccession("rotate", sK, await exportKeyPairAsJWK(await generateIdentityKeyPair()))];
  const fremd = Object.create(P2PManager.prototype);
  fremd.peerForRoom = () => stranger.deviceId;
  P2PManager.prototype.onDeviceRoster.call(fremd, () => {});
  fremd.deviceRosterCb("raum-fremd", { ...mMsg, accountKeyLineage: sChain });
  // Fixed wait on purpose: absence check — nothing may be stored for the stranger in this window.
  await settle(); await settle();
  on("C");
  const disk = JSON.parse(current.get("aregoland_account_key_lineage") ?? "{}");
  ok(!(disk.origins ?? {})[stranger.deviceId], "2: ein Fremder legt über den Empfangs-Weg nichts ab");
  ok(!!(disk.origins ?? {})[M.deviceId], "2: …M, das in R's Liste steht, schon");
} else {
  await lineage.absorbAccountKeySuccessions(mMsg.accountKeyLineage, "kontakt-leitung");
  ok(true, "2: (Empfangs-Klasse nicht einzeln ladbar — Kette direkt aufgenommen)");
}
ok(await lineage.isAccountKeyRetired(K1.publicKeyJwk), "2: bei C ist K1 abgelöst, ohne dass M Kontakt ist");
{
  const redated = await rosterAt("R", [M, R], K1, stamp()).then(() => rosterFrom("R"));
  ok((await deliver("C", R, redated)).length === 0, "2: R's neu datierte Liste ist bei C nicht mehr belegt");
  for (let i = 0; i < 3; i++) {
    const again = await rosterAt("R", [M, R], K1, stamp()).then(() => rosterFrom("R"));
    await deliver("C", R, again);
  }
  ok((await deliver("C", R, await rosterFrom("R"))).length === 0, "2: …auch nach mehrmaligem Neu-Datieren nicht");
  const withFresh = await rosterAt("R", [R, Rfresh], K1, stamp()).then(() => rosterFrom("R"));
  ok((await deliver("C", R, withFresh)).length === 0, "2: …und nicht mit einer frisch beglaubigten Kennung");
}

// ── 3. Mitten in der Sitzung: ein vorher angenommener Beleg verliert seinen Schluss ─
{
  useStore("C");
  for (const [k, v] of cAfterStep1) current.set(k, v);
  current.delete("aregoland_account_key_lineage");
  lineage.resetAccountKeyLineageForTests();
  clearProvenAttestations();
  const again = await deliver("C", R, (await rosterAt("R", [M, R], K1, stamp()), await rosterFrom("R")));
  // Ohne die Kette ist K1 bei diesem C noch nicht abgelöst — die Liste gilt.
  useStore("C");
  ok(again.length === 2, "3: ohne bekannte Ablösung gilt R's Liste (Ausgangslage)");
  await lineage.absorbAccountKeySuccessions(mMsg.accountKeyLineage, "kontakt-leitung");
  // Waits on the background re-verify withdrawing the proof (the only observable),
  // not a fixed 60 ms: under gate load the clock lost (2585).
  await until(() => getAttestedContactDevices(R.deviceId).length === 0);
  ok(getAttestedContactDevices(R.deviceId).length === 0, "3: sobald die Ablösung bekannt wird, verliert sie ihren Schluss — ohne Neustart");
}

// ── 4. R's Gegen-Wechsel ─────────────────────────────────────────────────────
const K3 = await exportKeyPairAsJWK(await generateIdentityKeyPair());
const s13 = await lineage.createAccountKeySuccession("rotate", K1, K3);
{
  await setupAccountDevice("R", R, { ...K3, lineage: [s13] }, [R, Rfresh], stamp());
  const rFork = await rosterFrom("R");
  ok(rFork?.accountKeyLineage?.length === 1, "4: R's Liste trägt seinen Gegen-Wechsel K1 → K3");
  ok((await deliver("C", R, rFork)).length === 0, "4: gegen C's Bindung an K1 mehrdeutig — R's Liste zählt nicht");
}

// ── 5. Nur R's Gegen-Wechsel bekannt: das benannte Fenster ───────────────────
{
  await setupContact("C2", [R]);
  on("C2");
  // C2 hat R schon an K1 gebunden, M's Kette aber nie gesehen.
  await deliver("C2", R, oldFromR);
  const rFork = await rosterFrom("R");
  const window = await deliver("C2", R, rFork);
  ok(window.length === 2, "5: kennt C2 nur den Gegen-Wechsel, zählt R's Liste — das benannte Fenster (P14)");
  await lineage.absorbAccountKeySuccessions(mMsg.accountKeyLineage, "kontakt-leitung");
  // The background re-verify must end before on() resets the session; waits on
  // it withdrawing R's proof, not a fixed 60 ms (2585).
  await until(() => getAttestedContactDevices(R.deviceId).length === 0);
  on("C2");
  await lineage.absorbAccountKeySuccessions(mMsg.accountKeyLineage, "kontakt-leitung");
  const closed = await deliver("C2", R, rFork);
  ok(closed.length === 0, "5: …bis die erste echte Aussage ankommt");
}

// ── 6. Kontakt an M gekoppelt ────────────────────────────────────────────────
{
  await setupContact("D", [M]);
  ok((await deliver("D", M, oldFromM)).length === 2, "6: D an M gekoppelt, vorher: M und R belegt");
  ok((await deliver("D", M, mMsg)).join() === ids(M).join(), "6: M's Liste unter K2 ist als Nachfolger belegt, R ist nicht mehr darin");
  on("D");
  await lineage.absorbAccountKeySuccessions([s13], "kontakt-leitung");
  const mAgain = (await rosterAt("M", [M], K2rec, stamp()), await rosterFrom("M"));
  ok((await deliver("D", M, mAgain)).length === 0, "6: kennt D auch den Gegen-Wechsel, zählt auch M's Liste nicht (Sperre, kein Zurückkommen)");
}

// ── 7. Neu koppeln löst die Bindung an einen abgelösten Schlüssel ────────────
{
  on("D");
  const boundBefore = JSON.parse(current.get("aregoland_contacts"))[0].accountKeyJwk;
  ok(canonicalPub(boundBefore) === canonicalPub(K1.publicKeyJwk), "7: D ist an K1 gebunden");
  on("M");
  const certM2 = await certOver(M, K2rec.publicKeyJwk);
  on("D");
  await lineage.absorbAccountKeySuccessions(mMsg.accountKeyLineage, "kontakt-leitung");
  contacts.saveContact({ deviceId: M.deviceId, displayName: "Anna", publicKeyJwk: M.publicKeyJwk, addedAt: "2026-09-10T00:00:00.000Z", accountKeyJwk: K2rec.publicKeyJwk, accountKeyCert: certM2 });
  const boundAfter = JSON.parse(current.get("aregoland_contacts"))[0].accountKeyJwk;
  ok(canonicalPub(boundAfter) === canonicalPub(K2rec.publicKeyJwk), "7: neu gekoppelt → D bindet K2");
  const mThird = (await rosterAt("M", [M], K2rec, stamp()), await rosterFrom("M"));
  ok((await deliver("D", M, mThird)).join() === ids(M).join(), "7: …und M's Liste ist wieder belegt, trotz Gegen-Wechsel");
  // Gegenprobe: ein NICHT abgelöster gebundener Anker bleibt stehen.
  const Kx = await exportKeyPairAsJWK(await generateIdentityKeyPair());
  contacts.saveContact({ deviceId: M.deviceId, displayName: "Anna", publicKeyJwk: M.publicKeyJwk, addedAt: "2026-09-11T00:00:00.000Z", accountKeyJwk: Kx.publicKeyJwk, accountKeyCert: await certOver(M, Kx.publicKeyJwk) });
  const boundKept = JSON.parse(current.get("aregoland_contacts"))[0].accountKeyJwk;
  ok(canonicalPub(boundKept) === canonicalPub(K2rec.publicKeyJwk), "7: Gegenprobe — ein nicht abgelöster Anker wird nicht überschrieben (TOFU bleibt)");
}

// ── 8. Die Flut (1843s): R schiebt die Ablösung nicht mehr hinaus ─────────────
// Gemessen war: 260 eigene Aussagen R's in 16 Listen, danach war R's alte Liste
// wieder belegt. R liefert hier über SEINE Leitung (C ist mit R gekoppelt) —
// abgelegt wird darunter, und M's Ablösung liegt unter M.
{
  await setupContact("F", [R]);
  on("F");
  await deliver("F", R, oldFromR); // bindet K1
  on("F");
  await lineage.absorbAccountKeySuccessions(mMsg.accountKeyLineage, M.deviceId); // wie der Empfangs-Weg unter M's Leitung
  let prev = K1; const chain = [];
  for (let i = 0; i < 260; i++) { const nx = await exportKeyPairAsJWK(await generateIdentityKeyPair()); chain.push(await lineage.createAccountKeySuccession("rotate", prev, nx)); prev = nx; }
  const forged = (await rosterAt("R", [M, R], K1, stamp()), await rosterFrom("R"));
  let proven = 0;
  for (let i = 0; i < chain.length; i += 16) {
    const withFlood = { ...forged, accountKeyLineage: chain.slice(i, i + 16) };
    if ((await deliver("F", R, withFlood)).length) proven++;
  }
  ok(proven === 0, `8: 16 Listen mit je 16 Flut-Aussagen über R's Leitung — keine einzige belegt (${proven})`);
  on("F");
  ok(await lineage.isAccountKeyRetired(K1.publicKeyJwk), "8: K1 ist bei F danach weiter abgelöst");
  ok((await deliver("F", R, forged)).length === 0, "8: …auch über einen Neustart: R's alte Liste zählt nicht");
}

if (failed) { console.error(`\n${failed} Prüfung(en) rot`); process.exit(1); }
console.log("\nalle Prüfungen grün");
process.exit(0);
