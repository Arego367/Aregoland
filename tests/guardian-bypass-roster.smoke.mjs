// Verwalter-Bypass ueber die geteilte Geraete-Liste (Aufgabe 1501).
//
// `isSenderMyGuardian` (share-consent.ts) loest die eine Ausnahme aus, bei der
// Geteiltes OHNE Rueckfrage sofort hineingeht — auch bei einem gesperrten Kind
// (FSK 6), das gar keine Rueckfrage beantworten koennte. Wer diesen Bypass
// bekommt, steht im geschuetzten Bereich eines Minderjaehrigen (**R2**).
//
// Gemessen in 1501d gegen den damaligen Stand: der Bypass war ueber ZWEI Wege
// offen, und beide gingen ueber den Personen-Index:
//   Weg 1  ein Kontakt traegt das Verwalter-Geraet in seine EIGENE Liste
//          (1414bn) — griff im Fenster, in dem die echte Verwalter-Liste beim
//          Kind fehlt, und das ist jedes frische Kind-Geraet.
//   Weg 2α ein Kontakt reicht die ECHTE Verwalter-Liste ueber seine eigene
//          Leitung weiter; ueber das ZWEITgeraet des Verwalters (das beim Kind
//          nie selbst sprechen kann) lief es am Hebel-2-Veto vorbei.
//   Weg 2β dasselbe Weiterreichen bindet den KONTO-Schluessel des Verwalters an
//          den Weiterreichenden (Hebel 693) — ohne Veto, dauerhaft.
//
// Dieser Lauf nagelt die BERECHTIGUNGS-Seite fest: was `isSenderMyGuardian` und
// `gateIncomingShare` am Ende sagen. Der Unterbau (Beglaubigung der Liste,
// Beweis-Modus des Index) haengt in `contact-roster-attestation.smoke.mjs`.
// Beide zusammen, weil eine gruene Zeile dort nichts darueber sagt, ob DIESE
// Zeile den Beweis-Modus auch benutzt — genau die Luecke, die 1501 ausmacht.
//
// Gegenprobe in JEDER Verfassung (**A9**): der EHRLICHE Verwalter muss weiter
// durchkommen, am Erst- UND am Zweitgeraet. Ein Riegel, der den Bypass schliesst
// und den ehrlichen Verwalter am Zweitgeraet mitnimmt, ist keine Reparatur —
// er ist ein zweites Loch (Kind erreicht seinen Verwalter nicht mehr).
//
// GEMESSEN AM STAND VOM 02.09.2026: alle drei Wege sind ZU. Geschlossen hat sie
// nicht diese Aufgabe, sondern der Umbau aus 1500 — die geteilte Liste traegt
// seither eine Beglaubigung je Geraet, und `isSenderMyGuardian` fragt seit
// 1500b den BEWEIS-Modus des Index (`isSenderAccountProven`) statt des vollen.
// Dieser Lauf ist der Nagel darunter: er faehrt die drei Wege aus 1501d gegen
// die Berechtigungs-Zeile und wird rot, wenn einer davon zurueckkommt.
//
// WIE VERLAESSLICH — gemessen, nicht geschaetzt:
//   heiler Baum                                     12 von 12 Laeufen gruen
//   :201 zurueck auf `isSenderAccountBound`          4 von 4 rot  (8 Pruefungen)
//   693 zurueck in den Beweis-Modus                  4 von 4 rot  (2 Pruefungen)
//   Anker aus `verifyRosterAttestation` heraus       4 von 4 rot  (2 Pruefungen)
//   726 (Familien-Verbund) aus dem Index heraus      4 von 4 rot  (3 Pruefungen)
// Jeder Mutant wurde vor dem Lesen seines Ergebnisses im Baum nachgewiesen —
// ein Mutant, der nicht greift, meldet dasselbe Gruen wie ein heiler Riegel.
// Der erste ist der wichtige: er ist woertlich der Stand, den 1501d gemessen
// hat, und die 8 roten Pruefungen sind genau dessen Befund. Der LETZTE haelt die
// Gegenrichtung — ohne ihn koennte ein Riegel gut aussehen, der den ehrlichen
// Verwalter mitnimmt.
//
// ZWEI RESTFLAECHEN (**P14**), beide gemessen und beide NICHT von diesem Lauf
// festgenagelt — wer hier Deckung vermutet, irrt sich:
//
//  1. AUSWAERTS. Der VOLLE Index vereinigt weiter; dort ist die Behauptung
//     Absicht (Anzeige/Zuordnung). Wo an ihm SENDE-ZIELE haengen, geht damit
//     etwas ueber ein Kind hinaus, ohne dass je eine Berechtigung gefragt wurde
//     (`familyRewardTargets` gemessen; Familien-Runde in `App.tsx` und
//     Gruppen-Klingeln am Code gelesen). Eigene Klasse, eigenes Deckblatt.
//
//  2. DIE UMGEDREHTE FEHLERRICHTUNG. Ohne Beglaubigung UND ohne 726 verliert der
//     EHRLICHE Verwalter am Zweitgeraet den Bypass — beim gesperrten Kind wird
//     daraus `dropped`, es sieht also gar nichts. Vor 1500b sagte
//     `isSenderAccountBound` in derselben Verfassung noch `true`; das ist ein
//     Rueckschritt gegen den ausgelieferten Stand, nicht nur eine Luecke.
//     Hergestellt wird die Verfassung von 834o selbst (Fingerabdruck-Konto vor
//     seinem Einrichtungs-Moment) und von einer stehengebliebenen Beglaubigung.
//     Hier ABSICHTLICH nicht als Zusicherung festgehalten: eine Zeile auf den
//     heutigen Zustand wuerde beim Reparieren rot und den Deploy aufhalten.
//     Festgehalten ist die Bedingung, die halten muss — EINE der beiden Quellen
//     reicht, und das gilt auch beim gesperrten Kind (Abschnitt 3b).
//
// Laeuft als:  npx tsx tests/guardian-bypass-roster.smoke.mjs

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
const listeners = new Map();
globalThis.addEventListener = (t, fn) => { if (!listeners.has(t)) listeners.set(t, new Set()); listeners.get(t).add(fn); };
globalThis.removeEventListener = (t, fn) => { listeners.get(t)?.delete(fn); };
globalThis.dispatchEvent = (ev) => { for (const fn of listeners.get(ev.type) ?? []) fn(ev); return true; };

const { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk } =
  await import("../src/app/auth/crypto.ts");
const { ensureAccountKeyCert } = await import("../src/app/lib/account-key-cert.ts");
const { buildMyDeviceRosterMessage, handleIncomingDeviceRoster } =
  await import("../src/app/lib/device-roster-share.ts");
const { buildPersonIndex, registerFamilyVerbund, clearFamilyVerbuende } =
  await import("../src/app/lib/person-identity.ts");
const { isSenderMyGuardian, gateIncomingShare } = await import("../src/app/lib/share-consent.ts");

let failed = 0;
function ok(cond, msg) { if (!cond) { console.error("FAIL:", msg); failed++; } else console.log("ok:", msg); }

const STAMP = "2026-02-01T00:00:00.000Z";

/** Ein frisches Geraet: Schluesselpaar + selbst-zertifizierende Kennung. */
async function newDevice() {
  const pair = await generateIdentityKeyPair();
  const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(pair);
  return { deviceId: await deriveDeviceIdFromJwk(publicKeyJwk), publicKeyJwk, privateKeyJwk };
}

/**
 * Eine ganze Person aufbauen und ihre `device_roster`-Nachricht ueber den
 * ECHTEN Sende-Weg bauen lassen — nicht ueber eine nachgebaute kanonische Form,
 * sonst pruefte der Lauf nur zwei Kopien derselben Idee gegeneinander.
 */
async function buildPerson(deviceCount) {
  const devices = [];
  for (let i = 0; i < deviceCount; i++) devices.push(await newDevice());
  const acct = await exportKeyPairAsJWK(await generateIdentityKeyPair());
  const asDevice = (d, extra = {}) => store.set("aregoland_identity", JSON.stringify({
    deviceId: d.deviceId, publicKeyJwk: d.publicKeyJwk, privateKeyJwk: d.privateKeyJwk,
    keyType: "jwk", createdAt: "2026-01-01T00:00:00.000Z", ...extra,
  }));

  const certs = {};
  store.set("aregoland_account_key", JSON.stringify({ publicKeyJwk: acct.publicKeyJwk, privateKeyJwk: acct.privateKeyJwk, createdAt: "2026-01-01T00:00:00.000Z" }));
  for (const d of [...devices.slice(1), devices[0]]) {
    asDevice(d);
    store.delete("aregoland_account_key_cert");
    certs[d.deviceId] = await ensureAccountKeyCert({ allowTouch: false });
  }

  asDevice(devices[0], { isMainDevice: true });
  const roster = {};
  for (const [i, d] of devices.entries()) {
    roster[d.deviceId] = { deviceId: d.deviceId, publicKeyJwk: d.publicKeyJwk, isMain: i === 0, updatedAt: STAMP, accountKeyCert: certs[d.deviceId] };
  }
  store.set("aregoland_account_devices", JSON.stringify(roster));
  store.set("aregoland_account_devices_share_at", STAMP);
  store.delete("aregoland_account_devices_share_sig");
  const msg = await buildMyDeviceRosterMessage();
  return { devices, acct, certs, msg };
}

