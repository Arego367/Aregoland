// Konvergenz-Beleg für alt-gebundene Beglaubigungen (1622, Card
// `4 People Module.md` 4.106).
//
// DIE LAGE. Laufen zwei Konto-Schlüssel zusammen (`mergeAccountKey`, ältester
// gewinnt), lautet die abgelegte Beglaubigung des unterlegenen Geräts auf den
// alten Schlüssel. Ein Fingerabdruck-Konto kann ohne Geste nicht neu
// beglaubigen — seit 1606f (Glied 3) baute es darum gar keinen Gruppen-Beleg
// mehr (Lage D aus 1606j). Wer den Menschen nur aus einer Gruppe kennt, sah das
// Zweitgerät nicht.
//
// DER WEG. Die `merge`-Aussage, die das Zusammenlaufen schreibt (1843), trägt
// die Unterschrift des SIEGREICHEN Schlüssels über den unterlegenen. Damit
// steht die Kette wieder:
//   Gerät --alte Beglaubigung--> alter Schlüssel --merge--> siegreicher Schlüssel
//
// Festgehalten:
//   1. MESSUNG 1 — mehrere Zusammenläufe: über den Topf läuft ein Gerät höchstens
//      EINMAL zusammen, die Kette wächst dabei nicht; eine längere Kette (von
//      Hand gebaut) trägt bis zur Mitreise-Grenze und fällt darüber in den
//      sicheren Zustand.
//   2. Die fünf Lagen aus 1606j (A–E): alle bauen einen Beleg, der beim
//      Empfänger ankommt — D wieder, A/B/C/E weiter.
//   3. MESSUNG 2 — ein Empfänger mit ALTEM Stand: am Draht ist nichts neu, er
//      prüft Glied 3 streng, verwirft den Beleg und bleibt, wo er ohne Beleg
//      stand. Kein Bruch.
//   4. Riegel: der Angriff aus 1606i (Mitglied als Angreiferin, fremdes Gerät
//      als Handelnder) fällt weiter durch — kalibriert; ein erfundener
//      Konvergenz-Beleg geht nicht auf; ein Wechsel beim Entfernen (`rotate`)
//      trägt keine alte Beglaubigung; eine Gabelung trägt keine.
//
// Läuft als:  npx tsx tests/converged-actor-cert.smoke.mjs

const worlds = { tablet: new Map(), child: new Map(), mallory: new Map(), scratch: new Map() };
let cur = worlds.scratch;
const useWorld = (name) => { cur = worlds[name]; };

globalThis.localStorage = {
  getItem: (k) => (cur.has(k) ? cur.get(k) : null),
  setItem: (k, v) => cur.set(k, String(v)),
  removeItem: (k) => cur.delete(k),
  clear: () => cur.clear(),
  key: (i) => Array.from(cur.keys())[i] ?? null,
  get length() { return cur.size; },
};
globalThis.window = globalThis;
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {}, visibilityState: "visible" };
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* schon gesetzt */ }
if (typeof globalThis.addEventListener !== "function") globalThis.addEventListener = () => {};
if (typeof globalThis.removeEventListener !== "function") globalThis.removeEventListener = () => {};
if (typeof globalThis.dispatchEvent !== "function") globalThis.dispatchEvent = () => true;
if (typeof globalThis.CustomEvent !== "function") globalThis.CustomEvent = class { constructor(t, o) { this.type = t; this.detail = o?.detail; } };
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

const { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk, signData } =
  await import("../src/app/auth/crypto.ts");
const lineage = await import("../src/app/lib/account-key-lineage.ts");
const cert = await import("../src/app/lib/account-key-cert.ts");
const accountKey = await import("../src/app/lib/account-key.ts");
const syncEngine = await import("../src/app/lib/sync-engine.ts");
const { saveGroupMembers } = await import("../src/app/lib/menschen-group-members.ts");
const {
  buildGroupActorProof, absorbGroupActorProof, verifyGroupActorProof,
  resetGroupActorProofCacheForTests, GROUP_ACTOR_FIELD, isProvenKinship, clearProvenKinship,
} = await import("../src/app/lib/group-actor-proof.ts");

let failed = 0;
const ok = (cond, msg) => { if (!cond) { console.error("FAIL:", msg); failed++; } else console.log("  ok:", msg); };

const CERT_DOMAIN = "aregoland-account-key-cert:v1:";
const canonicalPub = (jwk) => JSON.stringify({ kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y });
const newPair = async () => exportKeyPairAsJWK(await generateIdentityKeyPair());
const daysAgo = (d) => new Date(Date.now() - d * 86_400_000).toISOString();
const same = (a, b) => !!a && !!b && canonicalPub(a) === canonicalPub(b);

