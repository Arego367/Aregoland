// Netz für „Haus auf allen eigenen Geräten" (Aufgabe 1221).
//
// Ein Haus lag bis dahin nur auf dem Gerät, das gegründet/beigetreten ist: der
// Haus-Sync ging an `space.members[].deviceId`, und ein Geschwister-Gerät
// desselben Kontos steht dort nicht. Jetzt trägt jedes Mitglied eine
// KONTO-SIGNIERTE Geräte-Liste, über die Sync, Sender-Keys und Kanal-ACL
// auffächern.
//
// Abgesichert:
//   • Die Kette (Geräte-ID → Geräte-Schlüssel → Konto-Schlüssel → Liste) geht
//     nur auf, wenn ALLE drei Glieder stimmen — und die kanonische Form bindet
//     Haus UND Mitglied (kein Umhängen an ein anderes Haus/Mitglied).
//   • Der Roster-Merge übernimmt NIE einen ungeprüften Beweis (S17); der
//     geprüfte kommt danach über `applyMemberDevices` zurück.
//   • LWW über `issuedAt`: ein alter Beweis belebt ein entferntes Gerät nicht.
//   • Ein Geschwister-Gerät gilt überall als das Mitglied (Roster-Filter,
//     Sync-Payload, Rollen-Lookup) — ein Fremder weiterhin nicht.
//   • Ein rausgeworfenes Gerät kommt nicht als Geschwister zurück.
//   • Kanal-/Call-ACL listen die Geräte, entscheiden aber am Mitglied.
//   • 1221j: `issuedAt` in der Zukunft fällt durch — sonst überstimmte ein
//     vordatierter Beweis jeden späteren echten per LWW dauerhaft, und die
//     Geräte-Entfernung (die NUR über einen frischeren Beweis wirkt) wäre nicht
//     mehr durchsetzbar. Der Merker darf ein Nein nicht überleben lassen.
//   • 1221k: JEDES aufgeführte Gerät belegt seine Konto-Zugehörigkeit selbst
//     (eigener Schlüssel + eigene Konto-Beglaubigung). Ein Mitglied kann kein
//     fremdes Gerät als seines ausgeben.
//
// Gegenproben (jedes Mal rot gemessen, danach zurückgedreht): den Beweis-Schnitt
// in `sanitizeIncomingMember` entfernen → 2 rot; `filterMembersForRecipient`
// wieder auf den rohen ID-Vergleich → 3 rot; die Zukunfts-Grenze entfernen → 2
// rot; die Mit-Unterschrift je Gerät nicht prüfen → 3 rot.
//
// Die beiden Zeit-Prüfungen hängen ZUSAMMEN und sind mit Absicht in dieser
// Reihenfolge: erst wird derselbe vordatierte Beweis zu einem späteren „jetzt"
// als gültig geprüft, dann zu einem früheren wieder abgewiesen. Genau daran ist
// eine frühere Fassung durchgefallen — sie merkte sich das Ja samt seiner Zeit,
// und ein Gerät mit vorgehender Uhr hätte den Beweis auch nach der Korrektur
// weiter geglaubt. Die Zeit-Prüfung gehört darum VOR und AUSSERHALB des Merkers.
//
// Rein rechnerisch, kein Browser und kein Netz (~1 s) — die Schlüssel entstehen
// im Test selbst über die echte WebCrypto-Kette.
//
// Läuft als:  npx tsx tests/space-member-devices.smoke.mjs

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

const {
  buildSyncPayload,
  filterMembersForRecipient,
  findSpaceMember,
  isSameSpacePerson,
  isSpaceMemberDevice,
  memberDeviceIds,
  memberHasDevice,
  mergeSpaceRoster,
  narrowMemberDevices,
  spaceMemberDeviceIds,
  computeRestrictedChannelAcls,
  computeCallAcl,
} = await import("../src/app/lib/spaces-domain.ts");
const {
  applyMemberDevices,
  computeBestMemberDevices,
  verifyMemberDevices,
} = await import("../src/app/lib/space-member-devices.ts");
const { deriveDeviceIdFromJwk, exportKeyPairAsJWK, generateIdentityKeyPair, signData } =
  await import("../src/app/auth/crypto.ts");