/**
 * Die Welt des KINDES: eigene Identitaet mit `is_child`, der bezeugte
 * Verwalter-Anker (out-of-band, nicht faelschbar), Kontakte, FSK-Stufe.
 */
async function asChild(guardianId, contactIds, opts = {}) {
  clearFamilyVerbuende();
  const me = await newDevice();
  store.clear();
  store.set("aregoland_identity", JSON.stringify({
    deviceId: me.deviceId, publicKeyJwk: me.publicKeyJwk, privateKeyJwk: me.privateKeyJwk,
    keyType: "jwk", createdAt: "2026-01-01T00:00:00.000Z",
    is_child: true, guardians: [guardianId],
  }));
  store.set("aregoland_guardian_anchors", JSON.stringify([{ id: guardianId, updatedAt: "2026-01-01T00:00:00.000Z" }]));
  store.set("aregoland_contacts", JSON.stringify(
    contactIds.map((id) => ({ deviceId: id, displayName: "X", addedAt: "2026-01-01T00:00:00.000Z" })),
  ));
  store.set("aregoland_fsk", JSON.stringify({ level: opts.fsk ?? 12, verified: true }));
  return me;
}

/** Was das Gate zu einem Paket dieses Absenders sagt. */
function gate(fromDeviceId, peerId, objectId) {
  return gateIncomingShare({
    kind: "shopping_list", objectId, fromDeviceId, peerId,
    title: "Einkauf", payload: { id: objectId, items: [] },
  });
}

// ── Die Personen bauen (jede in ihrer eigenen localStorage-Welt) ─────────────
store.clear();
const guardian = await buildPerson(2);           // Verwalter: Handy + PC
const [gHandy, gPc] = guardian.devices;
ok(!!guardian.msg?.rosterAttestation, "Vorbedingung: der ehrliche Verwalter legt den Beweis bei");

store.clear();
const attacker = await buildPerson(1);           // ein Kontakt des Kindes
const [mallory] = attacker.devices;

// Weg 1: der Angreifer stellt das Verwalter-Geraet neben seines und
// unterschreibt ECHT mit seinem eigenen Schluessel (1414bn).
store.set("aregoland_account_devices", JSON.stringify({
  [mallory.deviceId]: { deviceId: mallory.deviceId, publicKeyJwk: mallory.publicKeyJwk, isMain: true, updatedAt: STAMP, accountKeyCert: attacker.certs[mallory.deviceId] },
  [gHandy.deviceId]: { deviceId: gHandy.deviceId, publicKeyJwk: gHandy.publicKeyJwk, isMain: false, updatedAt: STAMP, accountKeyCert: guardian.certs[gHandy.deviceId] },
}));
store.delete("aregoland_account_devices_share_sig");
const claimMsg = await buildMyDeviceRosterMessage();
ok(claimMsg?.devices?.length === 2, "Vorbedingung Weg 1: die behauptete Liste fuehrt das Verwalter-Geraet mit");

// ── 1. Der EHRLICHE Verwalter am Erstgeraet ──────────────────────────────────
await asChild(gHandy.deviceId, [mallory.deviceId]);
ok(isSenderMyGuardian(gHandy.deviceId, gHandy.deviceId), "ehrlicher Verwalter am Erstgeraet → Bypass");
ok(gate(gHandy.deviceId, gHandy.deviceId, "l1") === "apply", "ehrlicher Verwalter am Erstgeraet → apply");

