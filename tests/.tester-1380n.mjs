// TESTER-Prüfprogramm 1380n — Nachprüfung des Fixes zu Befund 1380i.
// Wird nach dem Lauf gelöscht.
const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k),
  clear: () => store.clear(), key: (i) => Array.from(store.keys())[i] ?? null, get length() { return store.size; },
};
globalThis.window = globalThis;
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {} };
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch {}
globalThis.addEventListener = () => {}; globalThis.removeEventListener = () => {}; globalThis.dispatchEvent = () => true;
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
if (!globalThis.crypto) globalThis.crypto = (await import("node:crypto")).webcrypto;

const GFB = await import("../src/app/lib/group-founder-binding.ts");
const MG  = await import("../src/app/lib/menschen-group-members.ts");
const RI  = await import("../src/app/lib/room-id.ts");
const { loadHistory, saveHistory, savePersistedChat, loadPersistedChats } = await import("../src/app/lib/chats.ts");
const { generateIdentityKeyPair, exportKeyPairAsJWK, signData } = await import("../src/app/auth/crypto.ts");

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log("  ok    " + m); } else { fail++; console.log("  FAIL  " + m); } };

const AKS = "aregoland_account_key";
async function konto() { const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(await generateIdentityKeyPair()); return { publicKeyJwk, privateKeyJwk, createdAt: new Date().toISOString() }; }
function alsGeraet(k, id, n) { if (k) store.set(AKS, JSON.stringify(k)); else store.delete(AKS); store.set("aregoland_identity", JSON.stringify({ deviceId: id, displayName: n })); }
async function vonHand(k, kern) { const s = await signData({ keyType: "jwk", privateKeyJwk: k.privateKeyJwk }, GFB.groupFounderCanonical(kern)); return { v: 1, ...kern, founder_account_key_jwk: k.publicKeyJwk, account_signature: s }; }

// HANDLER-NACHBAU meta_updated (use-p2p-handlers.ts ~2822, wörtlich)
function onMetaUpdated(groupId, neuerName) {
  const current = MG.loadGroupMeta(groupId);
  MG.saveGroupMeta({
    id: groupId, name: neuerName, avatar: undefined ?? current?.avatar,
    createdAt: current?.createdAt ?? new Date().toISOString(), system: current?.system,
  });
}
// HANDLER-NACHBAU group_announce (Kurzform: nur der Spiegel-Teil)
async function onGroupAnnounce(me, groupId, members, proof) {
  const verdict = await GFB.evaluateGroupFounderBinding({
    groupId, members, proof, localProofAt: MG.loadGroupMeta(groupId)?.founderProofAt ?? 0 });
  if (verdict.kind === 'reject') return 'reject';
  if (MG.loadGroupMembers(groupId).length === 0) { MG.upsertGroupMirror({ groupId, members, verdict, me }); return 'bootstrap'; }
  if (verdict.kind === 'accept' && verdict.heals) { MG.healGroupMirror({ groupId, members, verdict, me }); return 'geheilt'; }
  return 'nichts';
}

const KG = await konto();
const F = "GRUENDERIN", A = "ANGREIFER", ICH = { deviceId: "MEIN-HANDY", displayName: "Ich" };

// ── Bühne: gebundene Gruppe, ich bin Mitglied, Max kam später dazu ───────────
async function buehne() {
  store.clear();
  alsGeraet(KG, F, "Mama");
  const g = await MG.createGroup({ name: "Kochabend",
    owner: { deviceId: F, displayName: "Mama", role: "owner" },
    members: [{ deviceId: A, displayName: "Lea", role: "member" }, { deviceId: ICH.deviceId, displayName: "Ich", role: "member" }] });
  const GID = g.id;
  const NR1 = MG.loadGroupMeta(GID).founderProof;
  const LISTE1 = MG.loadGroupMembers(GID).map(m => ({ deviceId: m.deviceId, displayName: m.displayName, role: m.role }));
  const LISTE2 = [...LISTE1, { deviceId: "MAX", displayName: "Max", role: "member" }];
  const NR2 = await vonHand(KG, { group_id: GID, founder_member_id: F,
    members_digest: await GFB.membersDigest(LISTE2), issued_at: NR1.issued_at + 60_000 });
  // Jetzt bin ICH das Empfänger-Gerät
  store.clear(); alsGeraet(null, ICH.deviceId, "Ich");
  MG.saveGroupMeta({ id: GID, name: "Kochabend", createdAt: new Date().toISOString() });
  await onGroupAnnounce(ICH, GID, LISTE1, NR1);
  await onGroupAnnounce(ICH, GID, LISTE2, NR2);
  return { GID, NR1, NR2, LISTE1, LISTE2 };
}

