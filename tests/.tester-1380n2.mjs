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
const SE  = await import("../src/app/lib/sync-engine.ts");
const { generateIdentityKeyPair, exportKeyPairAsJWK, signData } = await import("../src/app/auth/crypto.ts");

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log("  ok    " + m); } else { fail++; console.log("  FAIL  " + m); } };
const AKS = "aregoland_account_key";
async function konto() { const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(await generateIdentityKeyPair()); return { publicKeyJwk, privateKeyJwk, createdAt: new Date().toISOString() }; }
function alsGeraet(k, id, n) { if (k) store.set(AKS, JSON.stringify(k)); else store.delete(AKS); store.set("aregoland_identity", JSON.stringify({ deviceId: id, displayName: n })); }
async function vonHand(k, kern) { const s = await signData({ keyType: "jwk", privateKeyJwk: k.privateKeyJwk }, GFB.groupFounderCanonical(kern)); return { v: 1, ...kern, founder_account_key_jwk: k.publicKeyJwk, account_signature: s }; }

async function onGroupAnnounce(me, groupId, members, proof) {
  const verdict = await GFB.evaluateGroupFounderBinding({ groupId, members, proof,
    localProofAt: MG.loadGroupMeta(groupId)?.founderProofAt ?? 0 });
  if (verdict.kind === 'reject') return 'reject';
  if (MG.loadGroupMembers(groupId).length === 0) { MG.upsertGroupMirror({ groupId, members, verdict, me }); return 'bootstrap'; }
  if (verdict.kind === 'accept' && verdict.heals) { MG.healGroupMirror({ groupId, members, verdict, me }); return 'geheilt'; }
  return 'nichts';
}

const KG = await konto();
const F = "GRUENDERIN", A = "ANGREIFER", ICH = { deviceId: "MEIN-HANDY", displayName: "Ich" };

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
  store.clear(); alsGeraet(null, ICH.deviceId, "Ich");
  MG.saveGroupMeta({ id: GID, name: "Kochabend", createdAt: new Date().toISOString() });
  await onGroupAnnounce(ICH, GID, LISTE1, NR1);
  await onGroupAnnounce(ICH, GID, LISTE2, NR2);
  MG.initGroupSync();
  return { GID, NR1, NR2, LISTE1, LISTE2 };
}

console.log("\n=== 2a. Geräte-Abgleich: mein Zweitgerät mit ALTER App-Fassung ===");
console.log("    (kennt founderProof nicht, schickt seinen Stand mit frischem Stempel)\n");
let b = await buehne();
const stempelVor = MG.loadGroupMeta(b.GID).founderProofAt;
ok(!!MG.loadGroupMeta(b.GID).founderProof && MG.loadGroupMembers(b.GID).some(m => m.deviceId === "MAX"),
   "2a Ausgangslage: Nachweis liegt, Max ist drin, Stempel=" + stempelVor);

const altGeraet = {
  id: b.GID, name: "Kochabend",
  createdAt: MG.loadGroupMeta(b.GID).createdAt,
  updatedAt: new Date(Date.now() + 30_000).toISOString(),
  members: MG.loadGroupMembers(b.GID).map(m => ({ deviceId: m.deviceId, displayName: m.displayName, role: m.role })),
  // KEIN founderProof/founderProofAt — die Felder gibt es in der alten Fassung nicht
};
await SE.applySyncState({ pots: { group: [altGeraet] } }, "MEIN-ALTER-PC");
const nach = MG.loadGroupMeta(b.GID);
console.log("    nach dem Abgleich: proof=" + !!nach.founderProof + " stempel=" + (nach.founderProofAt ?? 0));
ok(!!nach.founderProof, "2a der Gründer-Nachweis überlebt den Geräte-Abgleich");
ok((nach.founderProofAt ?? 0) === stempelVor, "2a der Rückspul-Stempel überlebt den Geräte-Abgleich");

// Und die praktische Folge: heilt der alte Nachweis Nr. 1 jetzt wieder?
let r = await onGroupAnnounce(ICH, b.GID, b.LISTE1, b.NR1);
ok(MG.loadGroupMembers(b.GID).some(m => m.deviceId === "MAX"),
   "2a FOLGE: Max bleibt in der Gruppe, der alte Nachweis spult nicht zurück (r=" + r + ")");
ok(!!MG.groupWireMeta(b.GID)?.founderProof, "2a FOLGE: ich kann den Nachweis weiter an Dritte reichen");

console.log("\n=== 2b. Stempel absichtlich SENKEN (Monotonie an saveGroupMeta?) ===\n");
b = await buehne();
const s2 = MG.loadGroupMeta(b.GID).founderProofAt;
// Ein Aufrufer setzt den Stempel unter den von Nachweis Nr. 1
MG.saveGroupMeta({ ...MG.loadGroupMeta(b.GID), founderProof: b.NR1, founderProofAt: b.NR1.issued_at - 1 });
const gesenkt = MG.loadGroupMeta(b.GID).founderProofAt;
console.log("    Stempel war " + s2 + ", ist jetzt " + gesenkt + " (Differenz " + (s2 - gesenkt) + " ms)");
ok(gesenkt >= s2, "2b saveGroupMeta lässt den Rückspul-Stempel nicht senken");
r = await onGroupAnnounce(ICH, b.GID, b.LISTE1, b.NR1);
ok(MG.loadGroupMembers(b.GID).some(m => m.deviceId === "MAX"),
   "2b FOLGE: Max bleibt trotzdem in der Gruppe (r=" + r + ")");

console.log(`\n${pass} ok, ${fail} fehlgeschlagen`);
