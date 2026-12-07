// Moderation am Ersatzgerät (1673, Card 11.27 und 11.41 im Kreis-Modul).
//
// DIE LAGE. Gebundene Gruppe, die Gründerin sitzt am Ersatzgerät, das alte
// Gerät ist ABGEMELDET. Der Gründer-Eintrag in jedem Spiegel benennt weiter das
// alte Gerät — und ein Moderations-Paket wird beim Empfänger gegen genau diesen
// Eintrag geprüft. Gemessen (vor dem Bau, gegen 72b2e74c): das Ersatzgerät baut
// keinen Mitglieds-Beleg (ihm fehlt die Beglaubigung des alten Geräts), und Caro
// verwirft das Paket. Mit dem alten Gerät noch im Konto nimmt sie es an.
//
// DIE ANTWORT. Eine gebundene Kennung trägt den Fingerabdruck des Gründer-KONTO-
// Schlüssels. Das Ersatzgerät legt einen Gründer-Beleg bei („dieses Gerät steht
// für den Konto-Schlüssel mit genau diesem Fingerabdruck"), den jeder Empfänger
// ohne Vorwissen nachrechnet.
//
// Die Halte:
//   (1) BEFUND     — ohne Gründer-Beleg verwirft Caro (der gemessene Stand).
//   (2) TRÄGT      — mit Beleg nimmt Caro an, der Moment ist bei ihr weg —
//                    und der Beweis-Index bleibt dabei unberührt.
//   (3) ANZEIGE    — am Ersatzgerät steht der Knopf erst, wenn der Beleg
//                    entstanden ist, und dann liest die Anzeige dieselbe Menge
//                    wie die Annahme. Jedes Nein trägt einen NAMEN (1673f):
//                    `needs-cert`, `old-device-id`, `group-unknown`, `unprovable`.
//   (4) FREMDES KONTO — Mallory (Mitglied) kann für Annas Gruppe keinen Beleg
//                    bauen und ist dort nicht Gründerin.
//   (5) GEFÄLSCHT  — ein Beleg, den Mallory mit IHREM Konto-Schlüssel über
//                    Annas Kennung unterschreibt, wird verworfen (Anker).
//   (6) WEITERGEREICHT — Annas echter Beleg an Mallorys Paket gibt Mallory
//                    nichts: gelesen wird die Leitung, nicht der Beleg.
//   (7) GRUPPEN-GRENZE — Gründerin von G ist nicht Gründerin von M.
//   (8) AUTOR-LISTE — die zweite Quelle bleibt nötig: ohne Liste, oder mit
//                    einer Liste ohne den Gründer-Eintrag, darf niemand.
//   (9) KETTE      — ohne die Beglaubigung des Handelnden (Glied 3) oder mit
//                    verbogener Unterschrift: verworfen.
//  (10) ALTE KENNUNG — eine Gruppe ohne Anker bekommt keinen Gründer-Weg.
//  (11) SEND PATH  — the group travels with the revoke (the moment is already
//                    gone when sending), and the moderation packet asks for the
//                    founder proof: the real `sendMomentRevoke` is DRIVEN (2373)
//                    and what it puts on the line is delivered to Caro.
//
// MUTANTEN — einzeln gesetzt und gemessen (15.09.2026 gegen 72b2e74c + diesen
// Bau). Der Lauf bricht beim ersten Fehler nicht ab; je Mutant die roten Halte:
//   M1  Anker-Vergleich in `verifyFounderActorProof` entfernt  → rot an (5)
//   M2  Glied 3 (Beglaubigung des Handelnden) entfernt        → rot an (9)
//   M3  Autor-Liste im Gründer-Zweig nicht gegen `owner` geprüft → rot an (8)
//   M4  Gründer-Menge ohne Gruppe geschlüsselt                → rot an (7)
//   M5  `groupPacketJson` ignoriert `asFounder`               → rot an (2) (6)
//   M6  `absorbFounderActorProof` schreibt ohne Prüfung       → rot an (5)
//   M7  Kennung nicht mehr am Moderations-Ereignis            → rot an (11)
//   M8  `sendMomentRevoke` bittet nicht um den Gründer-Beleg  → rot an (11)
//   M9  Gründer-Beleg zusätzlich in den Beweis-Index geschrieben → rot an (2) (3)
//   M10 Prüfung der alten Geräte-Kennung entfernt              → rot an (3), 2 Zeilen
//   M11 Prüfung des leeren Spiegels entfernt                   → rot an (3)
//   M12 jedes übrige Nein als `needs-cert`                     → rot an (3)
//   (M10–M12 gemessen 16.09.2026 gegen 11ef442a + 1673f.)
//   M13 `sendMomentRevoke` sends a moderation (`removedBy`) packet through
//       its own early branch without `asFounder`         → red at (11)
//   (M13 and M5/M8 against the driven (11) measured 25.09.2026, 2373.)
// Heiler Baum: alle grün.
//
// M6 dies at ONE line only, and that is the right one: the forged proof is
// then recorded unchecked, and Caro removes the moment. Since 2373 (11) drives
// the send method, so M5 turns (11) red as well, and so does a moderation
// branch sent ahead of the founder request (M13, 2373).
//
// Läuft als:  npx tsx tests/moment-moderation-founder.smoke.mjs