console.log("\n=== 1. Hält der Riegel bei meta_updated? (der reparierte Fall) ===\n");
let b = await buehne();
ok(MG.loadGroupMembers(b.GID).some(m => m.deviceId === "MAX"), "1a Ausgangslage: Max ist in der Gruppe");
const stempelVor = MG.loadGroupMeta(b.GID).founderProofAt;
ok(stempelVor === b.NR2.issued_at, "1a Stempel steht auf Nachweis Nr. 2");
onMetaUpdated(b.GID, "Kochabend 2");
const nachUm = MG.loadGroupMeta(b.GID);
ok(nachUm.name === "Kochabend 2", "1b das Umbenennen kommt an");
ok(!!nachUm.founderProof, "1b der Nachweis überlebt das Umbenennen");
ok(nachUm.founderProofAt === stempelVor, "1b der Rückspul-Stempel überlebt das Umbenennen");
ok(!!MG.groupWireMeta(b.GID)?.founderProof, "1c groupWireMeta trägt den Nachweis wieder mit (S12-Weg steht)");
let r = await onGroupAnnounce(ICH, b.GID, b.LISTE1, b.NR1);
ok(r !== 'geheilt' && MG.loadGroupMembers(b.GID).some(m => m.deviceId === "MAX"),
   "1d GEGENPROBE: der alte Nachweis Nr. 1 spult nach dem Umbenennen NICHT zurück (r=" + r + ")");

console.log("\n=== 2. Wege AM RIEGEL VORBEI ===\n");

// 2a — direkter Schreiber: der Geräte-Abgleich (applyIncomingGroup).
// Ein eigenes Zweitgerät mit App-Fassung VOR 1380 kennt founderProof nicht und
// schickt seinen Stand mit frischem updatedAt.
b = await buehne();
const stempel2a = MG.loadGroupMeta(b.GID).founderProofAt;
const potGroup = MG.__potForTest ?? null;
// Der Sync-Topf wird über registerSyncPot angemeldet; wir fahren applyUpsert direkt an.
const SE = await import("../src/app/lib/sync-engine.ts");
MG.initGroupSync();
const altesGeraetStand = {
  id: b.GID, name: "Kochabend vom alten PC",
  createdAt: MG.loadGroupMeta(b.GID).createdAt,
  updatedAt: new Date(Date.now() + 5000).toISOString(),   // neuer als meiner
  members: MG.loadGroupMembers(b.GID).map(m => ({ ...m })),
  // KEIN founderProof / founderProofAt — die alte Fassung kennt die Felder nicht
};
const angewandt = SE.applyIncomingForTest
  ? SE.applyIncomingForTest("group", altesGeraetStand)
  : (await import("../src/app/lib/menschen-group-members.ts"), null);
console.log("  (applyIncomingGroup über den Sync-Topf, Ergebnis:", angewandt, ")");
const nach2a = MG.loadGroupMeta(b.GID);
ok(!!nach2a.founderProof, "2a Geräte-Abgleich von einem Gerät OHNE Nachweis: Nachweis bleibt");
ok(nach2a.founderProofAt === stempel2a, "2a Geräte-Abgleich: Rückspul-Stempel bleibt");

// 2b — saveGroupMeta mit ausdrücklich KLEINEREM Stempel (Monotonie?)
b = await buehne();
const stempel2b = MG.loadGroupMeta(b.GID).founderProofAt;
MG.saveGroupMeta({ ...MG.loadGroupMeta(b.GID), founderProof: b.NR1, founderProofAt: b.NR1.issued_at });
ok(MG.loadGroupMeta(b.GID).founderProofAt >= stempel2b,
   "2b ein kleinerer Stempel senkt den Rückspul-Riegel nicht (ist " + MG.loadGroupMeta(b.GID).founderProofAt + ", war " + stempel2b + ")");
r = await onGroupAnnounce(ICH, b.GID, b.LISTE1, b.NR1);
ok(MG.loadGroupMembers(b.GID).some(m => m.deviceId === "MAX"),
   "2b und Max bleibt trotzdem in der Gruppe (r=" + r + ")");

console.log(`\n${pass} ok, ${fail} fehlgeschlagen`);