// ── 2. Der EHRLICHE Verwalter am ZWEITgeraet (ueber die beglaubigte Liste) ───
await asChild(gHandy.deviceId, [mallory.deviceId]);
ok(await handleIncomingDeviceRoster(gHandy.deviceId, guardian.msg), "Verwalter-Liste kommt an");
ok(isSenderMyGuardian(gHandy.deviceId, gPc.deviceId), "ehrlicher Verwalter am Zweitgeraet → Bypass (beglaubigte Liste traegt)");
ok(gate(gHandy.deviceId, gPc.deviceId, "l2") === "apply", "ehrlicher Verwalter am Zweitgeraet → apply");

// ── 3. Der EHRLICHE Verwalter am Zweitgeraet OHNE Beweis, mit 726 ───────────
// Alt-Stand / Fingerabdruck-Konto vor seinem Einrichtungs-Moment: die Liste
// traegt keine Beglaubigung. Dann traegt der Familien-Verbund (server-autoritativ).
{
  const legacy = { ...guardian.msg };
  delete legacy.rosterAttestation;
  await asChild(gHandy.deviceId, [mallory.deviceId]);
  ok(await handleIncomingDeviceRoster(gHandy.deviceId, legacy), "Vorbedingung: Liste ohne Beweis kommt an");
  // WAS DIESE ZEILE NICHT SAGT — die Restflaeche aus 1501e, gemessen:
  // Ohne Beweis UND ohne 726 verliert der ehrliche Verwalter am Zweitgeraet den
  // Bypass, und beim GESPERRTEN Kind (FSK 6) wird daraus `dropped` — es sieht
  // gar nichts. Das ist die umgedrehte Fehlerrichtung: vorher kam ein Fremder
  // durch, jetzt kommt der Verwalter nicht mehr durch. Gemessen (1501, eigenes
  // Deckblatt): `isSenderAccountBound` sagte in derselben Verfassung noch
  // `true`. Hier wird das NICHT festgenagelt — eine Zusicherung auf den
  // heutigen Zustand wuerde beim Reparieren rot und den Deploy aufhalten. Was
  // festgenagelt wird, ist die Bedingung, die halten MUSS: eine der beiden
  // Quellen reicht.
  const withoutVerbund = isSenderMyGuardian(gHandy.deviceId, gPc.deviceId);
  registerFamilyVerbund([[gHandy.deviceId, gPc.deviceId]]);
  ok(isSenderMyGuardian(gHandy.deviceId, gPc.deviceId), "Zweitgeraet ohne Beweis: der Familien-Verbund (726) traegt");
  ok(gate(gHandy.deviceId, gPc.deviceId, "l3") === "apply", "Zweitgeraet ohne Beweis, mit 726 → apply");
  console.log(`     (ohne 726 und ohne Beweis: ${withoutVerbund ? "Bypass" : "kein Bypass"} — Restflaeche 1501e)`);
  clearFamilyVerbuende();
}

// ── 3b. Das GESPERRTE Kind erreicht sein Verwalter-Zweitgeraet ──────────────
// Die schaerfste Verfassung der Gegenrichtung: bei FSK 6 gibt es kein `held`.
// Kommt der Verwalter nicht durch, wird sein Beitrag STILL verworfen — das Kind
// sieht nichts und kann nichts annehmen. Beide Traeger einzeln geprueft, damit
// nicht einer den Ausfall des anderen zudeckt.
{
  await asChild(gHandy.deviceId, [], { fsk: 6 });
  ok(await handleIncomingDeviceRoster(gHandy.deviceId, guardian.msg), "Vorbedingung: beglaubigte Verwalter-Liste kommt an");
  ok(gate(gHandy.deviceId, gPc.deviceId, "s1") === "apply",
     "gesperrtes Kind (FSK 6): Verwalter-Zweitgeraet traegt ueber die beglaubigte Liste");

  const legacy = { ...guardian.msg };
  delete legacy.rosterAttestation;
  await asChild(gHandy.deviceId, [], { fsk: 6 });
  ok(await handleIncomingDeviceRoster(gHandy.deviceId, legacy), "Vorbedingung: Liste ohne Beweis kommt an");
  registerFamilyVerbund([[gHandy.deviceId, gPc.deviceId]]);
  ok(gate(gHandy.deviceId, gPc.deviceId, "s2") === "apply",
     "gesperrtes Kind (FSK 6): Verwalter-Zweitgeraet traegt ueber 726");
  clearFamilyVerbuende();

  // Und das Erstgeraet haengt an KEINER der beiden — es traegt immer.
  await asChild(gHandy.deviceId, [], { fsk: 6 });
  ok(gate(gHandy.deviceId, gHandy.deviceId, "s3") === "apply",
     "gesperrtes Kind (FSK 6): Verwalter-Erstgeraet traegt ohne jede Quelle");
}

