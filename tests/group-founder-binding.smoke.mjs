// Smoke für die Gründer-Bindung einer Kreis-Gruppe (1380, Card 4.83).
//
// Der Befund (1323k des Testers): Eine Gruppen-Kennung waren 12 Zufalls-Bytes
// und an niemanden gebunden — jedes Mitglied kennt sie. Wer eine Gruppe bei
// jemandem ankündigte, der ihre Kennung noch nicht hatte, füllte dessen leeren
// Spiegel samt ROLLEN: geprüft wurde nur, ob der Absender sich in seiner
// EIGENEN mitgeschickten Liste als `owner` einträgt. Ein einfaches Mitglied
// konnte sich damit bei jedem Dritten zur Gründerin ernennen — und der
// gefälschte Stand heilte nie, weil die echte Gründerin darin gar nicht stand.
//
// Abgesichert (jede Zeile hier ist ein Weg, auf dem sich das Recht erschleichen
// ließe oder auf dem der Bestand brechen könnte):
//   • Die Kennung TRÄGT den Anker (Fingerabdruck des Gründer-Konto-Schlüssels).
//     Ein Nachweis eines fremden Kontos zu derselben Kennung fällt durch, eine
//     echte Unterschrift aus einem anderen Verfahren ebenso.
//   • Bootstrap fail-closed: gebundene Kennung ohne gültigen Nachweis legt gar
//     nichts an. Die Selbst-Auskunft „ich bin owner" aus der Liste zählt nicht
//     mehr — `owner` wird ausschließlich, wen der Nachweis benennt.
//   • ES HEILT: der beglaubigte Stand der Gründerin ersetzt einen bereits
//     gefälschten Spiegel; der Chat-Verlauf bleibt dabei stehen. Ein ÄLTERER
//     echter Nachweis heilt nicht mehr (kein Rückspulen), ein weitergereichter
//     mit nicht passender Liste auch nicht (Hörensagen).
//   • Das ZWEITGERÄT der Gründerin trägt durch — gebunden ist das Konto, nicht
//     das Gerät.
//   • Die BESTANDSSORTE (`group-`, `fg-`) läuft unverändert weiter.
//   • Rollen-Deckel: aus dem Draht kommt nie mehr als `member`, und die tote
//     Rolle `admin` ist weg — auch aus schon gespeicherten Spiegeln.
//
// Läuft als:  npx tsx tests/group-founder-binding.smoke.mjs

// ── localStorage-Ersatz + Browser-Globals (vor dem Import setzen) ────────────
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
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {} };
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* schon gesetzt */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
if (!globalThis.crypto) globalThis.crypto = (await import("node:crypto")).webcrypto;

const { readFileSync } = await import("node:fs");

const {
  accountKeyAnchor,
  buildGroupFounderProof,
  evaluateGroupFounderBinding,
  founderAnchorOf,
  generateBoundGroupId,
  groupFounderCanonical,
  membersDigest,
  mirrorRoleFor,
  verifyGroupFounderProof,
  FUTURE_TOLERANCE_MS,
} = await import("../src/app/lib/group-founder-binding.ts");
const {
  createGroup,
  healGroupMirror,
  loadGroupMembers,
  loadGroupMeta,
  saveGroupMembers,
  saveGroupMeta,
  upsertGroupMirror,
} = await import("../src/app/lib/menschen-group-members.ts");
const { isGroupRoomId } = await import("../src/app/lib/room-id.ts");
const { loadHistory, saveHistory } = await import("../src/app/lib/chats.ts");
const { generateIdentityKeyPair, exportKeyPairAsJWK, signData } = await import("../src/app/auth/crypto.ts");

let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) pass++; else { fail++; console.error("FAIL:", msg); } };

// ── Bühne ───────────────────────────────────────────────────────────────────

const ACCOUNT_KEY_STORE = "aregoland_account_key";

