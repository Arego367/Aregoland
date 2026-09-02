// RAUM-RECHTE AN FREMDE (1529) — die Haus-Grenze im Raum-Rechte-Empfang.
//
// DER BEFUND (Tester 1529, an zwei echten Geräten gemessen, nicht gelesen): Wer
// eine libsignal-Leitung zum Antwortenden hatte und die Haus-Kennung kannte,
// bekam auf blosse `op:'request'`-Anfrage den ganzen Raum-Rechte-Schnappschuss
// eines PRIVATEN Hauses zurück — die internen Raum-Kennungen, die Geräte-
// Kennungen der Mitglieder, deren drei Häkchen (sehen/hochladen/löschen) und den
// vollen Gründer-Nachweis (`founder_id`, Identitäts- und Konto-Schlüssel,
// Unterschrift). Geprüft wurde nur, dass der Anfragende nicht man selbst ist.
//
// Zwei Löcher, nicht eins:
//   1. KEINE Mitgliedschafts-Prüfung — die Frage war „was geht raus" („nur was
//      wir ohnehin haben"), nie „WEM geht es raus".
//   2. Geantwortet wurde an die im PAKET genannte Adresse (`requester_id`), nicht
//      an den authentifizierten Absender. Damit liess sich der Schnappschuss auf
//      ein beliebiges haus-fremdes Gerät umleiten — vom Angreifer, der ihn nicht
//      einmal selbst lesen können muss.
//
// WARUM ES EIN NETZ BRAUCHT: Beides bricht LEISE. Der Antwort-Weg hat keinen
// Rückkanal — läuft er zu weit, sieht auf keinem Gerät irgendetwas anders aus,
// und die Antwort ist verschlüsselt. Läuft er zu ENG, verliert ein echtes
// Mitglied seine Rechte-Sicht (der teurere Fehler), und auch das fällt erst auf
// einem zweiten Gerät auf. Der Nachbar-Baustein `space-cloud-index-sync.ts`
// hatte denselben Riss (1051a) und trägt sein Netz seither in
// `space-cloud-index-space-boundary.smoke.mjs`; dies hier ist dasselbe Netz für
// die Raum-Rechte.
//
// Abgesichert (echter Modul-Code, echte Krypto für die Nachweise, kein Browser):
//   • Nicht-Mitglied fragt an → GAR KEIN Sende-Versuch, an niemanden.
//   • Nicht-Mitglied fragt an und nennt ein drittes Gerät als Rückadresse →
//     auch dorthin nichts.
//   • Mitglied fragt an, nennt aber ein haus-fremdes Gerät als Rückadresse →
//     die Antwort geht an den echten Absender, die genannte Adresse zählt nicht.
//   • Geschwister-Gerät eines Mitglieds (1221) zählt als das Mitglied und bekommt
//     seinen Schnappschuss — sonst verlöre der eigene PC die Rechte-Sicht.
//   • Gründer bekommt seinen Schnappschuss.
//   • Ein ENTFERNTES Mitglied bekommt keinen mehr.
//   • Die Grenze gilt für JEDE Nachrichten-Art, nicht nur für die Anfrage: ein
//     Fremder kommt auch mit einem ECHT signierten `add`/`remove`/`snapshot`
//     nicht mehr in die Ablage. Gegenrichtung dazu: dasselbe Paket von einem
//     Mitglied greift weiter.
//   • Nennt die Nachricht ein anderes Haus als der Umschlag, passiert nichts
//     (S17) — weder Antwort noch Merge.
//   • Unbekanntes Haus und leere Absender-Id sind ein Nein (fail-closed, S10).
//
// DIE GEGENPROBE ZUR SCHWEIGE-PRÜFUNG steht mit im Test: „0 Sende-Versuche" wäre
// wertlos, wenn es gar nichts zu senden gäbe. Vor jeder Schweige-Prüfung wird
// darum belegt, dass der Schnappschuss zu diesem Zeitpunkt WIRKLICH die
// Raum-Kennung, die Mitglieds-Geräte-Id und den Gründer-Nachweis trägt — es ist
// also etwas da, das hätte abfliessen können.
//
// Läuft als:  npx tsx tests/space-room-rights-stranger.smoke.mjs

// ── Browser-Globals + localStorage-Shim (vor den Imports) ────────────────────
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
globalThis.Event = class { constructor(type) { this.type = type; } };
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

