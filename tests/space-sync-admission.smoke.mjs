// ROSTER AUS FREMDER HAND (1536) — was in einen Hausstand HEREIN darf.
//
// DER BEFUND (gemessen, 1536 Schritt C, echte Browser-Geräte): Ein ankommender
// `space_sync` wurde angewendet, ohne dass irgendwo gefragt wurde, ob der
// Absender überhaupt zu diesem Haus gehört. Der Umschlag beglaubigt zwar, WER
// sendet — die Kennung wurde aber eine Zeile vor dem Merge fallen gelassen
// (`use-inbox-listener.ts`, `space_sync_enc` → `space_sync`), und geglaubt wurde
// dem Rumpf (**S17**). Ein Fremder mit einer EINSEITIGEN libsignal-Leitung
// schrieb sich als `guest` in den Roster des Ziels; ab da beantwortete
// `isSpaceMemberDevice` — die Frage, an der 1274 alles aufhängt — für ihn mit Ja,
// und er bekam beim Anklopfen 29 Felder statt der Gast-Antwort: Klarname der
// Lehrkraft, Bus-Ankunft 07:12, Kind-Kennung, Ferien-Titel, Erbfolge (R1/R2).
//
// ZWEITE WIRKUNG, größer als die erste: Ohne `removedMembers`-Feld läuft der
// Merge in den Alt-Sender-Pfad, der die Mitgliederliste ERSETZT. Eine einzige
// Nachricht warf den Gründer aus seinem eigenen Haus, hielt über den Neustart,
// und danach bekamen die echten Mitglieder nur noch die Gast-Antwort
// (28 → 19 Felder, Stundenplan weg).
//
// WARUM ES EIN NETZ BRAUCHT: Der Riegel ist eine EINGANGS-Prüfung an genau
// einer Stelle (`space-sync-admission.ts`), und ihm sieht man von außen nichts
// an — ein Sync, der abgewiesen wird, sieht beim Absender exakt aus wie einer,
// der ankommt (still, **S10**). Bricht er, bricht er lautlos in BEIDE
// Richtungen: zu offen (der Befund kommt zurück) oder zu dicht (kein Haus
// synct mehr, und DAS ist der teurere Fehler).
//
// Abgesichert (alles gegen die echten Funktionen gerechnet, echte WebCrypto,
// kein Browser und kein Netz):
//   ANGRIFFE — müssen abprallen:
//     • Fremder bei bekanntem Haus → `not-a-member`.
//     • KEIN beglaubigter Absender (der Klartext-Pfad des Servers) → `no-sender`,
//       und zwar auch dann, wenn der Rumpf eine Absender-Kennung BEHAUPTET: der
//       Riegel liest den Rumpf gar nicht.
//     • Fremder bei unbekanntem Haus, ohne eigenen Anker → `unknown-space`.
//     • Fremder mit selbst gebautem Geräte-Beweis, der mein Gerät nennt, aber
//       unter SEINEM Konto-Schlüssel → abgewiesen (billige Vorsortierung).
//     • Fremder mit MEINEM (öffentlichen, also abschreibbaren) Konto-Schlüssel,
//       aber ohne gültige Unterschrift → abgewiesen (die Krypto).
//     • Ein echter Beweis von mir, aber aus einem ANDEREN Haus (Replay) →
//       abgewiesen (die kanonische Form bindet `spaceId`).
//     • Ein echter Beweis meines Kontos, an ein anderes Mitglied gehängt →
//       abgewiesen (die Form bindet auch `memberId`).
//   GEGENPROBEN — müssen durchgehen (der teurere Fehler):
//     • Gründer und gewöhnliches Mitglied → `member`.
//     • Geschwister-Gerät eines Mitglieds (1221, `memberDevices` im LOKALEN
//       Roster) → `member`. Sonst prallte das eigene Zweitgerät ab.
//     • Gründer-Anker, wenn der Roster ihn gerade nicht führt → `founder-anchor`.
//     • ERSTBEZUG mit offener eigener Beitritts-Anfrage → `own-join-intent`.
//       Ohne diesen Fall käme niemand mehr in ein Haus hinein.
//     • ERSTBEZUG auf dem frisch verknüpften Zweitgerät: der Gründer schickt,
//       mein Gerät kennt das Haus nicht, und der geprüfte Geräte-Beweis MEINES
//       Kontos im Paket trägt es → `own-account-device`.
//   UND DER ALT-SENDER-PFAD (`mergeSpaceRoster`, zweite Wirkung):
//     • Ein Payload ohne `removedMembers` ersetzt weiter (sonst wäre jeder
//       Alt-Kick unwirksam) — aber Gründer und eigenes Gerät überleben.
//     • Ein echter Kick eines gewöhnlichen Mitglieds wirkt auf diesem Pfad
//       unverändert.
//
// GEGENPROBEN AM NETZ SELBST — jeder Mutant einzeln gesetzt und abgelesen,
// gemessen gegen origin/main 696cd32f. Dahinter steht, an WELCHEM Halt er
// stirbt: ein Mutant belegt nur die Zusicherungen bis dorthin, und zwei
// Mutanten am selben Halt lassen den Rest unbelegt.
//   • `senderDeviceId` gar nicht prüfen (immer durchlassen)   → 11 rot
//        (alle sieben Angriffe + Gründer-Anker + beide Erstbezüge + Deckel)
//   • Erstbezug bedingungslos durchlassen                     →  7 rot
//        (ab „unbekanntes Haus entsteht nicht")
//   • Roster-Prüfung bei bekanntem Haus ganz weg              →  3 rot
//        (Gründer / Mitglied / Geschwister-Gerät)
//   • nur die Mitglieds-ID vergleichen (1221-Auflösung weg)   →  1 rot
//        (Geschwister-Gerät — sonst prallte das eigene Zweitgerät ab)
//   • Gründer-Anker weg                                       →  1 rot
//   • `verifyMemberDevices` überspringen (Beweis roh glauben) →  4 rot
//        (abgeschriebener Schlüssel, spaceId-Replay, memberId-Replay, Deckel)
//   • Vorsortierung auf den Konto-Schlüssel weglassen         →  0 rot
//        (gewollt: die Krypto dahinter fängt es. Die Vorsortierung spart
//         Rechenzeit, sie ist KEIN Riegel — steht hier, damit niemand sie
//         für einen hält und sich darauf verlässt.)
//   • `guarded`-Rettung im Alt-Sender-Pfad ausbauen           →  2 rot
//        (Gründer + eigenes Gerät fliegen wieder aus dem Haus)
//   • Alt-Sender-Pfad vereinigt statt zu ersetzen             →  1 rot
//        (der Alt-Kick wird unwirksam)
//   • Alt-Sender-Pfad übernimmt den eingehenden Stand gar nicht → 2 rot
//   • ALLE Bezeichner durchgängig umbenennen (`admitSpaceSync`,
//     `MAX_OWN_DEVICE_PROOF_CHECKS`, die beiden Typen)         →  0 rot
//        (absichtlich grün: der Lauf hängt an der Zusicherung, nicht an Namen)
//
// EINE GRENZE, offen gesagt: Die `reason`-Werte („member", „own-account-device",
// …) werden hier hart verglichen — sie unterscheiden, WARUM etwas durchging,
// und ohne sie fiele die halbe Trennschärfe der Mutanten weg. Wer einen dieser
// Werte umbenennt, macht diesen Lauf rot, ohne dass etwas kaputt ist; sie sind
// damit Teil der Zusage dieses Moduls und keine beliebige Schreibweise.
//
// Läuft als:  npx tsx tests/space-sync-admission.smoke.mjs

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
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