/** Ein frisches Konto-Schlüsselpaar (dieselbe Form wie `account-key.ts` sie ablegt). */
async function neuesKonto() {
  const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(await generateIdentityKeyPair());
  return { publicKeyJwk, privateKeyJwk, createdAt: new Date().toISOString() };
}

/** Dieses Gerät sitzt ab jetzt an DIESEM Konto (und heißt `deviceId`). */
function alsGeraet(konto, deviceId, displayName = "Ich") {
  if (konto) store.set(ACCOUNT_KEY_STORE, JSON.stringify(konto));
  else store.delete(ACCOUNT_KEY_STORE);
  store.set("aregoland_identity", JSON.stringify({ deviceId, displayName }));
}

/** Nachweis von Hand bauen — für die Fälle, die `buildGroupFounderProof` bewusst verweigert. */
async function nachweisVonHand(konto, kern) {
  const signature = await signData({ keyType: "jwk", privateKeyJwk: konto.privateKeyJwk }, groupFounderCanonical(kern));
  return { v: 1, ...kern, founder_account_key_jwk: konto.publicKeyJwk, account_signature: signature };
}

const GRUENDERIN = await neuesKonto();
const ANGREIFER = await neuesKonto();

const ICH = { deviceId: "MEIN-HANDY", displayName: "Ich" };
const F_HANDY = "GRUENDERIN-HANDY";
const F_PC = "GRUENDERIN-PC";
const A_HANDY = "ANGREIFER-HANDY";

// ── 1. Die Kennung trägt den Anker ──────────────────────────────────────────

alsGeraet(GRUENDERIN, F_HANDY, "Mama");
const gruppe = await createGroup({
  name: "Kochabend",
  owner: { deviceId: F_HANDY, displayName: "Mama", role: "owner" },
  members: [
    { deviceId: A_HANDY, displayName: "Lea", role: "member" },
    { deviceId: ICH.deviceId, displayName: "Ich", role: "member" },
  ],
});
const GID = gruppe.id;
const ANKER = await accountKeyAnchor(GRUENDERIN.publicKeyJwk);

ok(GID.startsWith("gb-"), "1a neue Gruppe trägt die gebundene Sorte");
ok(founderAnchorOf(GID) === ANKER, "1a der Anker in der Kennung ist der Fingerabdruck des Gründer-Konto-Schlüssels");
ok(GID.length === 3 + 24 + 24, "1a Kennung = Präfix + 24 Hex Anker + 24 Hex Zufall");
ok(isGroupRoomId(GID), "1b die Raum-Weiche kennt die neue Sorte");
ok(founderAnchorOf("group-abc") === null, "1b eine Kennung der alten Sorte hat keinen Anker");
ok(founderAnchorOf("gb-kurz") === null, "1b eine verstümmelte gebundene Kennung gilt nicht als „gebunden ohne Anker“");
ok(founderAnchorOf("gb-" + "Z".repeat(48)) === null, "1b ein Anker, der kein Hex ist, gilt nicht");

const ECHTER = loadGroupMeta(GID)?.founderProof;
ok(!!ECHTER, "1a der Gründer-Nachweis wird beim Anlegen gleich mit ausgestellt");
ok(ECHTER?.founder_member_id === F_HANDY, "1a der Nachweis benennt die Gründerin");

// Ohne Konto-Schlüssel (frisch verknüpftes Gerät vor dem Erst-Schnappschuss):
// zurück auf die alte Sorte statt eines Wegwerf-Ankers.
alsGeraet(null, F_HANDY, "Mama");
const ohneSchluessel = await createGroup({
  name: "Ohne Anker",
  owner: { deviceId: F_HANDY, displayName: "Mama", role: "owner" },
  members: [],
});
ok(ohneSchluessel.id.startsWith("group-"), "1c ohne Konto-Schlüssel entsteht eine ungebundene Kennung, kein halber Anker");
ok(await generateBoundGroupId() === null, "1c generateBoundGroupId sagt ohne Konto-Schlüssel ehrlich nichts");
alsGeraet(GRUENDERIN, F_HANDY, "Mama");