import { readFileSync } from "node:fs";
import { cut, drive, importsFor } from "./harness/source-reader.mjs";

const worlds = { a2: new Map(), caro: new Map(), mallory: new Map() };
let cur = worlds.a2;
const useWorld = (n) => { cur = worlds[n]; };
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
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {} };
if (typeof globalThis.addEventListener !== "function") globalThis.addEventListener = () => {};
if (typeof globalThis.removeEventListener !== "function") globalThis.removeEventListener = () => {};
if (typeof globalThis.dispatchEvent !== "function") globalThis.dispatchEvent = () => true;
if (typeof globalThis.CustomEvent !== "function") globalThis.CustomEvent = class { constructor(t, o) { this.type = t; this.detail = o?.detail; } };
if (!globalThis.crypto) globalThis.crypto = (await import("node:crypto")).webcrypto;
const { makeIndexedDB } = await import("./harness/fake-indexeddb.mjs");
globalThis.indexedDB = makeIndexedDB().indexedDB;

// Card 11: the moments' feed store runs in the core's cards module (4000b).
await (await import("../src/app/lib/core/app-core.ts")).whenCards();
const { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk } = await import("../src/app/auth/crypto.ts");
const { ensureAccountKeyCert } = await import("../src/app/lib/account-key-cert.ts");
const { signWithAccountKey } = await import("../src/app/lib/account-key.ts");
const { saveGroupMembers } = await import("../src/app/lib/menschen-group-members.ts");
const {
  groupPacketJson, absorbGroupActorProof, resetGroupActorProofCacheForTests, clearProvenKinship,
  buildFounderActorProof, verifyFounderActorProof, primeOwnFounderActor, clearProvenFounderActors,
  FOUNDER_ACTOR_FIELD, provenKinshipPairs,
} = await import("../src/app/lib/group-actor-proof.ts");
const { generateBoundGroupId } = await import("../src/app/lib/group-founder-binding.ts");
const { applyRemoteMomentRevoke, loadMoments, mayModerateMoment } = await import("../src/app/lib/moments.ts");

let failed = 0;
const ok = (cond, msg) => { if (!cond) { console.error("FAIL:", msg); failed++; } else console.log("  ok:", msg); };
const buehne = (cond, msg) => { if (!cond) { console.error("BÜHNE STEHT NICHT:", msg); process.exit(1); } };