let failed = 0;
function ok(cond, msg) {
  if (cond) { console.log(`✓ ${msg}`); }
  else { failed++; console.error(`✗ ${msg}`); }
}

// ── Ein echtes Konto bauen: Geräte-Schlüssel + Konto-Schlüssel + Beglaubigung ─
const CERT_DOMAIN = "aregoland-account-key-cert:v1:";
const DEVICES_DOMAIN = "aregoland-space-member-devices:v2:";

function canonicalPub(jwk) {
  return JSON.stringify({ kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y });
}

async function makeAccount() {
  const device = await exportKeyPairAsJWK(await generateIdentityKeyPair());
  const account = await exportKeyPairAsJWK(await generateIdentityKeyPair());
  const deviceId = await deriveDeviceIdFromJwk(device.publicKeyJwk);
  const cert = await signData({ privateKeyJwk: device.privateKeyJwk }, CERT_DOMAIN + canonicalPub(account.publicKeyJwk));
  return { deviceId, device, account, cert };
}

/**
 * Ein weiteres GERÄT desselben Kontos: eigener Schlüssel, eigene ID — und seine
 * eigene Unterschrift unter DEN Konto-Schlüssel. Genau das kann das ausstellende
 * Mitglied nicht für ein fremdes Gerät herstellen.
 */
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
    key: JSON.stringify({ kty: d.publicKeyJwk.kty, crv: d.publicKeyJwk.crv, x: d.publicKeyJwk.x, y: d.publicKeyJwk.y }),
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

const SPACE = "haus-1221";
const OTHER_SPACE = "haus-fremd";

const founderAcc = await makeAccount();          // Aras' Handy — Gründer
const FOUNDER = founderAcc.deviceId;
const founderPc = await makeSibling(founderAcc.account.publicKeyJwk);   // sein Windows-Gerät
const FOUNDER_PC = founderPc.deviceId;
const memberAcc = await makeAccount();           // ein anderes Mitglied
const MEMBER = memberAcc.deviceId;
const memberTablet = await makeSibling(memberAcc.account.publicKeyJwk);
const MEMBER_TABLET = memberTablet.deviceId;

// Ein wildfremdes Konto — sein Gerät hat eine gültige Beglaubigung, aber unter
// SEINEM eigenen Konto-Schlüssel, nicht unter dem des Mitglieds.
const strangerAcc = await makeAccount();
const strangerDev = await makeSibling(strangerAcc.account.publicKeyJwk);
const STRANGER = strangerDev.deviceId;

const NOW = Date.parse("2026-08-02T00:00:00.000Z");
const founderProof = await makeProof(founderAcc, SPACE, FOUNDER, [founderPc], "2026-08-01T10:00:00.000Z");
const memberProof = await makeProof(memberAcc, SPACE, MEMBER, [memberTablet], "2026-08-01T10:00:00.000Z");