// ── 2. Den Nachweis prüfen ──────────────────────────────────────────────────

const ECHTE_LISTE = [
  { deviceId: F_HANDY, displayName: "Mama", role: "owner" },
  { deviceId: A_HANDY, displayName: "Lea", role: "member" },
  { deviceId: ICH.deviceId, displayName: "Ich", role: "member" },
];

ok(!!await verifyGroupFounderProof(ECHTER, GID), "2a der echte Nachweis geht auf");

// Der Angriff aus dem Deckblatt: der Angreifer signiert DENSELBEN Satz über
// DIESELBE Kennung — mit seinem eigenen Konto-Schlüssel.
const gefaelscht = await nachweisVonHand(ANGREIFER, {
  group_id: GID,
  founder_member_id: A_HANDY,
  members_digest: await membersDigest(ECHTE_LISTE),
  issued_at: Date.now(),
});
ok(await verifyGroupFounderProof(gefaelscht, GID) === null, "2b ein Selbst-Signat eines fremden Kontos fällt am Anker durch");

// Echte Unterschrift der Gründerin, aber über eine ANDERE Kennung, hier
// eingesetzt (Umdeutung eines echten Nachweises).
const andereGruppe = await createGroup({
  name: "Zweite",
  owner: { deviceId: F_HANDY, displayName: "Mama", role: "owner" },
  members: [],
});
const fremderEchter = loadGroupMeta(andereGruppe.id)?.founderProof;
ok(await verifyGroupFounderProof(fremderEchter, GID) === null, "2c ein echter Nachweis über eine ANDERE Gruppe gilt hier nicht");
ok(await verifyGroupFounderProof({ ...fremderEchter, group_id: GID }, GID) === null, "2c die Kennung im Nachweis umzuschreiben bricht die Unterschrift");

ok(await verifyGroupFounderProof(undefined, GID) === null, "2d kein Nachweis = kein Recht");
ok(await verifyGroupFounderProof({ ...ECHTER, account_signature: "" }, GID) === null, "2d leere Unterschrift");
ok(await verifyGroupFounderProof({ ...ECHTER, v: 2 }, GID) === null, "2d unbekannte Fassung");
ok(await verifyGroupFounderProof({ ...ECHTER, founder_member_id: A_HANDY }, GID) === null, "2d den Benannten austauschen bricht die Unterschrift");
ok(await verifyGroupFounderProof("nur text", GID) === null, "2d Text statt Nachweis");

const zukunft = await nachweisVonHand(GRUENDERIN, {
  group_id: GID,
  founder_member_id: F_HANDY,
  members_digest: await membersDigest(ECHTE_LISTE),
  issued_at: Date.now() + FUTURE_TOLERANCE_MS + 60_000,
});
ok(await verifyGroupFounderProof(zukunft, GID) === null, "2e ein Stempel aus der Zukunft wird verworfen (sonst überstimmt er jede spätere Beglaubigung)");

// Nachweis gilt, aber die mitgereiste Liste ist eine andere → Hörensagen.
const gedrehteListe = [
  { deviceId: A_HANDY, displayName: "Lea", role: "owner" },
  { deviceId: ICH.deviceId, displayName: "Ich", role: "member" },
];
const urteilHoerensagen = await evaluateGroupFounderBinding({ groupId: GID, members: gedrehteListe, proof: ECHTER });
ok(urteilHoerensagen.kind === "accept" && urteilHoerensagen.attested === false,
  "2f der Nachweis gilt weiter, die veränderte Liste ist aber nicht beglaubigt");
ok(urteilHoerensagen.kind === "accept" && urteilHoerensagen.heals === false,
  "2f eine nicht beglaubigte Liste heilt nichts");

// ── 3. Bootstrap in einen leeren Spiegel ────────────────────────────────────