const { admitSpaceSync, MAX_OWN_DEVICE_PROOF_CHECKS } =
  await import("../src/app/lib/space-sync-admission.ts");
const { mergeSpaceRoster } = await import("../src/app/lib/spaces-domain.ts");
const { deriveDeviceIdFromJwk, exportKeyPairAsJWK, generateIdentityKeyPair, signData } =
  await import("../src/app/auth/crypto.ts");

let failed = 0;
function ok(cond, msg) {
  if (cond) { console.log(`✓ ${msg}`); }
  else { failed++; console.error(`✗ ${msg}`); }
}

// ── Echte Konten bauen (dieselbe Kette wie space-member-devices.smoke.mjs) ───
const CERT_DOMAIN = "aregoland-account-key-cert:v1:";
const DEVICES_DOMAIN = "aregoland-space-member-devices:v2:";
const canonicalPub = (jwk) => JSON.stringify({ kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y });

async function makeAccount() {
  const device = await exportKeyPairAsJWK(await generateIdentityKeyPair());
  const account = await exportKeyPairAsJWK(await generateIdentityKeyPair());
  const deviceId = await deriveDeviceIdFromJwk(device.publicKeyJwk);
  const cert = await signData({ privateKeyJwk: device.privateKeyJwk }, CERT_DOMAIN + canonicalPub(account.publicKeyJwk));
  return { deviceId, device, account, cert };
}