// ── 1. Die Kette ─────────────────────────────────────────────────────────────
ok(await verifyMemberDevices(SPACE, FOUNDER, founderProof, NOW), "gültiger Geräte-Beweis geht auf");
ok(!(await verifyMemberDevices(OTHER_SPACE, FOUNDER, founderProof, NOW)), "derselbe Beweis gilt NICHT in einem anderen Haus");
ok(!(await verifyMemberDevices(SPACE, MEMBER, founderProof, NOW)), "der Beweis lässt sich nicht an ein anderes Mitglied hängen");
ok(
  !(await verifyMemberDevices(SPACE, FOUNDER, { ...founderProof, devices: [...founderProof.devices, strangerDev] }, NOW)),
  "ein nachträglich eingeschmuggeltes Gerät bricht die Signatur",
);
ok(
  !(await verifyMemberDevices(SPACE, FOUNDER, { ...founderProof, accountKeyJwk: memberAcc.account.publicKeyJwk }, NOW)),
  "ein fremder Konto-Schlüssel ohne passende Beglaubigung fällt durch",
);
ok(
  !(await verifyMemberDevices(SPACE, FOUNDER, { ...founderProof, identityPublicKeyJwk: memberAcc.device.publicKeyJwk }, NOW)),
  "ein Geräte-Schlüssel, der nicht zur Mitglieds-ID hasht, fällt durch",
);
ok(
  !(await verifyMemberDevices(SPACE, FOUNDER, { ...founderProof, devices: [{ ...founderPc, deviceId: FOUNDER }] }, NOW)),
  "die Mitglieds-ID selbst gehört nicht in die Liste",
);
ok(!(await verifyMemberDevices(SPACE, FOUNDER, undefined, NOW)), "kein Beweis ist kein Beweis (fail-closed)");
// Der Ergebnis-Merker darf ein „gültig" nicht auf einen anderen Inhalt übertragen:
// derselbe Beweis wurde eben als gültig gemerkt, hier kommt er mit ANDERER
// Geräte-Liste bei gleicher Signatur zurück.
ok(
  !(await verifyMemberDevices(SPACE, FOUNDER, { ...founderProof, devices: [strangerDev] }, NOW)),
  "gleiche Signatur + andere Geräte-Liste erbt kein gemerktes „gültig“",
);
ok(await verifyMemberDevices(SPACE, FOUNDER, founderProof, NOW), "…und der echte Beweis bleibt danach gültig");

// ── 1221j: Zukunfts-Grenze ───────────────────────────────────────────────────
const futureProof = await makeProof(founderAcc, SPACE, FOUNDER, [founderPc], "2099-01-01T00:00:00.000Z");
ok(!(await verifyMemberDevices(SPACE, FOUNDER, futureProof, NOW)), "ein vordatierter Beweis fällt durch");
ok(
  await verifyMemberDevices(SPACE, FOUNDER, futureProof, Date.parse("2099-01-01T00:01:00.000Z")),
  "…und wird gültig, sobald die Zeit ihn eingeholt hat (kein gemerktes Nein)",
);
const skewProof = await makeProof(founderAcc, SPACE, FOUNDER, [founderPc], new Date(NOW + 60_000).toISOString());
ok(await verifyMemberDevices(SPACE, FOUNDER, skewProof, NOW), "eine leicht vorgehende Uhr (1 min) bleibt gültig");

// Der ehrliche frische Beweis muss den vordatierten schlagen können — genau das
// war der Kern des Befunds (Geräte-Entfernung wirkt NUR über einen neueren Beweis).
const bestVsFuture = await computeBestMemberDevices(
  SPACE,
  [{ deviceId: FOUNDER, memberDevices: founderProof }],
  [{ deviceId: FOUNDER, memberDevices: futureProof }],
  NOW,
);
ok(
  bestVsFuture.get(FOUNDER)?.issuedAt === founderProof.issuedAt,
  "ein vordatierter Beweis gewinnt die LWW nicht mehr",
);

// ── 1221k: fremdes Gerät ─────────────────────────────────────────────────────
// Das Mitglied unterschreibt die Liste korrekt — aber das Gerät darin gehört zu
// einem FREMDEN Konto und hat nie DIESEN Konto-Schlüssel beglaubigt.
const foreignProof = await makeProof(founderAcc, SPACE, FOUNDER, [strangerDev], "2026-08-01T11:00:00.000Z");
ok(
  !(await verifyMemberDevices(SPACE, FOUNDER, foreignProof, NOW)),
  "ein Gerät eines FREMDEN Kontos wird als Geschwister abgewiesen",
);
// Auch nicht mit geliehener Beglaubigung: das Mitglied hängt seine EIGENE
// Beglaubigung an die fremde ID — die passt dann nicht zum fremden Schlüssel.
ok(
  !(await verifyMemberDevices(SPACE, FOUNDER, await makeProof(
    founderAcc, SPACE, FOUNDER,
    [{ deviceId: STRANGER, publicKeyJwk: strangerDev.publicKeyJwk, accountKeyCert: founderAcc.cert }],
    "2026-08-01T11:00:00.000Z",
  ), NOW)),
  "…auch nicht, wenn das Mitglied seine eigene Beglaubigung anhängt",
);
// Und nicht mit gefälschtem Schlüssel zur fremden ID.
ok(
  !(await verifyMemberDevices(SPACE, FOUNDER, await makeProof(
    founderAcc, SPACE, FOUNDER,
    [{ deviceId: STRANGER, publicKeyJwk: founderPc.publicKeyJwk, accountKeyCert: founderPc.accountKeyCert }],
    "2026-08-01T11:00:00.000Z",
  ), NOW)),
  "…und nicht, wenn der Schlüssel nicht zur aufgeführten ID hasht",
);

