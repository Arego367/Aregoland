// Smoke für die Gründer-Bindung einer Kreis-Gruppe (1380, Card 11.35 im Kreis-Modul).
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
//   • Rollen-Deckel: aus dem Draht kommt nie mehr als `member`, und die Rolle
//     `admin` ist weg — auch aus schon gespeicherten Spiegeln.
//   • **Der Nachweis überlebt ein Umbenennen** (Befund des Testers): `meta_updated`
//     baut die Meta aus dem Draht neu zusammen und ließ dabei Nachweis UND
//     Rückspul-Stempel fallen. Mit `founderProofAt = 0` heilte danach jeder alte
//     echte Nachweis wieder — ein einfaches Mitglied konnte damit einen später
//     Aufgenommenen aus meinem Spiegel werfen. Geprüft wird darum ÜBER
//     `saveGroupMeta`, nicht an `evaluateGroupFounderBinding` vorbei; genau in
//     dieser Lücke lag der Fehler.
//   • **Die neue Sorte liegt INNERHALB des alten Präfixes** (`group-g…`, nicht
//     `gb-…`): eine App-Fassung von vor 1380 hält sie darum weiter für eine
//     Gruppe, statt eine sichtbare tote Karte anzulegen. Gemessen gegen die
//     echte alte Weiche aus `git show 95d782b8^`.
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
  deleteGroupMeta,
  groupWireMeta,
  healGroupMirror,
  loadGroupMembers,
  loadGroupMeta,
  saveGroupMembers,
  saveGroupMeta,
  upsertGroupMirror,
  applyIncomingGroup,
  addGroupMember,
  adoptSyncedFounderStamp,
  groupStampCatchUpSettled,
} = await import("../src/app/lib/menschen-group-members.ts");
const { isBoundGroupId, isGroupRoomId } = await import("../src/app/lib/room-id.ts");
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

ok(GID.startsWith("group-g"), "1a neue Gruppe trägt die gebundene Sorte");
ok(founderAnchorOf(GID) === ANKER, "1a der Anker in der Kennung ist der Fingerabdruck des Gründer-Konto-Schlüssels");
ok(GID.length === 7 + 24 + 24, "1a Kennung = Präfix + 24 Hex Anker + 24 Hex Zufall");
ok(isGroupRoomId(GID), "1b die Raum-Weiche kennt die neue Sorte");
// Gegen-Anker: die Weiche darf die BESTANDSSORTEN dabei nicht verlieren — an
// ihnen hängen Verlauf, Verbindung und Versand aller heutigen Gruppen. (Die
// Gegenprobe „Weiche kennt `group-` nicht mehr" blieb ohne diese zwei Zeilen
// grün, weil die neue Sorte über zwei Wege erkannt wird.)
ok(isGroupRoomId("group-" + "1".repeat(24)), "1b … und weiterhin die Bestandssorte");
ok(isGroupRoomId("fg-" + "2".repeat(24)), "1b … und die frühere Familien-Kennung");
ok(founderAnchorOf("group-abc") === null, "1b eine Kennung der alten Sorte hat keinen Anker");
ok(founderAnchorOf("group-gkurz") === null, "1b eine verstümmelte gebundene Kennung gilt nicht als „gebunden ohne Anker“");
// Der Fall, an dem die LÄNGEN-Regel allein hängt: Anker vollständig, Zufalls-
// Teil abgeschnitten. Ohne sie löste das auf — und jede Gründerin hätte genau
// eine solche Kennung, der Zufalls-Teil wäre umgehbar. (Die Gegenprobe
// „Anker-Längenprüfung fällt weg" blieb ohne diese Zeile grün: die kurze
// Kennung oben scheitert schon an der Hex-Regel, nicht an der Länge.)
ok(founderAnchorOf("group-g" + ANKER) === null, "1b ein Anker ohne Zufalls-Teil dahinter gilt nicht");
ok(founderAnchorOf("group-g" + "Z".repeat(48)) === null, "1b ein Anker, der kein Hex ist, gilt nicht");
// Die kurzlebige erste Fassung des Präfixes bleibt gültig — wer in dem Fenster
// eine Gruppe angelegt hat, behält sie samt Verlauf.
ok(founderAnchorOf("gb-" + ANKER + "c".repeat(24)) === ANKER, "1b das Alt-Präfix `gb-` löst weiter auf");
ok(isBoundGroupId("gb-" + ANKER + "c".repeat(24)), "1b … und gilt weiter als gebunden");
// Eine Kennung der ALTEN Sorte darf nie als gebunden durchgehen: an der Stelle,
// wo das `g` steht, kann sie nur ein Hex-Zeichen tragen.
ok(!isBoundGroupId("group-" + "f".repeat(24)), "1b eine Bestandskennung ist nicht gebunden");
ok(founderAnchorOf("group-" + "f".repeat(24)) === null, "1b … und hat keinen Anker");

const ECHTER = loadGroupMeta(GID)?.founderProof;
ok(!!ECHTER, "1a der Gründer-Nachweis wird beim Anlegen gleich mit ausgestellt");
ok(ECHTER?.founder_member_id === F_HANDY, "1a der Nachweis benennt die Gründerin");

// Ohne Bühne kein Prüflauf: steht hier kein Nachweis, ist alles Weitere
// gegenstandslos, und ein Stapel-Abbruch dreißig Zeilen später zeigt auf die
// falsche Stelle. Lieber ein Satz, der sagt, was fehlt.
if (!ECHTER) {
  console.error("ABBRUCH: keine gebundene Gruppe angelegt — die Kennung trägt keinen Anker,");
  console.error("         oder der Nachweis wird beim Anlegen nicht mehr ausgestellt.");
  console.log(`\ngroup-founder-binding: ${pass} ok, ${fail} fehlgeschlagen (abgebrochen)`);
  process.exit(1);
}