// Jeder Sende-Versuch des Moduls — an WEN wollte es etwas schicken? Eine
// libsignal-Session gibt es in Node nicht, `encryptSpaceSync` steigt darum aus
// und meldet das Ziel im Warn-Log; käme es doch bis zum Netz, steht das Ziel im
// POST-Body. Beide Wege werden mitgeschrieben, damit der Test nicht daran hängt,
// wie weit `sendSpaceSync` in dieser Umgebung kommt. (Wortgleich zu
// `space-cloud-index-space-boundary.smoke.mjs` — derselbe Sende-Weg.)
const sendAttempts = [];
const realWarn = console.warn;
console.warn = (...args) => {
  if (typeof args[0] === "string" && args[0].startsWith("[space-sync]") && typeof args[1] === "string") {
    sendAttempts.push(args[1]);
  }
};
globalThis.fetch = async (_url, init) => {
  try {
    const body = JSON.parse(init?.body ?? "{}");
    if (typeof body.target_user_id === "string") sendAttempts.push(body.target_user_id);
  } catch { /* kein JSON-Body */ }
  return { ok: true, status: 200, json: async () => ({}), text: async () => "" };
};

const { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk } = await import("../src/app/auth/crypto.ts");
const { ensureAccountKeyCert } = await import("../src/app/lib/account-key-cert.ts");
const { createRoomRightsGrant } = await import("../src/app/lib/space-room-rights-signature.ts");
const {
  applyIncomingRoomRights, getMemberRoomRights, roomRightId, buildSnapshots,
} = await import("../src/app/lib/space-room-rights-sync.ts");

let failed = 0;
function ok(cond, msg) { if (cond) { console.log(`✓ ${msg}`); } else { failed++; console.error(`✗ ${msg}`); } }

// ── Identitäten ──────────────────────────────────────────────────────────────
async function makeIdentity() {
  const idPair = await generateIdentityKeyPair();
  const { publicKeyJwk: idPub, privateKeyJwk: idPriv } = await exportKeyPairAsJWK(idPair);
  const deviceId = await deriveDeviceIdFromJwk(idPub);   // self-zertifizierend
  const acctPair = await generateIdentityKeyPair();
  const { publicKeyJwk: acctPub, privateKeyJwk: acctPriv } = await exportKeyPairAsJWK(acctPair);
  return { deviceId, idPub, idPriv, acctPub, acctPriv };
}

/** Installiert eine Identität als „aktuelles Konto" + frisches Konto-Zertifikat. */
async function signAs(id) {
  store.set("aregoland_identity", JSON.stringify({
    deviceId: id.deviceId, publicKeyJwk: id.idPub, privateKeyJwk: id.idPriv, keyType: "jwk",
    displayName: "T", createdAt: "2026-01-01T00:00:00.000Z",
  }));
  store.set("aregoland_account_key", JSON.stringify({
    publicKeyJwk: id.acctPub, privateKeyJwk: id.acctPriv, createdAt: "2026-01-01T00:00:00.000Z",
  }));
  store.delete("aregoland_account_key_cert");
  const cert = await ensureAccountKeyCert({ allowTouch: false });   // Software → touch-frei
  if (!cert) throw new Error("cert-setup-failed");
}

const founder = await makeIdentity();
const member = await makeIdentity();       // normales Mitglied
const memberPc = await makeIdentity();     // dessen Geschwister-Gerät (1221)
const gone = await makeIdentity();         // entferntes Mitglied
const outsider = await makeIdentity();     // Fremder MIT Leitung zum Antwortenden
const elsewhere = await makeIdentity();    // haus-fremdes Umleitungs-Ziel

const SPACE = "space-1529";
const OTHER_SPACE = "space-1529-fremd";
const ROOM = "room-geheim-42";
const RID = roomRightId(ROOM, member.deviceId);

/** Das Haus in die lokale Ablage legen — privat, mit Geschwister-Gerät + Grabstein. */
function seedSpace() {
  store.set("aregoland_spaces", JSON.stringify([{
    id: SPACE, name: "Privathaus", founderId: founder.deviceId, visibility: "private",
    members: [
      { deviceId: founder.deviceId, displayName: "G", role: "founder", roles: ["founder"] },
      {
        deviceId: member.deviceId, displayName: "M", role: "guest", roles: ["guest"],
        // 1221: derselbe Mensch am PC statt am Handy.
        memberDevices: { devices: [{ deviceId: member.deviceId }, { deviceId: memberPc.deviceId }] },
      },
    ],
    removedMembers: [{ deviceId: gone.deviceId, removedAt: "2026-01-20T00:00:00.000Z" }],
    rooms: [{ id: ROOM, name: "Geheimraum" }],
    roleDelegations: [],
  }]));
}

function resetRights() {
  store.delete("aregoland_space_room_rights");
  store.delete("aregoland_space_room_rights_revoked");
  store.delete("aregoland_sync_tombstones");
}