// ── Bühne ───────────────────────────────────────────────────────────────────
async function device(name) {
  const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(await generateIdentityKeyPair());
  return { name, deviceId: await deriveDeviceIdFromJwk(publicKeyJwk), publicKeyJwk, privateKeyJwk };
}
const accountKey = async () => exportKeyPairAsJWK(await generateIdentityKeyPair());
function install(world, d, acc) {
  world.set("aregoland_identity", JSON.stringify({
    deviceId: d.deviceId, publicKeyJwk: d.publicKeyJwk, privateKeyJwk: d.privateKeyJwk,
    keyType: "jwk", displayName: d.name, createdAt: "2026-01-01T00:00:00.000Z",
  }));
  world.delete("aregoland_account_key_cert");
  world.set("aregoland_account_key", JSON.stringify({ ...acc, createdAt: "2026-01-01T00:00:00.000Z" }));
}
/** Die Konto-Geräte-Liste des Geräts — das alte Gerät steht NICHT darin (abgemeldet). */
const onlySelfRoster = (world, d, cert) => world.set("aregoland_account_devices", JSON.stringify({
  [d.deviceId]: { deviceId: d.deviceId, publicKeyJwk: d.publicKeyJwk, isMain: true, updatedAt: "2026-01-01T00:00:00.000Z", accountKeyCert: cert },
}));

const a1 = await device("Anna"); // das abgemeldete Gerät — kommt nur noch als Kennung vor
const a2 = await device("Anna");
const ben = await device("Ben");
const caro = await device("Caro");
const mallory = await device("Mallory");
const annaAccount = await accountKey();
const malloryAccount = await accountKey();

useWorld("a2");
install(worlds.a2, a2, annaAccount);
const a2Cert = await ensureAccountKeyCert({ allowTouch: false });
onlySelfRoster(worlds.a2, a2, a2Cert);
const G = await generateBoundGroupId();
buehne(!!G && G.startsWith("group-g"), "Annas gebundene Gruppe");

useWorld("mallory");
install(worlds.mallory, mallory, malloryAccount);
const malloryCert = await ensureAccountKeyCert({ allowTouch: false });
onlySelfRoster(worlds.mallory, mallory, malloryCert);
const M = await generateBoundGroupId();
buehne(!!M && M !== G, "Mallorys gebundene Gruppe");

useWorld("caro");
install(worlds.caro, caro, await accountKey());

// Der Spiegel wie ihn der Gründer-Nachweis überall hinterlässt: `owner` ist das
// ALTE Gerät. Mallory ist gewöhnliches Mitglied in Annas Gruppe.
const membersG = [
  { deviceId: a1.deviceId, displayName: "Anna", role: "owner" },
  { deviceId: ben.deviceId, displayName: "Ben", role: "member" },
  { deviceId: caro.deviceId, displayName: "Caro", role: "member" },
  { deviceId: mallory.deviceId, displayName: "Mallory", role: "member" },
];
const membersM = [
  { deviceId: mallory.deviceId, displayName: "Mallory", role: "owner" },
  { deviceId: ben.deviceId, displayName: "Ben", role: "member" },
  { deviceId: caro.deviceId, displayName: "Caro", role: "member" },
];
for (const w of ["a2", "caro", "mallory"]) { useWorld(w); saveGroupMembers(G, membersG); saveGroupMembers(M, membersM); }

const now = () => new Date().toISOString();
const bensMoment = (over = {}) => ({
  id: "m1", authorDeviceId: ben.deviceId, authorName: "Ben", text: "Hallo",
  createdAt: now(), updatedAt: now(), groupId: G, groupIdVetted: true,
  moderators: [a1.deviceId], ...over,
});
const revoke = { _t: "moment_revoke", momentId: "m1", authorDeviceId: ben.deviceId, deletedAt: now(), removedBy: { name: "Anna" } };

/** Caros Gerät frisch: nur der Moment liegt da, keine flüchtigen Belege. */
function caroFresh(moment = bensMoment()) {
  useWorld("caro");
  worlds.caro.set("aregoland_moments", JSON.stringify([moment]));
  clearProvenKinship();
  clearProvenFounderActors();
}
/** Paket am Sender bauen, bei Caro wie am Empfangs-Weg aufnehmen und urteilen. */
async function deliver(fromWorld, transport, opts, moment) {
  useWorld(fromWorld);
  resetGroupActorProofCacheForTests();
  const text = await groupPacketJson(revoke, (moment ?? bensMoment()).groupId, opts);
  caroFresh(moment);
  await absorbGroupActorProof(text);
  return { text, accepted: applyRemoteMomentRevoke(revoke, transport), left: loadMoments().length };
}