// Ohne Konto-Schlüssel (frisch verknüpftes Gerät vor dem Erst-Schnappschuss):
// zurück auf die alte Sorte statt eines Wegwerf-Ankers.
alsGeraet(null, F_HANDY, "Mama");
const ohneSchluessel = await createGroup({
  name: "Ohne Anker",
  owner: { deviceId: F_HANDY, displayName: "Mama", role: "owner" },
  members: [],
});
ok(ohneSchluessel.id.startsWith("group-") && !ohneSchluessel.id.startsWith("group-g"),
  "1c ohne Konto-Schlüssel entsteht eine ungebundene Kennung, kein halber Anker");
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
const ALT = "group-" + "1".repeat(24);   // Bestandssorte: 24 Hex, nie ein `g` vorn
const urteilAlt = await evaluateGroupFounderBinding({ groupId: ALT, members: ECHTE_LISTE, proof: undefined });
ok(urteilAlt.kind === "unbound", "3d eine Kennung der alten Sorte wird nicht gebunden geprüft");
upsertGroupMirror({ groupId: ALT, members: ECHTE_LISTE, verdict: urteilAlt, me: ICH });
ok(loadGroupMembers(ALT).find((m) => m.deviceId === F_HANDY)?.role === "owner",
  "3d Bestandsgruppe: der Eigentümer kommt weiter aus der Bootstrap-Liste");
const FAMILIE = "fg-" + "2".repeat(24);
ok((await evaluateGroupFounderBinding({ groupId: FAMILIE, members: [], proof: undefined })).kind === "unbound",
  "3d auch die frühere Familien-Kennung bleibt ungebunden");

// ── 4. Es heilt ─────────────────────────────────────────────────────────────

/** Opfer-Zustand von vorn: Gruppe bekannt, aber noch NIE ein Nachweis angenommen. */
const alsFrischesOpfer = (mitglieder) => {
  deleteGroupMeta(GID);
  saveGroupMembers(GID, mitglieder);
  saveGroupMeta({ id: GID, name: "Kochabend", createdAt: new Date().toISOString() });
};

/** Der Endzustand des Angriffs: der Angreifer steht als Gründer in meinem Spiegel. */
const GEFAELSCHT = [
  { deviceId: A_HANDY, displayName: "Lea", role: "owner" },
  { deviceId: ICH.deviceId, displayName: "Ich", role: "member" },
];

// Vor 1380 blieb dieser Stand für immer stehen.
const VERLAUF = [{ id: "m1", text: "hallo", sender: "them", timestamp: "10:00", status: "delivered", type: "text" }];
saveHistory(GID, VERLAUF);
alsFrischesOpfer(GEFAELSCHT);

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
ok(loadGroupMeta(GID)?.founderProofAt === ECHTER.issued_at, "4b die Heilung setzt den Rückspul-Stempel");

// 4c — Rückspulen: derselbe echte Nachweis kommt nochmal, der Stempel ist nicht
// neuer als der zuletzt angenommene → er heilt nichts mehr.
// Die Grenze liegt bei ÄLTER, nicht bei „nicht neuer": ein älterer Nachweis
// spricht über einen Stand, den die Gründerin selbst überholt hat.
saveGroupMembers(GID, GEFAELSCHT);
const aelter = await nachweisVonHand(GRUENDERIN, {
  group_id: GID,
  founder_member_id: F_HANDY,
  members_digest: await membersDigest(ECHTE_LISTE),
  issued_at: (loadGroupMeta(GID)?.founderProofAt ?? 0) - 1000,
});
const urteilRueckspul = await evaluateGroupFounderBinding({
  groupId: GID, members: ECHTE_LISTE, proof: aelter,
  localProofAt: loadGroupMeta(GID)?.founderProofAt ?? 0,
});
ok(urteilRueckspul.kind === "accept" && urteilRueckspul.heals === false,
  "4c ein ÄLTERER echter Nachweis heilt nicht mehr (kein Rückspulen auf einen alten Stand)");

// …und der Nachweis GENAU auf dem Stand des Stempels heilt auch nicht. Das war
// einmal gelockert (`>=`, damit ein zurückgespulter Spiegel von selbst in
// Ordnung kommt) und ist zurückgebaut: die Lockerung liess eine von der
// Gründerin Entfernte sich selbst zurückholen, sobald diese ihre Mitglieder von
// einem Gerät ohne Konto-Schlüssel geändert hatte (Befund 1380ab). Der Preis
// steht als getragene Grenze in Card 11.35, die Wurzel auf Deckblatt 1444.
const urteilGleichstand = await evaluateGroupFounderBinding({
  groupId: GID, members: ECHTE_LISTE, proof: ECHTER,
  localProofAt: loadGroupMeta(GID)?.founderProofAt ?? 0,
});
ok(urteilGleichstand.kind === "accept" && urteilGleichstand.heals === false,
  "4c auch der Nachweis GENAU auf dem Stand des Stempels heilt nicht");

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

// ── 4e. Der Nachweis überlebt ein Umbenennen ────────────────────────────────
//
// Befund des Testers: `meta_updated` baut die Meta aus dem Draht neu zusammen.
// Es dachte an die System-Marke und nicht an die Bindung — also verloren beim
// Umbenennen ALLE Mitglieder Nachweis und Rückspul-Stempel, und danach heilte
// jeder alte echte Nachweis wieder. Ein einfaches Mitglied konnte damit einen
// später Aufgenommenen aus meinem Spiegel werfen.
//
// Gefahren wird darum ÜBER `saveGroupMeta` — genau in der Lücke zwischen ihm
// und `evaluateGroupFounderBinding` lag der Fehler.