const T0 = Date.now() - 3_600_000;
const iso = (ms) => new Date(ms).toISOString();
const RIGHTS = { canSee: true, canUpload: true, canDelete: false };

const recordFor = (grant, updatedAt = iso(T0), rights = RIGHTS) => ({
  spaceId: SPACE, id: RID, roomId: ROOM, memberDeviceId: member.deviceId,
  ...rights, updatedAt, grant,
});
const addMsg = (record, spaceId = SPACE) => ({
  kind: "space-room-rights", op: "add", space_id: spaceId, record, ts: iso(T0),
});
const requestMsg = (requesterId, spaceId = SPACE) => ({
  kind: "space-room-rights", op: "request", space_id: spaceId,
  requester_id: requesterId, ts: iso(T0),
});
/** Ein Empfang MIT Umschlag: `spaceId` = Routing-Feld, `senderDeviceId` = beglaubigt. */
const apply = (msg, senderDeviceId, spaceId = SPACE) =>
  applyIncomingRoomRights(msg, { spaceId, senderDeviceId });

// ── Ausgangslage: ein echtes, signiertes Recht liegt im Haus ─────────────────
seedSpace();
resetRights();
await signAs(founder);   // DIESES Gerät ist der Gründer — es antwortet.
const grant = await createRoomRightsGrant({
  spaceId: SPACE, roomId: ROOM, targetDeviceId: member.deviceId,
  rights: RIGHTS, updatedAt: iso(T0), founderId: founder.deviceId, allowTouch: false,
});
ok(!!grant, "Ausgangslage: der Gründer hat ein Raum-Recht signiert");
await apply(addMsg(recordFor(grant)), founder.deviceId);
ok(getMemberRoomRights(SPACE, ROOM, member.deviceId)?.canUpload === true,
  "Ausgangslage: das Recht liegt in der Ablage");

// ── DIE GEGENPROBE ZUM SCHWEIGEN ────────────────────────────────────────────
// „Kein Sende-Versuch" ist nur dann eine Aussage, wenn es etwas zu senden GÄBE.
// Genau das wird hier belegt — und zwar an denselben Feldern, die beim Tester
// wirklich bei einem Fremden ankamen.
{
  const snaps = buildSnapshots(SPACE);
  const wire = JSON.stringify(snaps);
  ok(snaps.length > 0, "Gegenprobe: es gibt überhaupt einen Schnappschuss zu verschicken");
  ok(wire.includes(ROOM), "Gegenprobe: der Schnappschuss trägt die interne Raum-Kennung");
  ok(wire.includes(member.deviceId), "Gegenprobe: er trägt die Geräte-Kennung eines Mitglieds");
  ok(wire.includes('"canUpload":true'), "Gegenprobe: er trägt die Rechte-Häkchen");
  ok(wire.includes("account_signature") && wire.includes(founder.deviceId),
    "Gegenprobe: er trägt den vollen Gründer-Nachweis");
}

// ── 1) Der Fremde fragt an ──────────────────────────────────────────────────
console.log("\n── Der Fremde ──");
{
  sendAttempts.length = 0;
  await apply(requestMsg(outsider.deviceId), outsider.deviceId);
  ok(sendAttempts.length === 0, "Nicht-Mitglied bekommt GAR KEINEN Schnappschuss");

  // Derselbe Fremde, jetzt mit einem dritten Gerät als Rückadresse: er muss die
  // Antwort nicht einmal selbst lesen können, um sie abfliessen zu lassen.
  sendAttempts.length = 0;
  await apply(requestMsg(elsewhere.deviceId), outsider.deviceId);
  ok(sendAttempts.length === 0,
    "Nicht-Mitglied kann den Schnappschuss auch nicht auf ein drittes Gerät umleiten");

  // Das entfernte Mitglied ist ein Fremder wie jeder andere.
  sendAttempts.length = 0;
  await apply(requestMsg(gone.deviceId), gone.deviceId);
  ok(sendAttempts.length === 0, "entferntes Mitglied bekommt keinen Schnappschuss mehr");
}

// ── 2) Die Umleitung durch ein MITGLIED ─────────────────────────────────────
console.log("\n── Die Rückadresse ──");
{
  sendAttempts.length = 0;
  await apply(requestMsg(elsewhere.deviceId), member.deviceId);
  ok(sendAttempts.includes(member.deviceId), "Anfrage: die Antwort geht an den echten Absender");
  ok(!sendAttempts.includes(elsewhere.deviceId), "Anfrage: die genannte Rückadresse zählt nicht");
}