/** Ein weiteres GERÄT desselben Kontos — mit eigener Unterschrift unter DEN Konto-Schlüssel. */
async function makeSibling(accountPublicJwk) {
  const device = await exportKeyPairAsJWK(await generateIdentityKeyPair());
  const deviceId = await deriveDeviceIdFromJwk(device.publicKeyJwk);
  const accountKeyCert = await signData(
    { privateKeyJwk: device.privateKeyJwk },
    CERT_DOMAIN + canonicalPub(accountPublicJwk),
  );
  return { deviceId, publicKeyJwk: device.publicKeyJwk, accountKeyCert, device };
}

/** Baut einen Geräte-Beweis genau so, wie `buildOwnMemberDevices` es tut. */
async function makeProof(acc, spaceId, memberId, devices, issuedAt) {
  const entries = [...devices]
    .map(d => ({ deviceId: d.deviceId, publicKeyJwk: d.publicKeyJwk, accountKeyCert: d.accountKeyCert }))
    .sort((a, b) => (a.deviceId < b.deviceId ? -1 : a.deviceId > b.deviceId ? 1 : 0));
  const canon = entries.map(d => ({
    id: d.deviceId,
    key: canonicalPub(d.publicKeyJwk),
    cert: d.accountKeyCert,
  }));
  const payload = DEVICES_DOMAIN + JSON.stringify({ spaceId, memberId, devices: canon, issuedAt });
  const sig = await signData({ privateKeyJwk: acc.account.privateKeyJwk }, payload);
  return {
    devices: entries,
    issuedAt,
    identityPublicKeyJwk: acc.device.publicKeyJwk,
    accountKeyJwk: acc.account.publicKeyJwk,
    accountKeyCert: acc.cert,
    sig,
  };
}

const SPACE = "haus-1536";
const OTHER_SPACE = "haus-nebenan";
const ISSUED = new Date(Date.now() - 60_000).toISOString();

const founderAcc = await makeAccount();
const FOUNDER = founderAcc.deviceId;
const memberAcc = await makeAccount();
const MEMBER = memberAcc.deviceId;
const memberTablet = await makeSibling(memberAcc.account.publicKeyJwk);
const MEMBER_TABLET = memberTablet.deviceId;
const strangerAcc = await makeAccount();
const STRANGER = strangerAcc.deviceId;

// ICH: Mitglied auf dem Handy, frisch verknüpftes Zweitgerät auf dem PC.
const meAcc = await makeAccount();
const ME = meAcc.deviceId;
const myPc = await makeSibling(meAcc.account.publicKeyJwk);
const MY_PC = myPc.deviceId;
const myProof = await makeProof(meAcc, SPACE, ME, [myPc], ISSUED);