async function makeDevice(name) {
  const { publicKeyJwk, privateKeyJwk } = await newPair();
  return { name, deviceId: await deriveDeviceIdFromJwk(publicKeyJwk), publicKeyJwk, privateKeyJwk };
}
/** Die Beglaubigung, die ein Gerät mit SEINEM Schlüssel über einen Konto-Schlüssel gibt. */
const certOver = (device, accountPub) =>
  signData({ privateKeyJwk: device.privateKeyJwk }, CERT_DOMAIN + canonicalPub(accountPub));

/**
 * Ein Gerät so einrichten, wie es daliegt. `touch` = Fingerabdruck-Konto: die
 * Beglaubigung kommt dann nicht ohne Geste nach.
 */
function install(world, device, accountRec, { touch, certPub, certSig }) {
  world.set("aregoland_identity", JSON.stringify({
    deviceId: device.deviceId, publicKeyJwk: device.publicKeyJwk, privateKeyJwk: device.privateKeyJwk,
    keyType: touch ? "android-keystore" : "jwk", displayName: device.name, createdAt: "2026-01-01T00:00:00.000Z",
  }));
  world.set("aregoland_account_key", JSON.stringify(accountRec));
  world.delete("aregoland_account_key_cert");
  if (certSig) world.set("aregoland_account_key_cert", JSON.stringify({ pub: canonicalPub(certPub), sig: certSig }));
}
const rec = (pair, createdAt, lin) => ({ publicKeyJwk: pair.publicKeyJwk, privateKeyJwk: pair.privateKeyJwk, createdAt, ...(lin ? { lineage: lin } : {}) });
const localRec = () => JSON.parse(localStorage.getItem("aregoland_account_key") ?? "null");
async function offer(record) {
  await syncEngine.applySyncState({ type: "sync_state", full: true, maxSeq: 0, pots: { account_key: [record] }, ts: new Date().toISOString() }, "geschwister");
  await new Promise((r) => setTimeout(r, 0));
}
/** Ein Neustart: Sitzungs-Stand der Nachfolge weg, die Platte der aktuellen Welt bleibt. */
const restart = () => lineage.resetAccountKeyLineageForTests();

// ── Aufbau: der Verwalter mit Handy (Mitglieds-Eintrag) und Tablet ───────────
const handy = await makeDevice("Verwalter");
const tablet = await makeDevice("Verwalter");
const child = await makeDevice("Kind");
const mallory = await makeDevice("Mallory");
const malloryHandy = await makeDevice("Mallory");
const K1 = await newPair(); // der ältere, siegreiche Konto-Schlüssel
const KM = await newPair(); // Mallorys Konto

const GROUP = "group-1622test";
const members = [
  { deviceId: handy.deviceId, displayName: "Verwalter", role: "owner" },
  { deviceId: child.deviceId, displayName: "Kind", role: "member" },
  { deviceId: malloryHandy.deviceId, displayName: "Mallory", role: "member" },
];
const handyCertK1 = await certOver(handy, K1.publicKeyJwk);
const rosterWith = (entries) => JSON.stringify(Object.fromEntries(entries.map((e) => [e.deviceId, {
  deviceId: e.deviceId, publicKeyJwk: e.publicKeyJwk, isMain: e === handy || e === malloryHandy,
  updatedAt: "2026-01-01T00:00:00.000Z", accountKeyCert: e.cert,
}])));

accountKey.initAccountKeySync();

/**
 * Das Tablet läuft über den ECHTEN Topf in K1 zusammen. Vorher führte es seinen
 * eigenen jungen Schlüssel K2 und hat ihn beglaubigt — die Beglaubigung liegt
 * danach alt-gebunden da. Liefert K2 und die Beglaubigung.
 */
async function convergeTablet({ touch }) {
  useWorld("tablet");
  worlds.tablet.clear();
  restart();
  const K2 = await newPair();
  const tabletCertK2 = await certOver(tablet, K2.publicKeyJwk);
  install(worlds.tablet, tablet, rec(K2, daysAgo(0.1)), { touch, certPub: K2.publicKeyJwk, certSig: tabletCertK2 });
  worlds.tablet.set("aregoland_account_devices", rosterWith([{ ...handy, cert: handyCertK1 }]));
  saveGroupMembers(GROUP, members);
  await offer(rec(K1, daysAgo(900)));
  return { K2, tabletCertK2 };
}