// ── 3) Der teurere Fehler: wer seinen Schnappschuss WEITER bekommen muss ────
console.log("\n── Die Gegenrichtung (Mitglieder behalten ihre Sicht) ──");
{
  sendAttempts.length = 0;
  await apply(requestMsg(memberPc.deviceId), memberPc.deviceId);
  ok(sendAttempts.includes(memberPc.deviceId),
    "Geschwister-Gerät eines Mitglieds bekommt seinen Schnappschuss (1221)");

  // Auch ohne eigene Rückadresse im Paket — sie wird ja nicht mehr gelesen.
  sendAttempts.length = 0;
  await apply({ kind: "space-room-rights", op: "request", space_id: SPACE, ts: iso(T0) },
    member.deviceId);
  ok(sendAttempts.includes(member.deviceId),
    "Mitglied bekommt seinen Schnappschuss auch ohne `requester_id` im Paket");

  // Ein zweites Gründer-Gerät gibt es hier nicht; der Gründer selbst fragt vom
  // Nachbargerät aus an — geprüft wird, dass die Gründer-Kennung im Gate zählt,
  // auch wenn sie (wie in manchem Bestands-Haus) nicht im Roster stünde.
  sendAttempts.length = 0;
  await signAs(member);           // jetzt antwortet ein MITGLIED …
  await apply(requestMsg(founder.deviceId), founder.deviceId);   // … dem Gründer
  ok(sendAttempts.includes(founder.deviceId), "Gründer bekommt seinen Schnappschuss");
  await signAs(founder);
}

// ── 4) Kein Selbstgespräch ──────────────────────────────────────────────────
{
  sendAttempts.length = 0;
  await apply(requestMsg(founder.deviceId), founder.deviceId);   // ich bin der Gründer
  ok(sendAttempts.length === 0, "die eigene Anfrage beantwortet sich nicht selbst");
}

// ── 5) Die Grenze gilt für JEDE Nachrichten-Art, nicht nur die Anfrage ──────
console.log("\n── Die Grenze gilt für alle Nachrichten-Arten ──");
{
  // Ein Fremder mit einem ECHT signierten Nachweis im Gepäck. Die Unterschrift
  // geht auf — nur ist er nicht im Haus, also zählt sie hier nicht.
  resetRights();
  await apply(addMsg(recordFor(grant)), outsider.deviceId);
  ok(getMemberRoomRights(SPACE, ROOM, member.deviceId) === null,
    "Fremder kommt auch mit ECHT signiertem `add` nicht in die Ablage");

  // Gegenrichtung: dasselbe Paket von einem Mitglied greift weiter.
  await apply(addMsg(recordFor(grant)), member.deviceId);
  ok(getMemberRoomRights(SPACE, ROOM, member.deviceId)?.canUpload === true,
    "dasselbe Paket von einem Mitglied greift weiter");

  // Schnappschuss vom Fremden — auch der ändert nichts.
  const REVOKE_TS = T0 + 3_600_000;
  const revocation = await createRoomRightsGrant({
    spaceId: SPACE, roomId: ROOM, targetDeviceId: member.deviceId,
    rights: { canSee: false, canUpload: false, canDelete: false },
    revoked: true, updatedAt: iso(REVOKE_TS), founderId: founder.deviceId, allowTouch: false,
  });
  ok(!!revocation, "der Gründer hat einen Entzug signiert");
  await apply({
    kind: "space-room-rights", op: "remove", space_id: SPACE,
    record_id: RID, revocation, ts: iso(REVOKE_TS),
  }, outsider.deviceId);
  ok(getMemberRoomRights(SPACE, ROOM, member.deviceId) !== null,
    "Fremder räumt auch mit ECHT signiertem Entzug nichts ab");
  await apply({
    kind: "space-room-rights", op: "snapshot", space_id: SPACE,
    records: [], tombstones: {}, revocations: [revocation], ts: iso(REVOKE_TS),
  }, outsider.deviceId);
  ok(getMemberRoomRights(SPACE, ROOM, member.deviceId) !== null,
    "Fremder räumt auch per Schnappschuss nichts ab");

  // Gegenrichtung: derselbe Entzug von einem Mitglied greift.
  await apply({
    kind: "space-room-rights", op: "remove", space_id: SPACE,
    record_id: RID, revocation, ts: iso(REVOKE_TS),
  }, member.deviceId);
  ok(getMemberRoomRights(SPACE, ROOM, member.deviceId) === null,
    "derselbe Entzug von einem Mitglied greift");
}