// ── 2. Lese-Helfer ───────────────────────────────────────────────────────────
const members = [
  { deviceId: FOUNDER, displayName: "Aras", role: "founder", roles: ["founder"], joinedAt: "2026-01-01T00:00:00.000Z", memberDevices: founderProof },
  { deviceId: MEMBER, displayName: "Anna", role: "guest", roles: ["guest"], joinedAt: "2026-01-02T00:00:00.000Z", memberDevices: memberProof },
];

ok(memberDeviceIds(members[0]).join("|") === `${FOUNDER}|${FOUNDER_PC}`, "memberDeviceIds: Mitglieds-ID zuerst, dann die Geschwister");
ok(memberHasDevice(members[0], FOUNDER_PC), "das Zweitgerät gehört zum Mitglied");
ok(!memberHasDevice(members[0], STRANGER), "ein Fremder gehört zu keinem Mitglied");
ok(findSpaceMember(members, FOUNDER_PC)?.deviceId === FOUNDER, "findSpaceMember löst das Zweitgerät auf sein Mitglied auf");
ok(findSpaceMember(members, STRANGER) === undefined, "ein Fremder findet kein Mitglied");
ok(isSpaceMemberDevice(members, MEMBER_TABLET), "das Zweitgerät eines Mitglieds ist Mitglied");
ok(!isSpaceMemberDevice(members, STRANGER), "ein Fremder ist es nicht");
ok(isSameSpacePerson(members, FOUNDER, FOUNDER_PC), "Handy und PC sind dieselbe Person");
ok(!isSameSpacePerson(members, FOUNDER, MEMBER_TABLET), "das Tablet eines anderen Mitglieds ist es nicht");
ok(spaceMemberDeviceIds(members).length === 4, "spaceMemberDeviceIds liefert alle vier Geräte");

// ── 3. Roster-Filter + Sync-Payload ──────────────────────────────────────────
ok(filterMembersForRecipient(members, FOUNDER_PC).length === 2, "mein Zweitgerät bekommt den vollen Roster");
ok(filterMembersForRecipient(members, STRANGER).length === 0, "ein Fremder bekommt weiterhin keinen Roster");

const space = {
  id: SPACE, name: "Testhaus", description: "", template: "community", color: "x",
  founderId: FOUNDER, members, channels: [], rooms: [], posts: [], tags: [], visibility: "private",
  removedMembers: [{ deviceId: "rausgeworfen@aregoland", removedAt: "2026-02-01T00:00:00.000Z" }],
};
const toSibling = buildSyncPayload(space, FOUNDER_PC);
ok(toSibling.members.length === 2, "der Sync an mein Zweitgerät trägt den Roster");
ok(toSibling.members.find(m => m.deviceId === FOUNDER)?.memberDevices?.devices?.some(d => d.deviceId === FOUNDER_PC) === true,
   "…und den Geräte-Beweis mit");
ok(toSibling.removedMembers.length === 1, "…und die Entfernungs-Historie (es ist ja ein Mitglied)");
// 1274 (Schritt J): Von einem NICHT GELISTETEN Haus bekommt ein Fremder gar
// keine Antwort mehr (`null`) — der leere Roster war die alte, schwaechere Form
// derselben Zusicherung. Beides gemessen: gelistet → Antwort ohne Roster, nicht
// gelistet → keine Antwort.
ok(buildSyncPayload(space, STRANGER) === null, "vom nicht gelisteten Haus bekommt ein Fremder gar nichts");
ok(buildSyncPayload({ ...space, visibility: "public" }, STRANGER)?.members.length === 0,
   "und beim gelisteten Haus zwar das Schaufenster, aber weiterhin keinen Roster");