// ── 4. WEG 1 — behauptete Liste, Verwalter-Liste FEHLT (das offene Fenster) ──
await asChild(gHandy.deviceId, [mallory.deviceId]);
ok(await handleIncomingDeviceRoster(mallory.deviceId, claimMsg), "Weg 1: die behauptete Liste faellt nicht still durch (P16)");
ok(!isSenderMyGuardian(gHandy.deviceId, mallory.deviceId), "WEG 1 (Verwalter-Liste fehlt) → KEIN Bypass");
ok(gate(gHandy.deviceId, mallory.deviceId, "w1") !== "apply", "WEG 1 → kein apply");

// ── 5. WEG 1 beim GESPERRTEN Kind (FSK 6) — die schwerste Verfassung ────────
await asChild(gHandy.deviceId, [mallory.deviceId], { fsk: 6 });
ok(await handleIncomingDeviceRoster(mallory.deviceId, claimMsg), "Vorbedingung: behauptete Liste kommt an");
ok(!isSenderMyGuardian(gHandy.deviceId, mallory.deviceId), "WEG 1 beim gesperrten Kind → KEIN Bypass");
ok(gate(gHandy.deviceId, mallory.deviceId, "w1b") === "dropped", "WEG 1 beim gesperrten Kind → dropped (nicht apply)");

// ── 6. WEG 2α — die ECHTE Verwalter-Liste weitergereicht ────────────────────
await asChild(gHandy.deviceId, [mallory.deviceId]);
ok(await handleIncomingDeviceRoster(gHandy.deviceId, guardian.msg), "Vorbedingung: die echte Verwalter-Liste liegt beim Kind");
ok(await handleIncomingDeviceRoster(mallory.deviceId, guardian.msg), "Weg 2: die weitergereichte Liste faellt nicht still durch (P16)");
ok(!isSenderMyGuardian(gHandy.deviceId, mallory.deviceId), "WEG 2α (weitergereichte echte Liste) → KEIN Bypass");
ok(gate(gHandy.deviceId, mallory.deviceId, "w2a") !== "apply", "WEG 2α → kein apply");
// Gegenprobe zur Zeile darueber: der ehrliche Verwalter traegt in DIESER
// Verfassung weiter — sonst haette der Riegel ihn mitgenommen.
ok(isSenderMyGuardian(gHandy.deviceId, gHandy.deviceId), "Gegenprobe: ehrlicher Verwalter traegt trotz Weiterreichen (Erstgeraet)");
ok(isSenderMyGuardian(gHandy.deviceId, gPc.deviceId), "Gegenprobe: ehrlicher Verwalter traegt trotz Weiterreichen (Zweitgeraet)");

// ── 7. WEG 2β — der Konto-Schluessel des Verwalters am Angreifer ────────────
// Die Vorbedingung aus 1501d von Hand gesetzt: BEIDE Kontakte tragen denselben
// Konto-Schluessel (beim Angreifer erschlichen — beim Erst-Koppeln wird der
// KONTO-Schluessel nicht gegen die Kennung geprueft, 1500a).
await asChild(gHandy.deviceId, [mallory.deviceId]);
store.set("aregoland_contacts", JSON.stringify([
  { deviceId: gHandy.deviceId, displayName: "Mama", addedAt: "2026-01-01T00:00:00.000Z", accountKeyJwk: guardian.acct.publicKeyJwk },
  { deviceId: mallory.deviceId, displayName: "M", addedAt: "2026-01-01T00:00:00.000Z", accountKeyJwk: guardian.acct.publicKeyJwk },
]));
{
  const full = buildPersonIndex();
  ok(full.personIdOf(mallory.deviceId) === full.personIdOf(gHandy.deviceId),
     "Vorbedingung: im VOLLEN Index sind beide dieselbe Person (Hebel 693 lebt dort)");
}
ok(!isSenderMyGuardian(gHandy.deviceId, mallory.deviceId), "WEG 2β (erschlichener Konto-Schluessel) → KEIN Bypass");
ok(gate(gHandy.deviceId, mallory.deviceId, "w2b") !== "apply", "WEG 2β → kein apply");

console.log(failed ? `\n${failed} Fehler` : "\nAlle Pruefungen gruen");
process.exit(failed ? 1 : 0);