// ── 6) Umschlag gegen Rumpf (S17) ───────────────────────────────────────────
console.log("\n── Umschlag gegen Rumpf ──");
{
  resetRights();
  await apply(addMsg(recordFor(grant)), member.deviceId);
  ok(getMemberRoomRights(SPACE, ROOM, member.deviceId) !== null, "Ausgangslage steht wieder");

  // Die Nachricht nennt ein anderes Haus als der Umschlag → keine Antwort.
  sendAttempts.length = 0;
  await apply(requestMsg(member.deviceId, OTHER_SPACE), member.deviceId, SPACE);
  ok(sendAttempts.length === 0, "Nachricht nennt ein anderes Haus als der Umschlag → keine Antwort");

  // Und der Merge hängt am UMSCHLAG, nicht am Rumpf: ein Mitglied schickt einen
  // Datensatz für ein ANDERES Haus — mit einem Nachweis, der aufgeht (unser
  // Gründer hat ihn wirklich für jenes Haus signiert). Er darf hier trotzdem
  // nicht landen, sonst legte ein Mitglied über den Umschlag eines Hauses
  // Einträge in jedem anderen an (die Klasse aus 1051a; die Töpfe sind
  // hausübergreifend). Diese Prüfung MUSS mit einem passenden Nachweis fahren:
  // mit einem unpassenden fiele sie schon an der Unterschrift, und dann misst
  // sie die Haus-Bindung gar nicht mehr.
  const foreignGrant = await createRoomRightsGrant({
    spaceId: OTHER_SPACE, roomId: ROOM, targetDeviceId: member.deviceId,
    rights: RIGHTS, updatedAt: iso(T0 + 60_000), founderId: founder.deviceId, allowTouch: false,
  });
  ok(!!foreignGrant, "Nachweis für das FREMDE Haus ist echt signiert");
  await apply(addMsg({
    spaceId: OTHER_SPACE, id: RID, roomId: ROOM, memberDeviceId: member.deviceId,
    ...RIGHTS, updatedAt: iso(T0 + 60_000), grant: foreignGrant,
  }, OTHER_SPACE), member.deviceId, SPACE);
  ok(getMemberRoomRights(OTHER_SPACE, ROOM, member.deviceId) === null,
    "Datensatz für ein anderes Haus als der Umschlag landet NICHT");

  // Unbekanntes Haus im Umschlag → fail-closed (S10), auch für ein Mitglied.
  sendAttempts.length = 0;
  await apply(requestMsg(member.deviceId, OTHER_SPACE), member.deviceId, OTHER_SPACE);
  ok(sendAttempts.length === 0, "unbekanntes Haus → keine Antwort (fail-closed)");

  // Leere Absender-Id (Umschlag ohne `sender_device_id`) → Nein.
  // Der Merge-Teil fährt einen ECHT passenden Nachweis (frisch signiert, mit
  // dem dritten Häkchen und neuerem Zeitstempel): mit einem unpassenden fiele
  // er schon an der Unterschrift und würde die Absender-Frage gar nicht messen.
  resetRights();
  await apply(addMsg(recordFor(grant)), member.deviceId);
  ok(getMemberRoomRights(SPACE, ROOM, member.deviceId)?.canDelete === false, "Ausgangslage steht");

  const laterGrant = await createRoomRightsGrant({
    spaceId: SPACE, roomId: ROOM, targetDeviceId: member.deviceId,
    rights: { canSee: true, canUpload: true, canDelete: true },
    updatedAt: iso(T0 + 120_000), founderId: founder.deviceId, allowTouch: false,
  });
  ok(!!laterGrant, "neuerer Nachweis mit dem dritten Häkchen ist echt signiert");
  const laterMsg = addMsg(recordFor(laterGrant, iso(T0 + 120_000),
    { canSee: true, canUpload: true, canDelete: true }));

  sendAttempts.length = 0;
  await apply(requestMsg(member.deviceId), "");
  ok(sendAttempts.length === 0, "leere Absender-Id → keine Antwort");
  await apply(laterMsg, "");
  ok(getMemberRoomRights(SPACE, ROOM, member.deviceId)?.canDelete === false,
    "leere Absender-Id → kein Merge, auch mit gültigem Nachweis");

  // Gegenrichtung: dasselbe Paket mit echtem Absender greift — sonst hinge die
  // Prüfung oben daran, dass der Nachweis ohnehin nicht durchkommt.
  await apply(laterMsg, member.deviceId);
  ok(getMemberRoomRights(SPACE, ROOM, member.deviceId)?.canDelete === true,
    "dasselbe Paket mit echtem Absender greift");
}

console.warn = realWarn;
if (failed) { console.error(`\nFEHLGESCHLAGEN (${failed})`); process.exit(1); }
console.log("\nAlle Checks bestanden.");