function childWorld({ knowsGroup }) {
  useWorld("child");
  worlds.child.clear();
  restart();
  clearProvenKinship();
  install(worlds.child, child, rec(KM, daysAgo(5)), { touch: true });
  if (knowsGroup) saveGroupMembers(GROUP, members);
}
const packet = (proof) => JSON.stringify({ _t: "group_event", groupId: GROUP, [GROUP_ACTOR_FIELD]: proof });

// ── 1. Messung 1: mehrere Zusammenläufe ──────────────────────────────────────
console.log("\n── 1. Mehrere Zusammenläufe ───────────────────────────────────");
{
  const { K2 } = await convergeTablet({ touch: true });
  ok(same(localRec()?.publicKeyJwk, K1.publicKeyJwk), "1: das Tablet läuft über den Topf in K1 zusammen");
  const l1 = localRec()?.lineage ?? [];
  ok(l1.length === 1 && l1[0].kind === "merge" && same(l1[0].prev, K2.publicKeyJwk), "1: …und führt danach genau eine merge-Aussage K2 → K1");
  ok(cert.getAccountKeyCertSig() === null, "1: die abgelegte Beglaubigung lautet auf K2 und zählt als fehlend (die Lage D)");
  // Ein zweiter, noch älterer Schlüssel kommt über den Topf.
  const K0 = await newPair();
  await offer(rec(K0, daysAgo(2000)));
  ok(same(localRec()?.publicKeyJwk, K1.publicKeyJwk), "1: ein zweites Zusammenlaufen über den Topf findet nicht statt (das Gerät führt schon eine Kette)");
  ok((localRec()?.lineage ?? []).length === 1, "1: die Kette ist dabei nicht gewachsen");
  // Derselbe Schlüssel noch einmal, mit seiner Kette: die Vereinigung verdoppelt nichts.
  await offer(rec(K1, daysAgo(900), l1));
  ok((localRec()?.lineage ?? []).length === 1, "1: dieselbe Aussage ein zweites Mal verdoppelt die Kette nicht");
}
{
  // Eine längere Kette, von Hand gebaut: Kn → … → K1, jede Stufe ein merge.
  useWorld("scratch");
  worlds.scratch.clear();
  restart();
  const d = await makeDevice("Kette");
  const keys = [K1];
  for (let i = 0; i < 18; i++) keys.push(await newPair());
  // keys[i+1] → keys[i]: der jüngere läuft in den älteren.
  const chain = [];
  for (let i = keys.length - 1; i > 0; i--) chain.push(await lineage.createAccountKeySuccession("merge", keys[i], keys[i - 1]));
  const verifyOver = async (depth, carried) => cert.verifyActorAccountKeyCertificate({
    deviceId: d.deviceId, identityPublicKeyJwk: d.publicKeyJwk, accountKeyJwk: K1.publicKeyJwk,
    accountKeyCert: await certOver(d, keys[depth].publicKeyJwk), lineage: carried,
  });
  const carried = chain.slice(-lineage.MAX_CARRIED_SUCCESSIONS);
  ok(await verifyOver(1, carried), "1: Kette der Länge 1 trägt");
  ok(await verifyOver(3, carried), "1: Kette der Länge 3 trägt");
  ok(await verifyOver(lineage.MAX_CARRIED_SUCCESSIONS, carried), `1: Kette an der Mitreise-Grenze (${lineage.MAX_CARRIED_SUCCESSIONS}) trägt`);
  ok(!(await verifyOver(lineage.MAX_CARRIED_SUCCESSIONS + 1, chain)), "1: darüber fällt sie in den sicheren Zustand — kein Beleg, auch wenn mehr mitgeschickt wird");
}