alsGeraet(null, ICH.deviceId, "Ich"); // ich bin ein Dritter: kein eigener Konto-Schlüssel nötig
const leerenSpiegel = (gid) => {
  const alle = JSON.parse(store.get("aregoland_group_members") ?? "{}");
  delete alle[gid];
  store.set("aregoland_group_members", JSON.stringify(alle));
};

// 3a — der Angriff: ein einfaches Mitglied kündigt die Gruppe an und trägt sich
// selbst als owner in seine Liste. Ohne Nachweis entsteht NICHTS.
leerenSpiegel(GID);
const urteilOhne = await evaluateGroupFounderBinding({ groupId: GID, members: gedrehteListe, proof: undefined });
ok(urteilOhne.kind === "reject", "3a gebundene Kennung ohne Nachweis: fail-closed, kein Spiegel");

const urteilGefaelscht = await evaluateGroupFounderBinding({ groupId: GID, members: gedrehteListe, proof: gefaelscht });
ok(urteilGefaelscht.kind === "reject", "3a der selbst gebaute Nachweis des Angreifers ändert daran nichts");

// 3b — mit echtem Nachweis: Spiegel entsteht, Eigentümer ist die Gründerin.
const urteilEcht = await evaluateGroupFounderBinding({ groupId: GID, members: ECHTE_LISTE, proof: ECHTER });
ok(urteilEcht.kind === "accept" && urteilEcht.attested === true, "3b mit echtem Nachweis und passender Liste: beglaubigt");
upsertGroupMirror({ groupId: GID, members: ECHTE_LISTE, verdict: urteilEcht, me: ICH });
const spiegel3b = loadGroupMembers(GID);
ok(spiegel3b.find((m) => m.deviceId === F_HANDY)?.role === "owner", "3b die Gründerin ist Eigentümerin im Spiegel");
ok(spiegel3b.find((m) => m.deviceId === A_HANDY)?.role === "member", "3b das einfache Mitglied bleibt Mitglied");
ok(spiegel3b.some((m) => m.deviceId === ICH.deviceId), "3b ich selbst stehe im Spiegel");

// 3c — der Angreifer reicht den ECHTEN Nachweis weiter (er hat ihn ja) und legt
// eine Liste dazu, in der er selbst owner ist. Der Nachweis gilt — die Rolle
// nicht: `owner` wird ausschließlich, wen der Nachweis benennt.
leerenSpiegel(GID);
const urteilWeitergereicht = await evaluateGroupFounderBinding({ groupId: GID, members: gedrehteListe, proof: ECHTER });
upsertGroupMirror({ groupId: GID, members: gedrehteListe, verdict: urteilWeitergereicht, me: ICH });
const spiegel3c = loadGroupMembers(GID);
ok(spiegel3c.find((m) => m.deviceId === A_HANDY)?.role === "member",
  "3c wer sich in der Liste zum owner macht, wird es im Spiegel trotzdem nicht");
ok(!spiegel3c.some((m) => m.role === "owner"),
  "3c wen der Nachweis nicht benennt, den macht die Liste nicht zum Eigentümer");

// 3d — Bestandssorte: unverändertes Verhalten (Rolle aus der Bootstrap-Liste).
const ALT = "group-" + "1".repeat(24);
const urteilAlt = await evaluateGroupFounderBinding({ groupId: ALT, members: ECHTE_LISTE, proof: undefined });
ok(urteilAlt.kind === "unbound", "3d eine Kennung der alten Sorte wird nicht gebunden geprüft");
upsertGroupMirror({ groupId: ALT, members: ECHTE_LISTE, verdict: urteilAlt, me: ICH });
ok(loadGroupMembers(ALT).find((m) => m.deviceId === F_HANDY)?.role === "owner",
  "3d Bestandsgruppe: der Eigentümer kommt weiter aus der Bootstrap-Liste");