const roster = [
  { deviceId: FOUNDER, role: "founder" },
  { deviceId: MEMBER, role: "member", memberDevices: await makeProof(memberAcc, SPACE, MEMBER, [memberTablet], ISSUED) },
  { deviceId: ME, role: "member", memberDevices: myProof },
];
const localSpace = { members: roster, founderId: FOUNDER };

// Der Regelfall spielt auf MEINEM Handy: das Haus ist bekannt.
const base = {
  spaceId: SPACE,
  myDeviceId: ME,
  myAccountKeyJwk: meAcc.account.publicKeyJwk,
  localSpace,
  incomingMembers: roster,
  hasOwnJoinIntent: false,
  now: Date.now(),
};

// ── 1. Angriffe ─────────────────────────────────────────────────────────────
let r = await admitSpaceSync({ ...base, senderDeviceId: STRANGER });
ok(r.ok === false && r.reason === "not-a-member",
   "der Fremde ändert einen bekannten Hausstand nicht");

// Der Klartext-Pfad: der Server stellt `{type:'space_sync', ...payload}` zu, es
// gibt gar keine Absender-Kennung — auch keine behauptete. Ein Riegel, der nur
// `encSender` prüft, ließe genau diese Tür offen.
r = await admitSpaceSync({
  ...base,
  senderDeviceId: "",
  // Der Rumpf BEHAUPTET, der Gründer zu sein. Der Riegel sieht ihn nie.
  incomingMembers: [...roster, { deviceId: FOUNDER, role: "founder", sender_device_id: FOUNDER }],
});
ok(r.ok === false && r.reason === "no-sender",
   "ohne beglaubigten Absender geht nichts durch — auch nicht mit Gründer-Behauptung im Rumpf");

r = await admitSpaceSync({ ...base, senderDeviceId: STRANGER, localSpace: undefined });
ok(r.ok === false && r.reason === "unknown-space",
   "ein unbekanntes Haus entsteht nicht auf Zuruf eines Fremden");

// Der Fremde baut einen formal gültigen Beweis, der MEIN Gerät nennt — aber
// unter SEINEM Konto-Schlüssel.
const fakeMe = { deviceId: MY_PC, publicKeyJwk: myPc.publicKeyJwk, accountKeyCert: myPc.accountKeyCert };
const strangerProof = await makeProof(strangerAcc, SPACE, STRANGER, [fakeMe], ISSUED);
r = await admitSpaceSync({
  ...base, myDeviceId: MY_PC, senderDeviceId: STRANGER, localSpace: undefined,
  incomingMembers: [{ deviceId: STRANGER, memberDevices: strangerProof }],
});
ok(r.ok === false && r.reason === "unknown-space",
   "ein Beweis unter fremdem Konto-Schlüssel trägt keinen Erstbezug");

// Und derselbe Beweis mit MEINEM (öffentlichen, also abschreibbaren)
// Konto-Schlüssel davorgeklebt — die Unterschrift stammt trotzdem von ihm.
r = await admitSpaceSync({
  ...base, myDeviceId: MY_PC, senderDeviceId: STRANGER, localSpace: undefined,
  incomingMembers: [{ deviceId: STRANGER, memberDevices: { ...strangerProof, accountKeyJwk: meAcc.account.publicKeyJwk } }],
});
ok(r.ok === false && r.reason === "unknown-space",
   "der abgeschriebene Konto-Schlüssel hilft nicht — die Unterschrift muss meine sein");

// Replay: mein ECHTER Beweis, aber aus einem anderen Haus.
const myProofOtherSpace = await makeProof(meAcc, OTHER_SPACE, ME, [myPc], ISSUED);
r = await admitSpaceSync({
  ...base, myDeviceId: MY_PC, senderDeviceId: STRANGER, localSpace: undefined,
  incomingMembers: [{ deviceId: ME, memberDevices: myProofOtherSpace }],
});
ok(r.ok === false && r.reason === "unknown-space",
   "ein echter Beweis aus einem ANDEREN Haus trägt hier nicht (spaceId gebunden)");