// ── 4. Merge: ungeprüfte Beweise werden abgeschnitten ────────────────────────
const forgedProof = { ...founderProof, devices: [strangerDev], sig: "AAAA" };
const merged = mergeSpaceRoster(
  { members: [{ deviceId: FOUNDER, displayName: "Aras", role: "founder", roles: ["founder"], joinedAt: "2026-01-01T00:00:00.000Z", memberDevices: founderProof }], removedMembers: [] },
  { members: [{ deviceId: FOUNDER, displayName: "Aras", role: "founder", roles: ["founder"], joinedAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-09-01T00:00:00.000Z", memberDevices: forgedProof }], removedMembers: [] },
  FOUNDER, FOUNDER,
);
ok(!merged.members[0].memberDevices?.devices?.some(d => d.deviceId === STRANGER), "ein gefälschter Beweis kommt NICHT durch den Merge");
ok(merged.members[0].memberDevices?.devices?.some(d => d.deviceId === FOUNDER_PC) === true, "…und der lokale, geprüfte Beweis bleibt stehen");

// Der schärfere Fall: ein Mitglied, das wir noch GAR NICHT kennen, bringt einen
// Beweis mit. Hier gibt es keinen lokalen Stand, der ihn überschreibt — nur der
// Schnitt in `sanitizeIncomingMember` verhindert, dass er ungeprüft im Speicher
// landet.
const fresh = mergeSpaceRoster(
  { members: [{ deviceId: FOUNDER, displayName: "Aras", role: "founder", roles: ["founder"], joinedAt: "2026-01-01T00:00:00.000Z" }], removedMembers: [] },
  { members: [
      { deviceId: FOUNDER, displayName: "Aras", role: "founder", roles: ["founder"], joinedAt: "2026-01-01T00:00:00.000Z" },
      { deviceId: MEMBER, displayName: "Anna", role: "guest", roles: ["guest"], joinedAt: "2026-03-01T00:00:00.000Z", memberDevices: forgedProof },
    ], removedMembers: [] },
  FOUNDER, FOUNDER,
);
ok(fresh.members.find(m => m.deviceId === MEMBER)?.memberDevices === undefined,
   "ein NEUES Mitglied bringt seinen Beweis nicht ungeprüft in den Speicher");

// Und derselbe Schnitt im Alt-Pfad (Sender ohne Tombstone-Feld → Voll-Ersetzung).
const freshLegacy = mergeSpaceRoster(
  { members: [{ deviceId: FOUNDER, displayName: "Aras", role: "founder", roles: ["founder"], joinedAt: "2026-01-01T00:00:00.000Z" }] },
  { members: [
      { deviceId: FOUNDER, displayName: "Aras", role: "founder", roles: ["founder"], joinedAt: "2026-01-01T00:00:00.000Z" },
      { deviceId: MEMBER, displayName: "Anna", role: "guest", roles: ["guest"], joinedAt: "2026-03-01T00:00:00.000Z", memberDevices: forgedProof },
    ] },
  FOUNDER, FOUNDER,
);
ok(freshLegacy.members.find(m => m.deviceId === MEMBER)?.memberDevices === undefined,
   "…auch über den Alt-Pfad ohne Entfernungs-Notizen");

// ── 5. LWW + Anwendung ───────────────────────────────────────────────────────
const oldSibling = await makeSibling(founderAcc.account.publicKeyJwk);
const older = await makeProof(founderAcc, SPACE, FOUNDER, [founderPc, oldSibling], "2026-07-01T00:00:00.000Z");
const best = await computeBestMemberDevices(SPACE, [{ deviceId: FOUNDER, memberDevices: founderProof }], [{ deviceId: FOUNDER, memberDevices: older }], NOW);
ok(best.get(FOUNDER)?.issuedAt === founderProof.issuedAt, "LWW: der ältere Beweis belebt ein abgehängtes Gerät nicht wieder");

const bestForged = await computeBestMemberDevices(SPACE, undefined, [{ deviceId: FOUNDER, memberDevices: forgedProof }], NOW);
ok(bestForged.size === 0, "ein gefälschter Beweis wird gar nicht erst aufgenommen");

const appliedNoProof = applyMemberDevices([{ deviceId: FOUNDER, role: "founder", displayName: "Aras", memberDevices: founderProof }], new Map());
ok(appliedNoProof[0].memberDevices === undefined, "ohne gültigen Beweis bleibt ein Ein-Geräte-Mitglied übrig (fail-closed)");

// ── 6. Rausgeworfenes Gerät kommt nicht als Geschwister zurück ───────────────
const narrowed = narrowMemberDevices(members[0], new Set([FOUNDER_PC]));
ok(narrowed.memberDevices.devices.length === 0, "ein Gerät mit Entfernungs-Notiz fällt aus der Geräte-Liste");
const appliedWithTombstone = applyMemberDevices(
  [{ deviceId: FOUNDER, role: "founder", displayName: "Aras" }],
  new Map([[FOUNDER, founderProof]]),
  new Set([FOUNDER_PC]),
);
ok(!memberHasDevice(appliedWithTombstone[0], FOUNDER_PC), "…auch wenn der Beweis frisch angewendet wird");

// Ein Tombstone auf ein Geschwister darf NIE ein ganzes Mitglied fällen.
const withSiblingTombstone = mergeSpaceRoster(
  { members, removedMembers: [] },
  { members, removedMembers: [{ deviceId: MEMBER_TABLET, removedAt: "2026-09-01T00:00:00.000Z" }] },
  FOUNDER, FOUNDER,
);
ok(withSiblingTombstone.members.length === 2, "ein Tombstone auf ein Zweitgerät wirft das Mitglied nicht aus dem Haus");
ok(!memberHasDevice(withSiblingTombstone.members.find(m => m.deviceId === MEMBER), MEMBER_TABLET),
   "…es verliert nur genau dieses Gerät");

// Das eigene Zweitgerät ist vor fremden Tombstones geschützt (wie das Mitglied selbst).
const attackOwnSibling = mergeSpaceRoster(
  { members, removedMembers: [] },
  { members, removedMembers: [{ deviceId: FOUNDER_PC, removedAt: "2026-09-01T00:00:00.000Z" }] },
  FOUNDER, FOUNDER,
);
ok(memberHasDevice(attackOwnSibling.members.find(m => m.deviceId === FOUNDER), FOUNDER_PC),
   "das Zweitgerät des Gründers lässt sich nicht per fremdem Tombstone aussperren");

// ── 7. ACLs: Entscheidung am Mitglied, Liste über die Geräte ─────────────────
const channels = [
  { id: "ch-offen", isGlobal: true, readRoles: [] },
  { id: "ch-leitung", readRoles: ["founder"] },
];
const acls = computeRestrictedChannelAcls(members, channels);
ok(acls.length === 1 && acls[0].channel_id === "ch-leitung", "nur beschränkte Kanäle bekommen eine Liste");
ok(acls[0].reader_ids.includes(FOUNDER) && acls[0].reader_ids.includes(FOUNDER_PC),
   "der Gründer steht mit BEIDEN Geräten im Lesekreis");
ok(!acls[0].reader_ids.includes(MEMBER) && !acls[0].reader_ids.includes(MEMBER_TABLET),
   "wessen Rolle den Kanal nicht lesen darf, steht mit KEINEM Gerät drin");

const callAcl = computeCallAcl(members);
ok(callAcl.reader_ids.length === 4, "die Anruf-Liste nennt alle vier Geräte ausdrücklich");
ok(!callAcl.reader_ids.includes(STRANGER), "…und keinen Fremden");

console.log("");
if (failed > 0) { console.error(`${failed} Prüfung(en) fehlgeschlagen.`); process.exit(1); }
console.log("Alle Prüfungen grün.");