// ── (1) Befund ───────────────────────────────────────────────────────────────
console.log("\n── (1) Befund: ohne Gründer-Beleg ────────────────────────────");
{
  const r = await deliver("a2", a2.deviceId, undefined);
  ok(!r.text.includes("_ka"), "Bühne: das Ersatzgerät baut KEINEN Mitglieds-Beleg (altes Gerät abgemeldet)");
  ok(r.accepted === false && r.left === 1, "ohne Gründer-Beleg verwirft Caro das Paket — der gemessene Stand");
}

// ── (2) Trägt ────────────────────────────────────────────────────────────────
console.log("\n── (2) Mit Gründer-Beleg ─────────────────────────────────────");
{
  const r = await deliver("a2", a2.deviceId, { asFounder: true });
  ok(r.text.includes(FOUNDER_ACTOR_FIELD), "das Moderations-Paket trägt den Gründer-Beleg");
  ok(r.accepted === true, "Caro nimmt das Paket vom Ersatzgerät an");
  ok(r.left === 0, "… und der Moment ist bei ihr weg");
  // Der Gründer-Beleg ist KEIN Beleg für den Mitglieds-Eintrag: in den
  // Beweis-Index (und damit in die Sende-Mengen) kommt nichts.
  ok(provenKinshipPairs().length === 0, "der Beweis-Index bleibt unberührt — keine Zugehörigkeit eingetragen");
}

// ── (3) Anzeige ──────────────────────────────────────────────────────────────
console.log("\n── (3) Anzeige am Ersatzgerät ────────────────────────────────");
{
  useWorld("a2");
  clearProvenFounderActors();
  ok(mayModerateMoment(bensMoment(), a2.deviceId) === false, "vor dem Beleg: kein Knopf (die Anzeige verspricht nichts)");
  ok(await primeOwnFounderActor(G) === "ok", "der Beleg entsteht am eigenen Gerät");
  ok(mayModerateMoment(bensMoment(), a2.deviceId) === true, "danach: der Knopf steht");
  ok(await primeOwnFounderActor(M) === "not-mine", "Mallorys Gruppe ist nicht Annas — nichts zu sagen");

  // Ein Gerät ohne Beglaubigung (Fingerabdruck-Konto nach Konvergenz): der
  // Grund muss benannt herauskommen, nicht als stilles Nein.
  clearProvenFounderActors();
  const saved = worlds.a2.get("aregoland_identity");
  worlds.a2.set("aregoland_identity", JSON.stringify({ ...JSON.parse(saved), keyType: "android-keystore" }));
  worlds.a2.delete("aregoland_account_key_cert");
  ok(await primeOwnFounderActor(G) === "needs-cert", "ohne Beglaubigung: benannter Grund `needs-cert`");
  ok(mayModerateMoment(bensMoment(), a2.deviceId) === false, "… und kein Knopf");
  worlds.a2.set("aregoland_identity", saved);
  await ensureAccountKeyCert({ allowTouch: false });

  // Eine Kennung, die nicht der Fingerabdruck ihres Schlüssels ist (alte
  // `AC-…`-Sorte): Beglaubigung liegt vor, der Beleg kann trotzdem nie
  // entstehen. Die Beglaubigungs-Geste hülfe nicht — also nicht `needs-cert`.
  clearProvenFounderActors();
  worlds.a2.set("aregoland_identity", JSON.stringify({ ...JSON.parse(saved), deviceId: "AC-0123-4567-89AB" }));
  ok(await primeOwnFounderActor(G) === "old-device-id", "alte Kennung: benannt `old-device-id`, keine wirkungslose Geste");
  // Dieselbe alte Kennung OHNE Beglaubigung: die Geste hülfe auch dann nicht,
  // also darf sie nicht als `needs-cert` herauskommen.
  worlds.a2.delete("aregoland_account_key_cert");
  worlds.a2.set("aregoland_identity", JSON.stringify({ ...JSON.parse(saved), deviceId: "AC-0123-4567-89AB", keyType: "android-keystore" }));
  ok(await primeOwnFounderActor(G) === "old-device-id", "alte Kennung ohne Beglaubigung: weiter `old-device-id`, nicht `needs-cert`");
  ok(mayModerateMoment(bensMoment(), "AC-0123-4567-89AB") === false, "… und kein Knopf");
  worlds.a2.set("aregoland_identity", saved);
  await ensureAccountKeyCert({ allowTouch: false });

  // Der zweite Weg ins frühere stumme Nein (Befund 1673f): meine gebundene
  // Gruppe, aber hier noch ohne Mitglieder-Spiegel.
  clearProvenFounderActors();
  const membersBackup = worlds.a2.get("aregoland_group_members");
  saveGroupMembers(G, []);
  ok(await primeOwnFounderActor(G) === "group-unknown", "leerer Spiegel: benannt `group-unknown`");
  worlds.a2.set("aregoland_group_members", membersBackup);
  ok(await primeOwnFounderActor(G) === "ok", "… und sobald der Spiegel da ist: `ok`");

  // Der Rest: alles liegt vor, und die Unterschrift scheitert trotzdem (der
  // private Teil des Konto-Schlüssels ist unbrauchbar). Kein stilles Nein.
  clearProvenFounderActors();
  const accBackup = worlds.a2.get("aregoland_account_key");
  const broken = JSON.parse(accBackup);
  worlds.a2.set("aregoland_account_key", JSON.stringify({ ...broken, privateKeyJwk: { ...broken.privateKeyJwk, d: "AAAA" } }));
  const r = await primeOwnFounderActor(G);
  ok(r === "unprovable", `Unterschrift scheitert: benannt \`unprovable\` (war: ${r})`);
  worlds.a2.set("aregoland_account_key", accBackup);
  clearProvenFounderActors();
}