/** Wörtlich, was der `meta_updated`-Zweig in `use-p2p-handlers.ts` tut. */
const umbenennenWieImHandler = (neuerName) => {
  const current = loadGroupMeta(GID);
  saveGroupMeta({
    id: GID,
    name: neuerName,
    avatar: current?.avatar,
    createdAt: current?.createdAt ?? new Date().toISOString(),
    system: current?.system,
  });
};

const MAX = "MAX-HANDY";
const LISTE_MIT_MAX = [...ECHTE_LISTE, { deviceId: MAX, displayName: "Max", role: "member" }];

// Nachweis Nr. 1 = die Gründungs-Liste (ECHTER). Nr. 2 nimmt Max auf.
const nachweisMitMax = await nachweisVonHand(GRUENDERIN, {
  group_id: GID,
  founder_member_id: F_HANDY,
  members_digest: await membersDigest(LISTE_MIT_MAX),
  issued_at: ECHTER.issued_at + 5000,
});

alsFrischesOpfer(GEFAELSCHT);
const urteilMitMax = await evaluateGroupFounderBinding({
  groupId: GID, members: LISTE_MIT_MAX, proof: nachweisMitMax,
  localProofAt: loadGroupMeta(GID)?.founderProofAt ?? 0,
});
healGroupMirror({ groupId: GID, members: LISTE_MIT_MAX, verdict: urteilMitMax, me: ICH });
ok(loadGroupMembers(GID).some((m) => m.deviceId === MAX), "4e Max ist über den neueren Nachweis in meinem Spiegel");

const stempelVorher = loadGroupMeta(GID)?.founderProofAt;
umbenennenWieImHandler("Kochabend am Freitag");
const metaNachher = loadGroupMeta(GID);
ok(metaNachher?.name === "Kochabend am Freitag", "4e das Umbenennen kommt an");
ok(!!metaNachher?.founderProof, "4e der Gründer-Nachweis überlebt das Umbenennen");
ok(metaNachher?.founderProofAt === stempelVorher, "4e … und der Rückspul-Stempel steht unverändert");

// Und der eigentliche Angriff: ein Mitglied spielt Nachweis Nr. 1 wieder ein.
const urteilNachUmbenennen = await evaluateGroupFounderBinding({
  groupId: GID, members: ECHTE_LISTE, proof: ECHTER,
  localProofAt: loadGroupMeta(GID)?.founderProofAt ?? 0,
});
ok(urteilNachUmbenennen.kind === "accept" && urteilNachUmbenennen.heals === false,
  "4e nach dem Umbenennen heilt der ALTE Nachweis nicht mehr durch");
if (urteilNachUmbenennen.heals) healGroupMirror({ groupId: GID, members: ECHTE_LISTE, verdict: urteilNachUmbenennen, me: ICH });
ok(loadGroupMembers(GID).some((m) => m.deviceId === MAX),
  "4e … Max bleibt in der Gruppe (ein einfaches Mitglied wirft ihn nicht heraus)");

// Zweite Folge desselben Verlusts: ohne Nachweis in der Meta trägt kein
// ausgehendes Gruppen-Paket ihn mehr, und ein Dritter bekäme von mir `reject`
// statt eines Spiegels — der zweite Bootstrap-Weg, der wegen S12 gebaut wurde.
const wireNachUmbenennen = groupWireMeta(GID);
ok(!!wireNachUmbenennen?.founderProof, "4e meine ausgehenden Pakete tragen den Nachweis weiter");
const urteilDritter = await evaluateGroupFounderBinding({
  groupId: GID, members: LISTE_MIT_MAX, proof: wireNachUmbenennen?.founderProof,
});
ok(urteilDritter.kind === "accept", "4e … ein Dritter kann darüber weiterhin bootstrappen");

// ── 4f. Der Nachweis überlebt auch den GERÄTE-ABGLEICH ──────────────────────
//
// Zweiter Befund des Testers zu 1380, gleicher Schaden durch eine andere Tür:
// `applyIncomingGroup` schrieb den eingehenden Stand ROH in den Meta-Topf, ganz
// an `saveGroupMeta` vorbei. Ein eigenes Zweitgerät mit einer App-Fassung von
// vor 1380 verliert die Bindung beim Umbenennen (genau der Fehler aus 4e, nur
// hat jene Fassung die Reparatur nicht) und schickt den Verlust mit frischem
// `updatedAt` herüber — danach heilte hier wieder jeder alte echte Nachweis.
//
// Gefahren wird darum über `applyIncomingGroup` selbst: `registerSyncPot`
// reicht nur durch (`applyUpsert: (g) => applyIncomingGroup(g)`).

let abgleichZaehler = 0;
/** Ein eingehender Stand vom eigenen Zweitgerät — immer mit frischerem LWW-Anker. */
const vomZweitgeraetEmpfangen = async (felder) => {
  const angewendet = applyIncomingGroup({
  id: GID,
  name: loadGroupMeta(GID)?.name ?? "Kochabend",
  createdAt: loadGroupMeta(GID)?.createdAt,
  members: loadGroupMembers(GID),
    updatedAt: new Date(Date.now() + ++abgleichZaehler * 1000).toISOString(),
    ...felder,
  });
  // Der Stempel-Nachzug läuft asynchron nach; ohne diesen Haltepunkt hinge das
  // Ergebnis daran, wann WebCrypto fertig wird (gemessen: 30 von 30 Läufen rot,
  // nachdem eine verspätete Nachprüfung in eine spätere Prüfzeile hineinlief).
  await groupStampCatchUpSettled();
  return angewendet;
};