// …und derselbe echte Beweis an ein anderes Mitglied gehängt.
r = await admitSpaceSync({
  ...base, myDeviceId: MY_PC, senderDeviceId: STRANGER, localSpace: undefined,
  incomingMembers: [{ deviceId: MEMBER, memberDevices: myProof }],
});
ok(r.ok === false && r.reason === "unknown-space",
   "mein Beweis an einem fremden Mitglied trägt nicht (memberId gebunden)");

// ── 2. Gegenproben: der Regelweg muss durchgehen ────────────────────────────
r = await admitSpaceSync({ ...base, senderDeviceId: FOUNDER });
ok(r.ok === true && r.reason === "member", "der Gründer kommt durch");

r = await admitSpaceSync({ ...base, senderDeviceId: MEMBER });
ok(r.ok === true && r.reason === "member", "ein gewöhnliches Mitglied kommt durch");

r = await admitSpaceSync({ ...base, senderDeviceId: MEMBER_TABLET });
ok(r.ok === true && r.reason === "member",
   "das Geschwister-Gerät eines Mitglieds zählt als das Mitglied (1221)");

// Der Gründer-Anker daneben: der Roster führt ihn gerade nicht.
r = await admitSpaceSync({
  ...base, senderDeviceId: FOUNDER,
  localSpace: { members: roster.filter(m => m.deviceId !== FOUNDER), founderId: FOUNDER },
});
ok(r.ok === true && r.reason === "founder-anchor",
   "der lokal verankerte Gründer kommt auch durch, wenn der Roster ihn nicht führt");

// ── 3. Erstbezug ────────────────────────────────────────────────────────────
r = await admitSpaceSync({
  ...base, senderDeviceId: FOUNDER, localSpace: undefined, hasOwnJoinIntent: true, ownJoinFounderId: FOUNDER,
});
ok(r.ok === true && r.reason === "own-join-intent" && r.anchoredFounderId === FOUNDER,
   "wer selbst um Beitritt gebeten hat, bekommt seinen ersten Sync — vom gefragten Gründer, verankert");

// 2945: the join intent is bound to the founder that was asked. A stranger who
// knows the (directory-public) space id must not deliver the first sync and
// plant himself as founder.
r = await admitSpaceSync({
  ...base, senderDeviceId: STRANGER, localSpace: undefined, hasOwnJoinIntent: true, ownJoinFounderId: FOUNDER,
  incomingMembers: [{ deviceId: STRANGER, role: "founder" }],
});
ok(r.ok === false && r.reason === "unknown-space",
   "2945: a stranger's first sync is refused although a join intent is open");

// …an intent without a known founder (a child's wish with no server-held
// answer yet) anchors nothing.
r = await admitSpaceSync({
  ...base, senderDeviceId: FOUNDER, localSpace: undefined, hasOwnJoinIntent: true, ownJoinFounderId: "",
});
ok(r.ok === false, "2945: an intent without the asked founder carries no first sync");

// …but a sibling device of the asked founder, proven by the founder's own
// account key in the incoming roster, does.
const founderTablet = await makeSibling(founderAcc.account.publicKeyJwk);
const founderProof = await makeProof(founderAcc, SPACE, FOUNDER, [founderTablet], ISSUED);
r = await admitSpaceSync({
  ...base, senderDeviceId: founderTablet.deviceId, localSpace: undefined, hasOwnJoinIntent: true, ownJoinFounderId: FOUNDER,
  incomingMembers: [{ deviceId: FOUNDER, role: "founder", memberDevices: founderProof }],
});
ok(r.ok === true && r.reason === "own-join-intent" && r.anchoredFounderId === FOUNDER,
   "2945: a proven sibling of the asked founder carries the first sync, anchored to the founder");