const FAMILIE = "fg-" + "2".repeat(24);
ok((await evaluateGroupFounderBinding({ groupId: FAMILIE, members: [], proof: undefined })).kind === "unbound",
  "3d auch die frühere Familien-Kennung bleibt ungebunden");

// ── 4. Es heilt ─────────────────────────────────────────────────────────────

// Der Endzustand des Angriffs: mein Spiegel sagt, der Angreifer sei Gründer,
// die echte Gründerin steht gar nicht darin. Vor 1380 blieb das für immer so.
const VERLAUF = [{ id: "m1", text: "hallo", sender: "them", timestamp: "10:00", status: "delivered", type: "text" }];
saveHistory(GID, VERLAUF);
saveGroupMembers(GID, [
  { deviceId: A_HANDY, displayName: "Lea", role: "owner" },
  { deviceId: ICH.deviceId, displayName: "Ich", role: "member" },
]);
saveGroupMeta({ id: GID, name: "Kochabend", createdAt: new Date().toISOString() });

const urteilHeilung = await evaluateGroupFounderBinding({
  groupId: GID, members: ECHTE_LISTE, proof: ECHTER,
  localProofAt: loadGroupMeta(GID)?.founderProofAt ?? 0,
});
ok(urteilHeilung.kind === "accept" && urteilHeilung.heals === true, "4a der beglaubigte Stand der Gründerin darf heilen");
healGroupMirror({ groupId: GID, members: ECHTE_LISTE, verdict: urteilHeilung, me: ICH });
const spiegel4 = loadGroupMembers(GID);
ok(spiegel4.find((m) => m.deviceId === F_HANDY)?.role === "owner", "4a nach der Heilung ist die echte Gründerin Eigentümerin");
ok(spiegel4.find((m) => m.deviceId === A_HANDY)?.role === "member", "4a der Angreifer ist wieder einfaches Mitglied");
ok(spiegel4.some((m) => m.deviceId === ICH.deviceId), "4a ich bleibe Mitglied");
ok(loadHistory(GID).length === 1 && loadHistory(GID)[0].id === "m1", "4b der Chat-Verlauf bleibt bei der Heilung unberührt");

// 4c — Rückspulen: derselbe echte Nachweis kommt nochmal, der Stempel ist nicht
// neuer als der zuletzt angenommene → er heilt nichts mehr.
saveGroupMembers(GID, [
  { deviceId: A_HANDY, displayName: "Lea", role: "owner" },
  { deviceId: ICH.deviceId, displayName: "Ich", role: "member" },
]);
const urteilRueckspul = await evaluateGroupFounderBinding({
  groupId: GID, members: ECHTE_LISTE, proof: ECHTER,
  localProofAt: loadGroupMeta(GID)?.founderProofAt ?? 0,
});
ok(urteilRueckspul.kind === "accept" && urteilRueckspul.heals === false,
  "4c ein nicht neuerer echter Nachweis heilt nicht mehr (kein Rückspulen auf einen alten Stand)");

// 4d — ein NEUERER echter Nachweis heilt wieder.
const neuer = await nachweisVonHand(GRUENDERIN, {
  group_id: GID,
  founder_member_id: F_HANDY,
  members_digest: await membersDigest(ECHTE_LISTE),
  issued_at: (loadGroupMeta(GID)?.founderProofAt ?? 0) + 1000,
});
const urteilNeuer = await evaluateGroupFounderBinding({
  groupId: GID, members: ECHTE_LISTE, proof: neuer,
  localProofAt: loadGroupMeta(GID)?.founderProofAt ?? 0,
});
ok(urteilNeuer.kind === "accept" && urteilNeuer.heals === true, "4d ein neuerer beglaubigter Nachweis heilt wieder");

// ── 5. Das Zweitgerät der Gründerin trägt durch ─────────────────────────────