// ── 2. Die fünf Lagen aus 1606j ──────────────────────────────────────────────
console.log("\n── 2. Die Lagen A–E ───────────────────────────────────────────");
async function lage(label, { touch, oldBound, knowsGroup }) {
  let setup;
  if (oldBound) {
    setup = await convergeTablet({ touch });
  } else {
    useWorld("tablet");
    worlds.tablet.clear();
    restart();
    install(worlds.tablet, tablet, rec(K1, daysAgo(900)), { touch, certPub: K1.publicKeyJwk, certSig: await certOver(tablet, K1.publicKeyJwk) });
    worlds.tablet.set("aregoland_account_devices", rosterWith([{ ...handy, cert: handyCertK1 }]));
    saveGroupMembers(GROUP, members);
  }
  resetGroupActorProofCacheForTests();
  const proof = await buildGroupActorProof(GROUP);
  ok(!!proof, `${label}: das Tablet baut den Beleg`);
  childWorld({ knowsGroup });
  await absorbGroupActorProof(packet(proof));
  ok(isProvenKinship(handy.deviceId, tablet.deviceId), `${label}: …und er kommt beim Kind an`);
  return { proof, ...setup };
}
await lage("A (Software, frisch)", { touch: false, oldBound: false, knowsGroup: true });
await lage("B (Kind kennt die Gruppe nicht)", { touch: false, oldBound: false, knowsGroup: false });
await lage("C (Fingerabdruck, frisch)", { touch: true, oldBound: false, knowsGroup: true });
const D = await lage("D (Fingerabdruck, alt-gebunden)", { touch: true, oldBound: true, knowsGroup: true });
await lage("E (Software, alt-gebunden)", { touch: false, oldBound: true, knowsGroup: true });
ok(D.proof?.actorAccountKeyCert === D.tabletCertK2, "D: es reist die ALTE Beglaubigung — keine neue ist entstanden (kein Touch)");

// ── 3. Messung 2: ein Empfänger mit altem Stand ──────────────────────────────
console.log("\n── 3. Empfänger mit altem Stand ───────────────────────────────");
{
  const known = ["v", "groupId", "memberId", "identityPublicKeyJwk", "accountKeyJwk", "accountKeyCert",
    "actorIdentityPublicKeyJwk", "actorAccountKeyCert", "sig", "lineage"];
  ok(Object.keys(D.proof).every((k) => known.includes(k)), "3: am Draht ist kein Feld neu — ein alter Stand sieht dieselbe Form wie immer");
  childWorld({ knowsGroup: true });
  // Glied 3 so, wie es ein alter Stand prüft: streng, auf den vorgelegten Schlüssel.
  const oldGlied3 = await cert.verifyAccountKeyCertificate({
    deviceId: tablet.deviceId, identityPublicKeyJwk: D.proof.actorIdentityPublicKeyJwk,
    accountKeyJwk: D.proof.accountKeyJwk, accountKeyCert: D.proof.actorAccountKeyCert,
  });
  ok(!oldGlied3, "3: ein alter Stand verwirft den Beleg an Glied 3 — derselbe Zustand wie ohne Beleg, kein Durchfallen des Pakets");
  ok(await verifyGroupActorProof(D.proof) === tablet.deviceId, "3: ein neuer Stand nimmt denselben Beleg an");
}