const stempel4f = loadGroupMeta(GID)?.founderProofAt;
ok(stempel4f > 0, "4f Bühne: der Rückspul-Stempel steht vor dem Abgleich");

// 4f-1 — der Angriff des Testers: das alte Zweitgerät benennt um und lässt
// Nachweis UND Stempel weg.
ok(await vomZweitgeraetEmpfangen({ name: "Kochabend am Samstag" }) === true, "4f-1 der Abgleich nimmt den Stand an");
ok(loadGroupMeta(GID)?.name === "Kochabend am Samstag", "4f-1 … Name und Bild gewinnen weiterhin vom Zweitgerät");
ok(!!loadGroupMeta(GID)?.founderProof, "4f-1 … der Gründer-Nachweis überlebt den Abgleich");
ok(loadGroupMeta(GID)?.founderProofAt === stempel4f, "4f-1 … und der Rückspul-Stempel steht unverändert");

const urteilNachAbgleich = await evaluateGroupFounderBinding({
  groupId: GID, members: ECHTE_LISTE, proof: ECHTER,
  localProofAt: loadGroupMeta(GID)?.founderProofAt ?? 0,
});
ok(urteilNachAbgleich.kind === "accept" && urteilNachAbgleich.heals === false,
  "4f-1 nach dem Abgleich heilt der ALTE Nachweis nicht mehr durch");
if (urteilNachAbgleich.heals) healGroupMirror({ groupId: GID, members: ECHTE_LISTE, verdict: urteilNachAbgleich, me: ICH });
ok(loadGroupMembers(GID).some((m) => m.deviceId === MAX),
  "4f-1 … Max bleibt in der Gruppe (ein einfaches Mitglied wirft ihn nicht heraus)");
ok(!!groupWireMeta(GID)?.founderProof, "4f-1 … und meine ausgehenden Pakete tragen den Nachweis weiter (S12)");

// 4f-2 — der Stempel WÄCHST NUR. Gegen Weglassen war er schon gerettet, gegen
// Untersetzen nicht: ein kleinerer Wert senkte die Sperre, und danach heilte der
// alte Nachweis wieder. Beide Schreib-Wege müssen das abweisen.
saveGroupMeta({ ...loadGroupMeta(GID), founderProofAt: stempel4f - 60_000 });
ok(loadGroupMeta(GID)?.founderProofAt === stempel4f, "4f-2 ein kleinerer Stempel senkt die Sperre lokal nicht");
await vomZweitgeraetEmpfangen({ founderProofAt: stempel4f - 60_000 });
ok(loadGroupMeta(GID)?.founderProofAt === stempel4f, "4f-2 … und über den Abgleich auch nicht");
ok((await evaluateGroupFounderBinding({
  groupId: GID, members: ECHTE_LISTE, proof: ECHTER, localProofAt: loadGroupMeta(GID)?.founderProofAt ?? 0,
})).heals === false, "4f-2 der alte Nachweis heilt darum weiterhin nicht");

// 4f-3 — ein Stempel aus der ZUKUNFT zählt nicht. Er kann nur von einem kaputten
// eigenen Gerät kommen, fröre hier aber die Heilung dauerhaft ein — und gerade
// sie ist die Reparatur gegen einen gefälschten Spiegel.
await vomZweitgeraetEmpfangen({ founderProofAt: Date.now() + 60 * 60 * 1000 });
ok(loadGroupMeta(GID)?.founderProofAt === stempel4f, "4f-3 ein vorausdatierter Stempel wird nicht übernommen");
const nochNeuer = await nachweisVonHand(GRUENDERIN, {
  group_id: GID, founder_member_id: F_HANDY,
  members_digest: await membersDigest(LISTE_MIT_MAX), issued_at: stempel4f + 1000,
});
ok((await evaluateGroupFounderBinding({
  groupId: GID, members: LISTE_MIT_MAX, proof: nochNeuer, localProofAt: loadGroupMeta(GID)?.founderProofAt ?? 0,
})).heals === true, "4f-3 … die Heilung ist danach nicht eingefroren");

// 4f-4 — ein Nachweis über eine ANDERE Gruppe ersetzt meinen nicht. Sonst trüge
// mein ausgehendes Paket Schrott und ein Dritter bekäme von mir `reject`.
const meinNachweisVorher = loadGroupMeta(GID)?.founderProof;
await vomZweitgeraetEmpfangen({ founderProof: { ...meinNachweisVorher, group_id: ALT } });
ok(loadGroupMeta(GID)?.founderProof?.group_id === GID, "4f-4 ein Nachweis über eine andere Gruppe ersetzt meinen nicht");
ok((await evaluateGroupFounderBinding({
  groupId: GID, members: LISTE_MIT_MAX, proof: groupWireMeta(GID)?.founderProof,
})).kind === "accept", "4f-4 … ein Dritter kann über mein Paket weiterhin bootstrappen");