// ── (4) Fremdes Konto ────────────────────────────────────────────────────────
console.log("\n── (4) Fremdes Konto ─────────────────────────────────────────");
{
  useWorld("mallory");
  clearProvenFounderActors();
  ok(await buildFounderActorProof(G) === null, "Mallory kann für Annas Gruppe keinen Gründer-Beleg bauen");
  ok(await primeOwnFounderActor(G) === "not-mine", "… und ist dort nicht Gründerin");
  const r = await deliver("mallory", mallory.deviceId, { asFounder: true });
  ok(r.accepted === false && r.left === 1, "Mallorys Moderations-Paket wird verworfen");
}

// ── (5) Gefälscht ────────────────────────────────────────────────────────────
console.log("\n── (5) Gefälschter Beleg über Annas Kennung ──────────────────");
{
  useWorld("mallory");
  const canonical = "aregoland-group-founder-actor:v1:" + JSON.stringify({ v: 1, t: "group_founder_actor", group_id: G, actor: mallory.deviceId });
  const forged = {
    v: 1, groupId: G, accountKeyJwk: malloryAccount.publicKeyJwk,
    actorIdentityPublicKeyJwk: mallory.publicKeyJwk, actorAccountKeyCert: malloryCert,
    sig: await signWithAccountKey(canonical),
  };
  // Gegenprobe: derselbe Bau über Mallorys EIGENE Gruppe geht auf — die
  // Fälschung scheitert also am Anker, nicht an einer kaputten Bühne.
  const ownCanonical = "aregoland-group-founder-actor:v1:" + JSON.stringify({ v: 1, t: "group_founder_actor", group_id: M, actor: mallory.deviceId });
  const own = { ...forged, groupId: M, sig: await signWithAccountKey(ownCanonical) };
  ok(await verifyFounderActorProof(own) === mallory.deviceId, "Gegenprobe: Mallorys Beleg für IHRE Gruppe geht auf");
  ok(await verifyFounderActorProof(forged) === null, "ihr Beleg über Annas Kennung wird verworfen");
  caroFresh();
  await absorbGroupActorProof(JSON.stringify({ ...revoke, [FOUNDER_ACTOR_FIELD]: forged }));
  ok(applyRemoteMomentRevoke(revoke, mallory.deviceId) === false && loadMoments().length === 1,
    "… und Caro entfernt nichts");
}