// Gebunden ist das KONTO, nicht das Gerät: derselbe Konto-Schlüssel auf einer
// anderen Geräte-Kennung stellt einen gültigen Nachweis aus.
alsGeraet(GRUENDERIN, F_PC, "Mama am PC");
const vomZweitgeraet = await buildGroupFounderProof({
  groupId: GID,
  founderMemberId: F_HANDY, // ihre kanonische Kennung in der Liste bleibt dieselbe
  members: ECHTE_LISTE,
  issuedAt: Date.now() + 1,
});
ok(!!await verifyGroupFounderProof(vomZweitgeraet, GID), "5a das Zweitgerät der Gründerin stellt einen gültigen Nachweis aus");
const urteil5 = await evaluateGroupFounderBinding({ groupId: GID, members: ECHTE_LISTE, proof: vomZweitgeraet });
ok(urteil5.kind === "accept" && urteil5.ownerMemberId === F_HANDY,
  "5a der Nachweis vom Zweitgerät benennt weiter dieselbe Gründerin");

// Und der Angreifer bleibt draußen, auch mit eigenem Konto-Schlüssel am Gerät.
alsGeraet(ANGREIFER, A_HANDY, "Lea");
ok(await buildGroupFounderProof({ groupId: GID, founderMemberId: A_HANDY, members: ECHTE_LISTE }) === null,
  "5b wer den Anker nicht trifft, stellt hier gar keinen Nachweis aus");

// ── 6. Rollen-Deckel ────────────────────────────────────────────────────────

ok(mirrorRoleFor({ kind: "accept", ownerMemberId: F_HANDY, attested: true, heals: true, proof: ECHTER },
  { deviceId: A_HANDY, role: "owner" }) === "member",
  "6a bei gebundener Gruppe ist die Rolle am Draht vollständig entwertet");
ok(mirrorRoleFor({ kind: "accept", ownerMemberId: F_HANDY, attested: true, heals: true, proof: ECHTER },
  { deviceId: F_HANDY, role: "member" }) === "owner",
  "6a Eigentümerin wird, wen der Nachweis benennt — auch wenn die Liste sie kleiner schreibt");
ok(mirrorRoleFor({ kind: "unbound" }, { deviceId: A_HANDY, role: "admin" }) === "member",
  "6b die tote Rolle `admin` kommt auch bei der alten Sorte nicht mehr in den Spiegel");

// Ein vor 1380 über den offenen Draht eingetragener `admin` wird beim Lesen eingeebnet.
store.set("aregoland_group_members", JSON.stringify({
  [ALT]: [
    { deviceId: F_HANDY, displayName: "Mama", role: "owner" },
    { deviceId: A_HANDY, displayName: "Lea", role: "admin" },
  ],
}));
ok(loadGroupMembers(ALT).find((m) => m.deviceId === A_HANDY)?.role === "member",
  "6b ein schon gespeicherter `admin` gilt nicht mehr");
ok(loadGroupMembers(ALT).find((m) => m.deviceId === F_HANDY)?.role === "owner",
  "6b die Gründerin verliert dabei nichts");

// Quelltext-Riegel: die zwei Stellen, an denen die Rolle aus dem Draht
// zurückkommen könnte. Sie sind rein rechnerisch nicht erreichbar (der
// Empfangs-Handler ist ein React-Hook), aber genau dort lag die Lücke — und
// eine Rückkehr wäre ein Einzeiler.
const handler = readFileSync(new URL("../src/app/hooks/use-p2p-handlers.ts", import.meta.url), "utf8");
ok(!/role:\s*evt\.member\.role/.test(handler),
  "6c `member_added` reicht keine Rolle aus dem Draht mehr durch");
ok(!/senderRole === 'admin'|senderRole === "admin"/.test(handler),
  "6d der Erlaubnis-Zweig `admin` ist weg");
ok(/const senderPrivileged = senderRole === 'owner';/.test(handler),
  "6d privilegiert ist im Kreis nur noch die Gründerin");

console.log(`\ngroup-founder-binding: ${pass} ok, ${fail} fehlgeschlagen`);
process.exit(fail === 0 ? 0 : 1);