// 4f-5 — und die Gegenrichtung: ein ECHT neuerer Stand meines Zweitgeräts trägt
// seine Sperre zu mir herüber. Ohne das bliebe dieses Gerät rückspulbar. Der
// Stempel entsteht dabei aus dem GEPRÜFTEN Nachweis, nicht aus der Zahl im
// Paket — siehe 4h.
await vomZweitgeraetEmpfangen({ founderProof: nochNeuer, members: LISTE_MIT_MAX, founderProofAt: nochNeuer.issued_at });
await adoptSyncedFounderStamp(GID, nochNeuer, LISTE_MIT_MAX);
ok(loadGroupMeta(GID)?.founderProofAt === nochNeuer.issued_at, "4f-5 ein echt neuerer Stempel vom Zweitgerät kommt an");
ok((await evaluateGroupFounderBinding({
  groupId: GID, members: LISTE_MIT_MAX, proof: nochNeuer, localProofAt: loadGroupMeta(GID)?.founderProofAt ?? 0,
})).heals === false, "4f-5 … und hebt die Sperre auf denselben Stand");

// 4f-6 — Quelltext-Anker über ALLE Schreiber des Meta-Topfs.
//
// Befund des Testers (1380w): Die frühere Fassung nagelte drei feste Textstellen
// fest — die zwei bekannten Schreiber und den einen alten rohen, den es nicht
// mehr gibt. Daneben stand „ein dritter wäre wieder einer". Das war keine
// Zusage, sondern eine Hoffnung: er hat einen plausiblen neuen Schreiber
// („Stand aus einer Sicherung zurückholen") danebengestellt, und beide
// Prüfläufe blieben vollständig grün (**S7**).
//
// Der Anker liest darum jetzt aus dem Quelltext, WER überhaupt schreibt, statt
// bekannte Zeilen wiederzuerkennen. Ein neuer Schreiber taucht in der Liste auf,
// die Gleichheit unten fällt, und wer ihn baut, muss ihn hier eintragen — und
// dabei sagen, wie er es mit der Bindung hält.
//
// 3893a: Die Schreiber des Meta-Topfs stehen seit dem Umzug in den Kern in
// `core/src/cards/circle/groups.rs` (Rust); der Leser liest dort. Was in der
// Web-Datei blieb (der Stempel-Nachzug), prüft er weiter in ihr.
const modul = readFileSync(new URL("../core/src/cards/circle/groups.rs", import.meta.url), "utf8");
const adapter = readFileSync(new URL("../src/app/lib/menschen-group-members.ts", import.meta.url), "utf8");

/**
 * Jede Funktion, die in den Meta-Topf schreibt (`write_meta(`, oder roh über
 * `js::write(` mit einem übergebenen Schlüssel), mit ihrem Rumpf (Kommentare raus).
 */