// ── (6) Weitergereicht ───────────────────────────────────────────────────────
console.log("\n── (6) Annas echter Beleg an Mallorys Paket ──────────────────");
{
  const r = await deliver("a2", mallory.deviceId, { asFounder: true });
  ok(r.text.includes(FOUNDER_ACTOR_FIELD), "Bühne: der echte Beleg ist im Paket");
  ok(r.accepted === false && r.left === 1, "über Mallorys Leitung nimmt Caro nichts an — gelesen wird die Leitung");
}

// ── (7) Gruppen-Grenze ───────────────────────────────────────────────────────
console.log("\n── (7) Gründerin von G ist nicht Gründerin von M ─────────────");
{
  const inM = bensMoment({ groupId: M, moderators: [mallory.deviceId] });
  useWorld("a2");
  resetGroupActorProofCacheForTests();
  const proofG = await groupPacketJson(revoke, G, { asFounder: true });
  caroFresh(inM);
  await absorbGroupActorProof(proofG);
  ok(applyRemoteMomentRevoke(revoke, a2.deviceId) === false && loadMoments().length === 1,
    "Annas Beleg für G entfernt nichts aus Mallorys Gruppe");
}

// ── (8) Die Autor-Liste bleibt nötig ─────────────────────────────────────────
console.log("\n── (8) Zweite Quelle: die Liste des Autors ───────────────────");
{
  const noList = bensMoment({ moderators: undefined });
  ok((await deliver("a2", a2.deviceId, { asFounder: true }, noList)).accepted === false, "ohne Liste des Autors: niemand");
  const otherList = bensMoment({ moderators: [ben.deviceId] });
  ok((await deliver("a2", a2.deviceId, { asFounder: true }, otherList)).accepted === false,
    "eine Liste ohne den Gründer-Eintrag: niemand");
  const unvetted = bensMoment({ groupIdVetted: false });
  ok((await deliver("a2", a2.deviceId, { asFounder: true }, unvetted)).accepted === false,
    "unbeglaubigte Kennung am Moment: niemand");
}

// ── (9) Kette ────────────────────────────────────────────────────────────────
console.log("\n── (9) Glieder der Kette ─────────────────────────────────────");
{
  useWorld("a2");
  const genuine = await buildFounderActorProof(G);
  ok(await verifyFounderActorProof(genuine) === a2.deviceId, "Gegenprobe: der echte Beleg geht auf");
  // Glied 3: die Beglaubigung eines ANDEREN Geräts (Mallorys, über ihren Schlüssel).
  ok(await verifyFounderActorProof({ ...genuine, actorAccountKeyCert: malloryCert }) === null,
    "ohne die Beglaubigung des Handelnden: verworfen");
  // Glied 2/4: ein anderer Geräte-Schlüssel als der, für den unterschrieben ist.
  ok(await verifyFounderActorProof({ ...genuine, actorIdentityPublicKeyJwk: mallory.publicKeyJwk }) === null,
    "fremder Geräte-Schlüssel unter Annas Unterschrift: verworfen");
  ok(await verifyFounderActorProof({ ...genuine, sig: genuine.sig.slice(0, -4) + "AAAA" }) === null,
    "verbogene Unterschrift: verworfen");
}

// ── (10) Alte Kennung ────────────────────────────────────────────────────────
console.log("\n── (10) Alte Kennung ohne Anker ──────────────────────────────");
{
  const OLD = "group-0123456789abcdef01234567";
  for (const w of ["a2", "caro"]) { useWorld(w); saveGroupMembers(OLD, membersG); }
  useWorld("a2");
  ok(await buildFounderActorProof(OLD) === null, "für eine alte Kennung entsteht kein Gründer-Beleg");
  ok(await primeOwnFounderActor(OLD) === "not-mine", "… und kein Grund (dort antwortet das Gruppen-Profil)");
  const r = await deliver("a2", a2.deviceId, { asFounder: true }, bensMoment({ groupId: OLD }));
  ok(r.accepted === false && r.left === 1, "alte Kennung, altes Gerät abgemeldet: der Gründer-Weg öffnet nichts");
}