// ── 4. Riegel ────────────────────────────────────────────────────────────────
console.log("\n── 4. Riegel ──────────────────────────────────────────────────");
{
  // Mallorys Konto: Handy (Mitglieds-Eintrag) und ein zweites Gerät.
  const malloryHandyCert = await certOver(malloryHandy, KM.publicKeyJwk);
  const malloryCert = await certOver(mallory, KM.publicKeyJwk);
  const malloryProof = async (actor, actorCert, extra) => {
    const canon = "aregoland-group-actor:v1:" + JSON.stringify({
      v: 1, t: "group_actor", group_id: GROUP, member_id: malloryHandy.deviceId, actor: actor.deviceId,
    });
    return {
      v: 1, groupId: GROUP, memberId: malloryHandy.deviceId,
      identityPublicKeyJwk: malloryHandy.publicKeyJwk, accountKeyJwk: KM.publicKeyJwk, accountKeyCert: malloryHandyCert,
      actorIdentityPublicKeyJwk: actor.publicKeyJwk, actorAccountKeyCert: actorCert,
      sig: await signData({ privateKeyJwk: KM.privateKeyJwk }, canon),
      ...(extra ? { lineage: extra } : {}),
    };
  };
  const absorbedAt = async (proof, pair) => {
    childWorld({ knowsGroup: true });
    await absorbGroupActorProof(packet(proof));
    return isProvenKinship(pair[0], pair[1]);
  };

  // Kalibrierung: dieselbe Bauart mit Mallorys EIGENEM Gerät trägt — die Messung misst.
  ok(await absorbedAt(await malloryProof(mallory, malloryCert), [malloryHandy.deviceId, mallory.deviceId]),
    "4 Kalibrierung: Mallorys eigenes Zweitgerät wird eingetragen (der Weg ist offen, der Nicht-Treffer unten zählt)");

  // 1606i: Mallory als Mitglied, das Tablet des Verwalters als Handelnder — mit
  // seiner alten Beglaubigung und seiner echten merge-Aussage.
  const honest = D.proof.lineage;
  ok(!(await absorbedAt(await malloryProof(tablet, D.tabletCertK2, honest), [malloryHandy.deviceId, tablet.deviceId])),
    "4 1606i: Verwalter-Tablet als Handelnder für Mallory — mit echter alter Beglaubigung und echter Kette: nicht eingetragen");
  ok(!(await absorbedAt(await malloryProof(tablet, D.tabletCertK2), [malloryHandy.deviceId, tablet.deviceId])),
    "4 1606i: …ohne Kette ebenso nicht");

  // Ein erfundener Konvergenz-Beleg: Mallory erklärt K2 zum Vorgänger von KM.
  // Sie hält K2 nicht — also unterschreibt sie beide Hälften mit KM.
  const forged = await lineage.createAccountKeySuccession("merge", { publicKeyJwk: D.K2.publicKeyJwk, privateKeyJwk: KM.privateKeyJwk }, KM);
  ok(forged === null, "4 Erfinden: eine merge-Aussage ohne den privaten Vorgänger besteht schon die Gegenprobe nicht");
  const selfMade = await newPair();
  const s = await lineage.createAccountKeySuccession("merge", selfMade, KM);
  const fake = { ...s, prev: D.K2.publicKeyJwk };
  ok(!(await absorbedAt(await malloryProof(tablet, D.tabletCertK2, [fake]), [malloryHandy.deviceId, tablet.deviceId])),
    "4 Erfinden: eine umgeschriebene Aussage (fremder Vorgänger, eigene Unterschriften) trägt nicht");

  // Ein Beleg, der auf einen FREMDEN siegreichen Schlüssel zeigt: das Tablet
  // für K1 — aber unterschrieben mit KM, weil Mallory K1 nicht hält.
  const pointed = { ...D.proof, sig: (await malloryProof(tablet, D.tabletCertK2)).sig };
  ok(!(await absorbedAt(pointed, [handy.deviceId, tablet.deviceId])),
    "4 Erfinden: ein Beleg auf den fremden siegreichen Schlüssel ohne dessen Unterschrift trägt nicht");

  // Wechsel beim ENTFERNEN: das Wort des alten Schlüssels zählt nicht mehr.
  useWorld("scratch");
  worlds.scratch.clear();
  restart();
  const K3 = await newPair();
  const rotate = await lineage.createAccountKeySuccession("rotate", K1, K3);
  ok(!(await cert.verifyActorAccountKeyCertificate({
    deviceId: tablet.deviceId, identityPublicKeyJwk: tablet.publicKeyJwk, accountKeyJwk: K3.publicKeyJwk,
    accountKeyCert: await certOver(tablet, K1.publicKeyJwk), lineage: [rotate],
  })), "4 rotate: eine Beglaubigung über den beim Entfernen abgelösten Schlüssel trägt nicht");

  // Gabelung: ein entferntes Gerät hält K2 und erklärt einen eigenen KR zum
  // Nachfolger. Wer die echte Aussage K2 → K1 kennt, sieht zwei Enden.
  const KR = await newPair();
  const forkMerge = await lineage.createAccountKeySuccession("merge", D.K2, KR);
  await lineage.absorbAccountKeySuccessions(honest, tablet.deviceId);
  ok(!(await cert.verifyActorAccountKeyCertificate({
    deviceId: tablet.deviceId, identityPublicKeyJwk: tablet.publicKeyJwk, accountKeyJwk: KR.publicKeyJwk,
    accountKeyCert: D.tabletCertK2, lineage: [forkMerge],
  })), "4 Gabelung: K2 mit zwei Enden — die Beglaubigung über K2 trägt für keines");
  ok(!(await cert.verifyActorAccountKeyCertificate({
    deviceId: tablet.deviceId, identityPublicKeyJwk: tablet.publicKeyJwk, accountKeyJwk: K1.publicKeyJwk,
    accountKeyCert: D.tabletCertK2, lineage: [...honest, forkMerge],
  })), "4 Gabelung: …auch nicht für das echte Ende (P16)");

  // Ein fremdes Gerät kann die alte Beglaubigung nicht übernehmen: sie ist mit
  // dem Schlüssel des Tablets gemacht.
  restart();
  ok(!(await cert.verifyActorAccountKeyCertificate({
    deviceId: mallory.deviceId, identityPublicKeyJwk: mallory.publicKeyJwk, accountKeyJwk: K1.publicKeyJwk,
    accountKeyCert: D.tabletCertK2, lineage: honest,
  })), "4 Übernahme: die alte Beglaubigung des Tablets trägt für kein anderes Gerät");
}

console.log(failed ? `\n${failed} FAIL` : "\nalle grün");
process.exit(failed ? 1 : 0);