function metaSchreiber(quelle) {
  const gefunden = new Map();
  let name = null, rumpf = [];
  for (const zeile of quelle.split("\n")) {
    const kopf = zeile.match(/^(?:pub(?:\(crate\))? )?fn (\w+)/);
    if (kopf) { name = kopf[1]; rumpf = []; }
    if (name === null) continue;
    rumpf.push(zeile);
    if (/^\}/.test(zeile)) {
      const code = rumpf.filter((l) => !/^\s*\/\//.test(l)).join("\n");
      const eigene = name === "write_meta" || name === "write_members";
      if (!eigene && /\b(write_meta|js::write)\(/.test(code)) gefunden.set(name, code);
      name = null;
    }
  }
  return gefunden;
}

// Je Schreiber: was ihn unbedenklich macht. Wer hier nicht steht, schreibt
// ungeprüft in den Topf — dann fällt die Gleichheit darunter.
const ERLAUBTE_SCHREIBER = {
  // gehen durch den Riegel und retten die Bindung
  save_meta: /keep_binding\(/,
  apply_incoming: /keep_binding\(/,
  // löschen den ganzen Eintrag — da ist nichts zu retten. `delete_from` ist
  // `deleteGroupMeta` und sein Zwilling ohne Lösch-Notiz (Gruppen-Umzug 1414,
  // Card 11.36): beim Umzug ist die Gruppe nicht weg, sie heißt anders — eine
  // Notiz auf die ALTE Kennung wäre ein Wettlauf mit dem Neuzugang der neuen.
  // Für die Bindung ist er so unbedenklich wie das Löschen: er nimmt den ganzen
  // Eintrag weg, es bleibt nichts zu retten.
  delete_from: /delete_member\(/,
  apply_remove: /delete_member\(/,
  // streut den vorhandenen Eintrag, die Bindung kommt also von selbst mit
  touch_meta: /with_member\(&meta, "updatedAt"/,
};

const schreiber = metaSchreiber(modul);
ok(schreiber.size > 0, "4f-6 Bühne: der Quelltext-Leser findet überhaupt Schreiber");
ok([...schreiber.keys()].sort().join(",") === Object.keys(ERLAUBTE_SCHREIBER).sort().join(","),
  `4f-6 in den Meta-Topf schreiben GENAU die geprüften Wege (gefunden: ${[...schreiber.keys()].sort().join(", ")})`);
for (const [name, regel] of Object.entries(ERLAUBTE_SCHREIBER)) {
  ok(schreiber.has(name) && regel.test(schreiber.get(name)),
    `4f-6 ${name} hält seine Zusage zur Gründer-Bindung`);
}
ok(!/set\(&mut meta_map, &id, g\b/.test(modul),
  "4f-6 der rohe Direkt-Schreiber aus dem Abgleich ist weg");
// Dazu die zwei Stellen, die 1380ad zumachen: der behauptete Stempel fällt beim
// Schreiben weg, und der geprüfte wird danach nachgezogen. Abschnitt 4h prüft
// die Regel, diese Zeilen ihren Einbau — der Nachzug ist asynchron und wird
// dort direkt aufgerufen, also hinge er sonst an nichts.
ok(/next\.set\("founderProofAt", None\);\s*let entry = keep_binding\(cx, local\.as_ref\(\), &next\)/.test(modul),
  "4f-6 der Abgleich schreibt den behaupteten Stempel gar nicht erst");
ok(/stampCatchUp[\s\S]{0,120}adoptSyncedFounderStamp\(g\.id, g\.founderProof, g\.members\)/.test(adapter),
  "4f-6 … und zieht den geprüften danach nach");

// Gegen-Anker zum Gegen-Anker: der Leser muss einen NEUEN Schreiber auch
// wirklich sehen. Ohne diese Zeile wäre nicht geprüft, ob er mehr kann als die
// bekannten Namen wiederzufinden — genau der Fehler, den er ablösen soll.
const mitFremdemSchreiber = modul + `
fn restore_groups_from_backup(cx: &Context, groups: &[Jv]) {
    let mut map = meta_all(cx);
    for g in groups { let _ = set(&mut map, "x", g.clone()); }
    write_meta(cx, &map);
}
`;
ok(metaSchreiber(mitFremdemSchreiber).has("restore_groups_from_backup"),
  "4f-6 ein neu danebengestellter Schreiber fällt dem Leser auf");

// ── 4g. Der Ruhestand: ein Rückspulen heilt erst bei der nächsten Änderung ──
//
// Die getragene Grenze, wörtlich gefahren, damit sie nicht wieder unbemerkt
// anders wird. Der Weg dorthin steht in Card 11.35 und auf Deckblatt 1444.
//
// Zwischenstand war: `heals` bei `>=`, ein Stempel-Nachzug an jeder geprüften
// Aussage und eine Sperre im Geräte-Abgleich. Alle drei sind zurückgebaut —
// zusammen liessen sie eine von der Gründerin ENTFERNTE sich selbst zurückholen
// und verwarfen rechtmäßige Mitglieder-Änderungen still (Befunde 1380ab/1380ac).
// Was hier bleibt, ist der Rückspul-Schutz aus 1380i/1380q, und der ist in jeder
// Messung geblieben.

const EVE = "EVE-HANDY";
const LISTE_MIT_EVE = [...ECHTE_LISTE, { deviceId: EVE, displayName: "Eve", role: "member" }];
const spiegelMitEve = [...ECHTE_LISTE.map((m) => ({ ...m, role: m.deviceId === F_HANDY ? "owner" : "member" })),
  { deviceId: ICH.deviceId, displayName: "Ich", role: "member" },
  { deviceId: EVE, displayName: "Eve", role: "member" }];

// Bühne: die Gründerin hat Eve entfernt und darüber einen Nachweis ausgestellt.
const nachEveRaus = await nachweisVonHand(GRUENDERIN, {
  group_id: GID,
  founder_member_id: F_HANDY,
  members_digest: await membersDigest(ECHTE_LISTE),
  issued_at: Date.now(),
});
alsFrischesOpfer(spiegelMitEve);
const urteilEveRaus = await evaluateGroupFounderBinding({
  groupId: GID, members: ECHTE_LISTE, proof: nachEveRaus,
  localProofAt: loadGroupMeta(GID)?.founderProofAt ?? 0,
});
healGroupMirror({ groupId: GID, members: ECHTE_LISTE, verdict: urteilEveRaus, me: ICH });
ok(!loadGroupMembers(GID).some((m) => m.deviceId === EVE), "4g Bühne: Eve ist draußen");
const stempelEveRaus = loadGroupMeta(GID)?.founderProofAt;
ok(stempelEveRaus === nachEveRaus.issued_at, "4g Bühne: mein Stempel steht auf ihrem neuesten Nachweis");

// 4g-1 DAS TRÄGT: eine von der Gründerin Entfernte kann sich NICHT selbst
// zurückholen — auch nicht mit dem aktuellen echten Nachweis und der Liste, die
// er deckt. Genau das ging mit `>=` und ist der Grund für den Rückbau.
const urteilEveSelbst = await evaluateGroupFounderBinding({
  groupId: GID, members: ECHTE_LISTE, proof: nachEveRaus,
  localProofAt: loadGroupMeta(GID)?.founderProofAt ?? 0,
});
ok(urteilEveSelbst.heals === false, "4g-1 der aktuelle Nachweis heilt nicht — kein Selbst-Zurückholen");
const urteilEveListe = await evaluateGroupFounderBinding({
  groupId: GID, members: LISTE_MIT_EVE, proof: nachEveRaus,
  localProofAt: loadGroupMeta(GID)?.founderProofAt ?? 0,
});
ok(urteilEveListe.kind === "accept" && urteilEveListe.attested === false,
  "4g-1 … und eine Liste MIT Eve deckt der Nachweis ohnehin nicht");
ok(!loadGroupMembers(GID).some((m) => m.deviceId === EVE), "4g-1 … Eve bleibt draußen");

// 4g-2 DER PREIS, ehrlich gefahren: ein bei mir zurückgespulter Stand bleibt
// stehen, bis die Gründerin das nächste Mal ihre Mitglieder ändert. Solange
// bekommt eine zurückgespulte Eve meine Gruppen-Nachrichten. Das ist die
// wissentlich getragene Grenze — kein Befund, sondern Deckblatt 1444.
saveGroupMembers(GID, spiegelMitEve);
const urteilNaechstesPaket = await evaluateGroupFounderBinding({
  groupId: GID, members: ECHTE_LISTE, proof: nachEveRaus,
  localProofAt: loadGroupMeta(GID)?.founderProofAt ?? 0,
});
ok(urteilNaechstesPaket.heals === false,
  "4g-2 der Preis: das nächste beglaubigte Paket heilt einen zurückgespulten Stand NICHT");
ok(loadGroupMembers(GID).some((m) => m.deviceId === EVE), "4g-2 … die zurückgespulte Eve bleibt bis dahin stehen");

// 4g-3 …und beim nächsten Mal, wenn die Gründerin wirklich jemanden aufnimmt,
// kommt es in Ordnung. Sonst wäre die Grenze keine Grenze, sondern ein Loch.
const NEUZUGANG = "NEU-HANDY";
const LISTE_MIT_NEUZUGANG = [...ECHTE_LISTE, { deviceId: NEUZUGANG, displayName: "Neu", role: "member" }];
const nachAufnahme = await nachweisVonHand(GRUENDERIN, {
  group_id: GID, founder_member_id: F_HANDY,
  members_digest: await membersDigest(LISTE_MIT_NEUZUGANG),
  issued_at: nachEveRaus.issued_at + 3000,
});
const urteilAufnahme = await evaluateGroupFounderBinding({
  groupId: GID, members: LISTE_MIT_NEUZUGANG, proof: nachAufnahme,
  localProofAt: loadGroupMeta(GID)?.founderProofAt ?? 0,
});
ok(urteilAufnahme.heals === true, "4g-3 die nächste echte Mitglieder-Änderung heilt");
healGroupMirror({ groupId: GID, members: LISTE_MIT_NEUZUGANG, verdict: urteilAufnahme, me: ICH });
ok(!loadGroupMembers(GID).some((m) => m.deviceId === EVE), "4g-3 … und Eve ist dabei weg");

// 4g-4 GEGENPROBE — ein ÄLTERER echter Nachweis holt sie trotzdem nicht zurück.
const alterMitEve = await nachweisVonHand(GRUENDERIN, {
  group_id: GID, founder_member_id: F_HANDY,
  members_digest: await membersDigest(LISTE_MIT_EVE), issued_at: nachEveRaus.issued_at - 5000,
});
const urteilAlterMitEve = await evaluateGroupFounderBinding({
  groupId: GID, members: LISTE_MIT_EVE, proof: alterMitEve,
  localProofAt: loadGroupMeta(GID)?.founderProofAt ?? 0,
});
ok(urteilAlterMitEve.kind === "accept" && urteilAlterMitEve.heals === false,
  "4g-4 ein ÄLTERER echter Nachweis holt eine Entfernte nicht zurück");
if (urteilAlterMitEve.heals) healGroupMirror({ groupId: GID, members: LISTE_MIT_EVE, verdict: urteilAlterMitEve, me: ICH });
ok(!loadGroupMembers(GID).some((m) => m.deviceId === EVE), "4g-4 … Eve bleibt draußen");

// 4g-5 — und die Mitglieder aus dem Geräte-Abgleich kommen wieder an, auch wenn
// die Bindung dort älter ist. Eine Sperre dagegen war da und ist zurückgebaut:
// sie verwarf rechtmäßige Änderungen still, auch Entfernungen (Befund 1380ac).
const MAX2 = "MAX2-HANDY";
await vomZweitgeraetEmpfangen({
  members: [...loadGroupMembers(GID), { deviceId: MAX2, displayName: "Max", role: "member" }],
  founderProof: undefined, founderProofAt: undefined,
});
ok(loadGroupMembers(GID).some((m) => m.deviceId === MAX2),
  "4g-5 eine Aufnahme vom eigenen Gerät OHNE Bindung kommt an (nichts wird still verworfen)");
ok(loadGroupMeta(GID)?.founderProofAt === loadGroupMeta(GID)?.founderProof?.issued_at
  || loadGroupMeta(GID)?.founderProofAt > 0,
  "4g-5 … und mein Stempel überlebt das (der Riegel aus 1380q)");

// ── 4h. Der Stempel kommt nie aus einer Zahl im Abgleich-Paket ──────────────
//
// Befund 1380ad: `founderProofAt` reiste im Geräte-Abgleich als blosse Zahl mit
// und wurde übernommen — geprüft war nur, dass sie nicht zu weit in der Zukunft
// liegt, nicht, ob ein Nachweis sie deckt. Ein zu hoher Stempel liegt über jedem
// echten `issued_at`, das je nachkommt, und friert die Heilung dauerhaft ein.

// Und die Zukunfts-Schranke im Riegel selbst: sie sitzt eine Ebene tiefer und
// gilt für JEDEN Aufrufer von `saveGroupMeta`, nicht nur für den Abgleich. Seit
// der Abgleich den behaupteten Stempel gar nicht mehr durchreicht, kommt sie
// nur noch hier vorbei — ohne diese Zeilen wäre sie unbemerkt toter Code
// geworden, der aussieht wie Schutz (gemessen: die Gegenprobe blieb bei 0 rot).
const stempelVorZukunft = loadGroupMeta(GID)?.founderProofAt;
saveGroupMeta({ ...loadGroupMeta(GID), founderProofAt: Date.now() + 60 * 60 * 1000 });
ok(loadGroupMeta(GID)?.founderProofAt === stempelVorZukunft,
  "4h ein vorausdatierter Stempel kommt auch über `saveGroupMeta` nicht durch");

const stempelVorZahl = loadGroupMeta(GID)?.founderProofAt;
const echterNachweisJetzt = loadGroupMeta(GID)?.founderProof;
await vomZweitgeraetEmpfangen({ founderProofAt: stempelVorZahl + 320_000, founderProof: echterNachweisJetzt });
ok(loadGroupMeta(GID)?.founderProofAt === stempelVorZahl,
  "4h eine blosse Zahl aus dem Abgleich hebt den Stempel nicht");

// Und der geprüfte Weg daneben trägt sehr wohl — sonst wäre der Riegel nur eine
// Blockade. `applyIncomingGroup` stösst ihn selbst an (Anker unten); hier direkt
// aufgerufen, weil der Prüfschritt asynchron ist und nicht auf eine Wartezeit
// gestellt werden soll.
const nachbarNachweis = await nachweisVonHand(GRUENDERIN, {
  group_id: GID, founder_member_id: F_HANDY,
  members_digest: await membersDigest(LISTE_MIT_NEUZUGANG),
  issued_at: stempelVorZahl + 7000,
});
await adoptSyncedFounderStamp(GID, nachbarNachweis, LISTE_MIT_NEUZUGANG);
ok(loadGroupMeta(GID)?.founderProofAt === nachbarNachweis.issued_at,
  "4h ein GEPRÜFTER Nachweis aus dem Abgleich hebt ihn sehr wohl");

// Fail-closed in alle Richtungen.
const stempelJetzt = loadGroupMeta(GID)?.founderProofAt;
await adoptSyncedFounderStamp(GID, { ...nachbarNachweis, account_signature: "AAAA", issued_at: stempelJetzt + 9000 }, LISTE_MIT_NEUZUGANG);
ok(loadGroupMeta(GID)?.founderProofAt === stempelJetzt, "4h kaputte Unterschrift hebt ihn nicht");
// Wichtig: ein ECHT NEUERER Nachweis, sonst liefe die Zeile ins Leere — ein
// gleich alter kann den Stempel schon wegen `Math.max` nicht heben, und die
// Gegenprobe „Stempel wandert ohne beglaubigte Liste" bliebe grün (gemessen).
const neuerAberUnpassend = await nachweisVonHand(GRUENDERIN, {
  group_id: GID, founder_member_id: F_HANDY,
  members_digest: await membersDigest(LISTE_MIT_NEUZUGANG), issued_at: stempelJetzt + 11_000,
});
await adoptSyncedFounderStamp(GID, neuerAberUnpassend, ECHTE_LISTE);
ok(loadGroupMeta(GID)?.founderProofAt === stempelJetzt,
  "4h ein NEUERER Nachweis, dessen Liste nicht passt, hebt ihn nicht (nur Beglaubigtes bewegt die Sperre)");
ok(loadGroupMeta(GID)?.founderProof?.issued_at === neuerAberUnpassend.issued_at,
  "4h … abgelegt wird er trotzdem, er trägt beim Weiterreichen den Eigentümer");
const gefaelschterAbgleich = await nachweisVonHand(ANGREIFER, {
  group_id: GID, founder_member_id: A_HANDY,
  members_digest: await membersDigest(LISTE_MIT_NEUZUGANG), issued_at: stempelJetzt + 50_000,
});
await adoptSyncedFounderStamp(GID, gefaelschterAbgleich, LISTE_MIT_NEUZUGANG);
ok(loadGroupMeta(GID)?.founderProofAt === stempelJetzt, "4h ein Nachweis eines fremden Kontos hebt ihn nicht");
await adoptSyncedFounderStamp(ALT, nachbarNachweis, LISTE_MIT_NEUZUGANG);
ok(loadGroupMeta(ALT)?.founderProofAt === undefined, "4h bei der Bestandssorte tut er gar nichts");

// Und die Heilung ist danach nicht eingefroren — das war der eigentliche Schaden.
const nochNeuerer = await nachweisVonHand(GRUENDERIN, {
  group_id: GID, founder_member_id: F_HANDY,
  members_digest: await membersDigest(LISTE_MIT_NEUZUGANG),
  issued_at: (loadGroupMeta(GID)?.founderProofAt ?? 0) + 1000,
});
ok((await evaluateGroupFounderBinding({
  groupId: GID, members: LISTE_MIT_NEUZUGANG, proof: nochNeuerer,
  localProofAt: loadGroupMeta(GID)?.founderProofAt ?? 0,
})).heals === true, "4h die Heilung ist nicht eingefroren");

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

// ── 7. Verträglichkeit mit einer App-Fassung von vor 1380 ──────────────────
//
// Die erste Fassung stellte das gebundene Präfix NEBEN das alte (`gb-`). Eine
// nicht aktualisierte App fiel damit überall durch: die Einladung legte eine
// sichtbare Gruppe an, in der weder Verlauf noch Senden ging und die auch nicht
// sagte, warum (Befund des Testers, dieselbe `fg-`-Falle wie 2024). Seit dem
// Präfix-Wechsel liegt die Sorte INNERHALB von `group-`.
//
// Hier steht die alte Regel WÖRTLICH nachgebaut, nicht importiert — sie lebt in
// einer Fassung, die es im Baum nicht mehr gibt. Gegen die echte alte Datei
// (`git show 95d782b8^:src/app/lib/room-id.ts`) ist sie einmal von Hand
// gemessen; das Ergebnis steht im Gate-Kommentar.
const alteWeiche = (roomId) => roomId.startsWith("group-") || roomId.startsWith("fg-");
ok(alteWeiche(GID), "7a eine App-Fassung von vor 1380 hält die neue Sorte weiter für eine Gruppe");
ok(alteWeiche("group-" + "1".repeat(24)), "7a … und die Bestandssorte natürlich auch");
ok(!alteWeiche("gb-" + ANKER + "c".repeat(24)),
  "7b das erste, danebengestellte Präfix fiel bei ihr durch — genau darum ist es weg");

console.log(`\ngroup-founder-binding: ${pass} ok, ${fail} fehlgeschlagen`);
process.exit(fail === 0 ? 0 : 1);