// ── (11) Sende-Weg ───────────────────────────────────────────────────────────
console.log("\n── (11) Sende-Weg ────────────────────────────────────────────");
{
  const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
  // 2373: DRIVEN, not read. Until then this was a regex over the method text,
  // and a moderation branch sent ahead of it without `asFounder` stayed green.
  // Now the real `sendMomentRevoke` is cut out of the manager and run on a
  // stand-in `this` (one open line, the wire cipher an identity); the real
  // `groupPacketJson` builds the packet at Anna's replacement device, and what
  // went over `channel.send` is delivered to Caro exactly like in (2).
  const P2P = "src/app/lib/p2p-manager.ts";
  const method = cut(P2P, "sendMomentRevoke");
  ok(!!method.node, "stage: sendMomentRevoke is cut out of the manager");
  const scope = await importsFor(P2P, ["groupPacketJson"]);
  const sendRevoke = async (msg) => {
    const wire = [];
    const conn = { roomId: "raum-caro", channel: { readyState: "open", send: (x) => wire.push(x) } };
    const self = {
      ausweis: () => "raum-caro",
      // 5984b: the cut way hands its packet to the manager's plain send (the core's row).
      sendPlain: (await import("../src/app/lib/p2p-manager.ts")).P2PManager.prototype.sendPlain,
      conns: new Map([["raum-caro", conn]]),
      isEncryptionReady: (c) => c === conn,
      chatFailClosed: async () => false,
      encryptForConn: async (_c, text) => text,
    };
    useWorld("a2");
    resetGroupActorProofCacheForTests();
    clearProvenFounderActors();
    const fn = drive(method.text, scope, { name: P2P }).value;
    const sent = await fn.call(self, { room: "raum-caro" }, msg, G);
    return { sent, wire };
  };
  const moderation = await sendRevoke(revoke);
  ok(moderation.sent === true && moderation.wire.length === 1, "counter-probe: the cut send path runs and sends exactly one packet");
  caroFresh();
  await absorbGroupActorProof(moderation.wire[0] ?? "{}");
  ok(applyRemoteMomentRevoke(revoke, a2.deviceId) === true && loadMoments().length === 0,
    "the moderation packet asks for the founder proof — what went over the line, Caro accepts from the replacement device");
  const ownRevoke = { ...revoke };
  delete ownRevoke.removedBy;
  const own = await sendRevoke(ownRevoke);
  ok(own.wire.length === 1 && !String(own.wire[0]).includes(FOUNDER_ACTOR_FIELD),
    "an own revoke (no `removedBy`) carries no founder proof — it is asked for the moderation only");
  const kreis = read("src/app/components/KreisScreen.tsx");
  const events = kreis.split('"aregoland-send-moment-revoke"').slice(1).map((s) => s.slice(0, 200));
  ok(events.length === 2 && events.every((s) => /groupId: moment\.groupId/.test(s)),
    "beide Rückzugs-Ereignisse tragen die Gruppe (der Moment ist beim Senden schon weg)");
  const outbox = read("src/app/hooks/use-calendar-sync-outbox.ts");
  ok(/kind: 'revoke', momentId: detail\.msg\.momentId, msg: detail\.msg, groupId \}/.test(outbox),
    "der wartende Rückzug behält die Gruppe");
  const handlers = read("src/app/hooks/use-p2p-handlers.ts");
  ok(/sendMomentRevoke\(raum, mitKennung\(item\.msg\), item\.groupId \?\?/.test(handlers), "das Nachreichen nimmt die gemerkte Gruppe");
}

console.log(failed ? `\n${failed} fehlgeschlagen` : "\nalle grün");
process.exit(failed ? 1 : 0);