// …and the stranger cannot borrow that: a proof under HIS key naming himself
// as a device of the founder id fails the signature.
const strangerAsFounderProof = await makeProof(strangerAcc, SPACE, FOUNDER, [{ deviceId: STRANGER, publicKeyJwk: strangerAcc.device.publicKeyJwk, accountKeyCert: strangerAcc.cert }], ISSUED);
r = await admitSpaceSync({
  ...base, senderDeviceId: STRANGER, localSpace: undefined, hasOwnJoinIntent: true, ownJoinFounderId: FOUNDER,
  incomingMembers: [{ deviceId: FOUNDER, role: "founder", memberDevices: strangerAsFounderProof }],
});
ok(r.ok === false, "2945: a forged sibling proof for the asked founder is refused");

// Das frisch verknüpfte Zweitgerät: kennt das Haus nicht, hat nie um Beitritt
// gebeten — und ist trotzdem Mitglied, weil mein Handy es unterschrieben hat.
r = await admitSpaceSync({
  ...base, myDeviceId: MY_PC, senderDeviceId: FOUNDER, localSpace: undefined,
  hasOwnJoinIntent: false,
});
ok(r.ok === true && r.reason === "own-account-device",
   "das eigene Zweitgerät bekommt sein Haus — über den geprüften Geräte-Beweis");

// Der Deckel kann keinen ehrlichen Erstbezug verhindern: gepolstert wird immer
// nur das Paket des Angreifers, und darin steht kein gültiger Beweis.
const padding = [];
for (let i = 0; i < MAX_OWN_DEVICE_PROOF_CHECKS + 3; i++) {
  padding.push({ deviceId: `pad-${i}`, memberDevices: { ...strangerProof, accountKeyJwk: meAcc.account.publicKeyJwk } });
}
r = await admitSpaceSync({
  ...base, myDeviceId: MY_PC, senderDeviceId: STRANGER, localSpace: undefined,
  incomingMembers: padding,
});
ok(r.ok === false, "ein mit erfundenen Beweisen vollgestopftes Paket weist nur sich selbst ab");

// ── 4. Der Alt-Sender-Pfad: Gründer und eigenes Gerät überleben die Ersetzung ─
const localMembers = [
  { deviceId: FOUNDER, role: "founder", joinedAt: "2026-01-01T00:00:00.000Z" },
  { deviceId: MEMBER, role: "member", joinedAt: "2026-01-02T00:00:00.000Z" },
  { deviceId: ME, role: "member", joinedAt: "2026-01-03T00:00:00.000Z" },
];
// Ein Alt-Payload (kein `removedMembers`-Feld), der NUR den Absender nennt.
const altReplace = mergeSpaceRoster(
  { members: localMembers },
  { members: [{ deviceId: MEMBER, role: "admin", joinedAt: "2026-01-02T00:00:00.000Z" }] },
  FOUNDER,
  ME,
);
const altIds = altReplace.members.map(m => m.deviceId);
ok(altIds.includes(FOUNDER), "die Voll-Ersetzung wirft den Gründer NICHT mehr aus seinem Haus");
ok(altIds.includes(ME), "…und auch nicht mein eigenes Gerät");
ok(altReplace.members.find(m => m.deviceId === MEMBER)?.role === "admin",
   "der Alt-Sender-Pfad ersetzt weiterhin, sonst wäre jeder Alt-Kick unwirksam");

// Ein echter Kick eines GEWÖHNLICHEN Mitglieds wirkt auf diesem Pfad unverändert.
const altKick = mergeSpaceRoster(
  { members: localMembers },
  { members: [{ deviceId: FOUNDER, role: "founder", joinedAt: "2026-01-01T00:00:00.000Z" }] },
  FOUNDER,
  ME,
);
ok(!altKick.members.some(m => m.deviceId === MEMBER),
   "ein Alt-Kick eines gewöhnlichen Mitglieds wirkt weiter");

// ── 5. The call site: the verdict stops the branch (2373) ──────────────────
// Everything above measures the decision. Whether the listener OBEYS it stood
// nowhere until 2373: a commented-out `if (!admission1536.ok) return;` merged a
// stranger's roster again (the 1536 finding) while this run stayed green
// (1352h). Now `handleMessage` is cut out of the listener and DRIVEN with a
// `space_sync` — with the real `admitSpaceSync`. Everything else the branch
// touches is recorded. After a refusal nothing may be touched any more; after
// an admission it must go on, otherwise the first half only measures a branch
// that does not run at all.
{
  const { cut, drive, spy, settle } = await import("./harness/source-reader.mjs");
  const LISTENER = "src/app/hooks/use-inbox-listener.ts";
  const handler = cut(LISTENER, "handleMessage");
  ok(!!handler.node, "stage: handleMessage is cut out of the listener");
  const SPACE = "S-2373";
  const lokal = [{ id: SPACE, founderId: FOUNDER, members: [
    { deviceId: FOUNDER, role: "founder", joinedAt: "2026-01-01T00:00:00.000Z" },
    { deviceId: MEMBER, role: "member", joinedAt: "2026-01-02T00:00:00.000Z" },
    { deviceId: ME, role: "member", joinedAt: "2026-01-03T00:00:00.000Z" },
  ] }];
  const log = [];
  const scope = {
    admitSpaceSync: spy("admitSpaceSync", admitSpaceSync, log),
    admitInboxMessage: () => ({ pass: true }),
    // 3301 (F6): no frame here is another own identity's.
    routeIdentityFrame: () => false,
    // 3301 (H3): the line's own instance of the handler.
    lineOwner: true,
    furtherId: null,
    spaceSyncApplyChain: Promise.resolve(),
    readLocal: (k) => (k === "aregoland_spaces" ? JSON.stringify(lokal) : null),
    identity: { deviceId: ME },
    getAccountPublicKeyJwk: () => null,
    loadPendingRequests: () => [],
    hasSpaceJoinWish: () => false,
  };
  const lauf = handler.node ? drive(handler.text, scope, { log, name: LISTENER }) : null;
  const fahre = async (absender) => {
    lauf.reset();
    scope.spaceSyncApplyChain = Promise.resolve();
    lauf.value({ send() {}, close() {} }, { data: JSON.stringify({
      type: "space_sync", space_id: SPACE, founderId: FOUNDER,
      members: [{ deviceId: absender, role: "founder", joinedAt: "2026-01-01T00:00:00.000Z" }],
    }) }, { senderDeviceId: absender });
    await settle();
    const i = log.findIndex((e) => e.name === "admitSpaceSync" && e.call);
    const urteil = i < 0 ? undefined : await admitSpaceSync(log[i].args[0]);
    // 5282: the probe line that says the refusal (`logDiag`, `shortId`) moves nothing in the house.
    const probe = new Set(["logDiag", "shortId"]);
    return { gefragt: i >= 0, urteil, danach: i < 0 ? [] : [...new Set(log.slice(i + 1).map((e) => e.name.split(/[.(]/)[0]))].filter((n) => !probe.has(n)) };
  };
  if (lauf) {
    const fremd = await fahre(STRANGER);
    ok(fremd.gefragt && fremd.urteil?.ok === false, "stage: the branch asks the admission, and it refuses the stranger");
    ok(fremd.gefragt && fremd.danach.length === 0,
      `a refused stranger moves NOTHING — no founder, no roster, no anchor (touched: ${fremd.danach.join(", ") || "nothing"})`);
    const mitglied = await fahre(MEMBER);
    ok(mitglied.urteil?.ok === true && mitglied.danach.length > 0,
      `counter-probe: a member goes on into the merge (touched: ${mitglied.danach.slice(0, 4).join(", ") || "nothing"})`);
  }
}

console.log("");
if (failed > 0) { console.error(`${failed} Prüfung(en) fehlgeschlagen.`); process.exit(1); }
console.log("Alle Prüfungen grün.");
