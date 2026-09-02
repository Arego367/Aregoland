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
//   :201 zurueck auf `isSenderAccountBound`          4 von 4 rot  (14 Pruefungen)
//   Anker aus `verifyRosterAttestation` heraus       4 von 4 rot  ( 6 Pruefungen)
//   Filter JE GERAET auf die ganze Liste gelockert   4 von 4 rot  ( 6 Pruefungen)
//   726 (Familien-Verbund) aus dem Index heraus      4 von 4 rot  ( 3 Pruefungen)
//   693 zurueck in den Beweis-Modus                  4 von 4 rot  ( 2 Pruefungen)
// Jeder Mutant wurde vor dem Lesen seines Ergebnisses im Baum nachgewiesen —
// ein Mutant, der nicht greift, meldet dasselbe Gruen wie ein heiler Riegel.
// Der erste ist woertlich der Stand, den 1501d gemessen hat. Der VORLETZTE haelt
// die Gegenrichtung: ohne ihn koennte ein Riegel gut aussehen, der den ehrlichen
// Verwalter mitnimmt.
//
// DER LETZTE HAENGT SEIT 1559 GANZ AN ABSCHNITT 7b — und das ist der Satz, der
// hier fehlen wuerde, wenn ihn jemand fuer redundant haelt. Die Zeile stammt aus
// 1501k; damals fing der Abschnitt 7 den Mutanten selbst. Seit 1559 kann er das
// nicht mehr: er legt seine Kontakte ohne `accountKeyCert` ab, und der Index
// liest nur belegte Anker — der erschlichene kommt in KEINEM Modus mehr hinein.
// 7b legt den Beleg von Hand daneben und ist damit die einzige Lage, in der der
// volle Index ueberhaupt noch vereinigt. Gemessen 1559w: derselbe Mutant gegen
// alle 13 Laeufe, die `provenOnly` oder `isSenderAccountProven` anfassen — genau
// DIESER eine rot, die anderen 12 gruen (darunter
// tests/contact-roster-attestation.smoke.mjs, das die Zeile bis 1559 mit hielt
// und es seitdem nicht mehr tut). Wer 7b ausbaut, weil der Beleg dort
// „unrealistisch" von Hand gesetzt ist, nimmt dem 693-Riegel seinen letzten
// Waechter — und nichts wird dabei rot.
//
// DER DRITTE IST DER, DEN DIESER LAUF FAST NICHT GEHABT HAETTE (Befund 1501k).
// Was den Bypass bei einer behaupteten Liste haelt, ist am Ende nicht der
// Beweis selbst, sondern der Filter JE GERAET in `person-identity.ts`: die
// Liste des Angreifers IST beglaubigt — fuer seine eigenen Geraete —, und das
// Verwalter-Geraet liegt unbeglaubigt daneben im selben Eintrag. Wer den Filter
// auf die ganze Liste lockert (`attestedIds.length ? r.devices : []`, der
// naheliegende Vereinfachungs-Griff), oeffnet den Bypass wieder.
// Gemessen, an zwei Staenden, weil die Antwort davon abhaengt:
//   * am Stand des Befunds (`d5a24904`, vor 1500n): ohne Abschnitt 4b bleibt
//     der Lauf GRUEN, mit ihm 2 rot. Der Befund war also richtig.
//   * auf dem Stand danach (mit 1500n): auch ohne 4b 4 rot, mit ihm 6.
// 1500n hat die Deckung im Vorbeigehen verbreitert — es haelt seitdem ein
// durchgefallenes Geraet nur noch SEINEN Beweis auf, nicht den der Liste, und
// damit erreicht auch die Fassung MIT Zertifikat den Filter. Sich darauf zu
// verlassen waere aber Zufall: Abschnitt 4b greift an BEIDEN Staenden.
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
//     Einen DRITTEN Traeger gibt es (der Gruppen-Beleg aus `group-actor-proof`
//     traegt das ehrliche Zweitgeraet allein, gemessen vom Tester in 1501k).
//     Er steht hier bewusst nicht: welche Traeger man sich zurechnet, entscheidet
//     das Deckblatt der Restflaeche, nicht dieser Lauf.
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

const { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk, signData } =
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
 * Eine `device_roster`-Nachricht VON HAND bauen — die kanonischen Formen aus
 * `device-roster-share.ts` gespiegelt.
 *
 * WARUM ES BEIDES BRAUCHT, den echten Sende-Weg und diesen hier. Der echte Weg
 * (`buildMyDeviceRosterMessage`) gehoert zu den EHRLICHEN Verfassungen: nur er
 * zeigt, wenn Sende- und Empfangs-Seite auseinanderdriften. Fuer die ANGRIFFE
 * taugt er nicht — ein Angreifer schreibt seinen eigenen Client und ist an
 * unseren Absende-Weg nicht gebunden. Gemessen: eine Liste, in der das
 * eingekopierte Fremd-Geraet KEINE Beglaubigung traegt, kommt aus
 * `buildMyDeviceRosterMessage` gar nicht heraus (der Eintrag faellt vorher
 * weg) — genau die Verfassung, die 1501k als Luecke gefunden hat. Wer nur mit
 * dem ehrlichen Weg angreift, misst die Grenzen des eigenen Absenders, nicht
 * die des Riegels.
 */
function canonicalRoster(devices, updatedAt) {
  const sorted = [...devices]
    .map((d) => ({ deviceId: d.deviceId, publicKeyJwk: d.publicKeyJwk, isMain: d.isMain === true }))
    .sort((a, b) => (a.deviceId < b.deviceId ? -1 : a.deviceId > b.deviceId ? 1 : 0));
  return JSON.stringify({ devices: sorted, updatedAt });
}
function canonicalAttestation(senderDeviceId, devices, updatedAt) {
  // Nur Geraete MIT Beglaubigung — `attestableDevices`. Die Menge folgt dem
  // Inhalt und steht darum nicht in der Nachricht.
  const sorted = devices
    .filter((d) => !!d.deviceId && !!d.publicKeyJwk && !!d.accountKeyCert)
    .map((d) => ({
      id: d.deviceId,
      key: JSON.stringify({ kty: d.publicKeyJwk?.kty, crv: d.publicKeyJwk?.crv, x: d.publicKeyJwk?.x, y: d.publicKeyJwk?.y }),
      cert: d.accountKeyCert,
      main: d.isMain === true,
    }))
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return "aregoland-contact-device-roster:v1:" + JSON.stringify({ sender: senderDeviceId, devices: sorted, updatedAt });
}
/** `devices` sind rohe Eintraege; `signer` das Geraet, das ausliefert. */
async function forgeRoster(signer, acct, signerCert, devices, updatedAt = STAMP) {
  const canonical = canonicalRoster(devices, updatedAt);
  const asKey = (jwk) => ({ keyType: "jwk", privateKeyJwk: jwk });
  return {
    _t: "device_roster",
    senderDeviceId: signer.deviceId,
    devices,
    updatedAt,
    signature: await signData(asKey(signer.privateKeyJwk), canonical),
    accountKeyJwk: acct.publicKeyJwk,
    accountSignature: await signData(asKey(acct.privateKeyJwk), canonical),
    accountKeyCert: signerCert,
    rosterAttestation: await signData(asKey(acct.privateKeyJwk), canonicalAttestation(signer.deviceId, devices, updatedAt)),
  };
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

// ── 4b. WEG 1 OHNE Beglaubigung am Fremd-Geraet — die Luecke aus 1501k ──────
// Der Unterschied zu 4 ist eine einzige weggelassene Beglaubigung, und er
// verschiebt, WAS den Riegel haelt:
//   mit Beglaubigung  → das Fremd-Geraet faellt an Glied 4 → beglaubigt=[Angreifer]
//   ohne Beglaubigung → es faellt schon aus `attestableDevices` → beglaubigt=[Angreifer]
// In BEIDEN Faellen bleibt seit 1500n eine beglaubigte Liste uebrig, in der das
// VERWALTER-Geraet unbeglaubigt mitliegt. Was die beiden auseinanderhaelt, ist
// allein der Filter JE GERAET in `person-identity.ts` — ein auf die ganze Liste
// gelockerter Filter (`attestedIds.length ? r.devices : []`) oeffnet den Bypass
// wieder. Genau das misst dieser Abschnitt; ohne ihn bliebe der Lauf gruen.
{
  await asChild(gHandy.deviceId, [mallory.deviceId]);
  const bare = await forgeRoster(mallory, attacker.acct, attacker.certs[mallory.deviceId], [
    { deviceId: mallory.deviceId, publicKeyJwk: mallory.publicKeyJwk, isMain: true, updatedAt: STAMP, accountKeyCert: attacker.certs[mallory.deviceId] },
    // Das Verwalter-Geraet OHNE jede Beglaubigung — der Angreifer laesst sie weg.
    { deviceId: gHandy.deviceId, publicKeyJwk: gHandy.publicKeyJwk, isMain: false, updatedAt: STAMP },
  ]);
  ok(await handleIncomingDeviceRoster(mallory.deviceId, bare), "Weg 1 ohne Beglaubigung: faellt nicht still durch (P16)");
  const stored = JSON.parse(store.get("aregoland_contact_device_rosters") ?? "{}")[mallory.deviceId] ?? {};
  // Die Vorbedingung MESSEN, nicht annehmen: liegt das Verwalter-Geraet wirklich
  // im selben Eintrag, und ist der Eintrag wirklich beglaubigt? Sonst prueft die
  // Zeile darunter eine Lage, die es gar nicht gibt.
  ok((stored.devices ?? []).some((d) => d.deviceId === gHandy.deviceId),
     "Vorbedingung: das Verwalter-Geraet liegt im Eintrag des Angreifers");
  ok((stored.attested ?? []).length > 0 && !(stored.attested ?? []).includes(gHandy.deviceId),
     "Vorbedingung: der Eintrag ist beglaubigt — aber NICHT fuer das Verwalter-Geraet");
  ok(!isSenderMyGuardian(gHandy.deviceId, mallory.deviceId), "WEG 1 ohne Beglaubigung → KEIN Bypass (Filter je Geraet)");
  ok(gate(gHandy.deviceId, mallory.deviceId, "w1c") !== "apply", "WEG 1 ohne Beglaubigung → kein apply");
}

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

// ── 6b. WEG 2α in den drei uebrigen Verfassungen (1501k) ────────────────────
// Alle drei sind Lagen, in denen die ALTE Zeile ja sagte — sie gehoeren also
// dazu, auch wenn sie heute gleich enden. Ohne Verwalter-Liste beim Kind, mit
// unbeglaubigter Verwalter-Liste, und beim gesperrten Kind.
{
  const legacy = { ...guardian.msg };
  delete legacy.rosterAttestation;

  await asChild(gHandy.deviceId, [mallory.deviceId]);
  ok(await handleIncomingDeviceRoster(mallory.deviceId, guardian.msg), "Weg 2α ohne Verwalter-Liste: weitergereicht, angenommen");
  ok(!isSenderMyGuardian(gHandy.deviceId, mallory.deviceId), "WEG 2α, Verwalter-Liste FEHLT → KEIN Bypass");

  await asChild(gHandy.deviceId, [mallory.deviceId]);
  ok(await handleIncomingDeviceRoster(gHandy.deviceId, legacy), "Vorbedingung: unbeglaubigte Verwalter-Liste liegt vor");
  ok(await handleIncomingDeviceRoster(mallory.deviceId, guardian.msg), "Weg 2α daneben: weitergereicht, angenommen");
  ok(!isSenderMyGuardian(gHandy.deviceId, mallory.deviceId), "WEG 2α, Verwalter-Liste UNBEGLAUBIGT → KEIN Bypass");

  await asChild(gHandy.deviceId, [mallory.deviceId], { fsk: 6 });
  ok(await handleIncomingDeviceRoster(gHandy.deviceId, guardian.msg), "Vorbedingung: echte Verwalter-Liste liegt vor");
  ok(await handleIncomingDeviceRoster(mallory.deviceId, guardian.msg), "Weg 2α beim gesperrten Kind: weitergereicht, angenommen");
  ok(!isSenderMyGuardian(gHandy.deviceId, mallory.deviceId), "WEG 2α beim gesperrten Kind → KEIN Bypass");
  ok(gate(gHandy.deviceId, mallory.deviceId, "w2c") === "dropped", "WEG 2α beim gesperrten Kind → dropped (nicht apply)");
}

// ── 7. WEG 2β — der Konto-Schluessel des Verwalters am Angreifer ────────────
// Die Vorbedingung aus 1501d von Hand gesetzt: BEIDE Kontakte tragen denselben
// Konto-Schluessel (beim Angreifer erschlichen — beim Erst-Koppeln wurde der
// KONTO-Schluessel nicht gegen die Kennung geprueft, 1500a).
//
// SEIT 1559 IST DAS DIE WURZEL, NICHT MEHR NUR DER BYPASS: ein Anker zaehlt im
// Personen-Index nur noch mit seinem Beleg (`accountKeyCert`), und den kann sich
// der Angreifer nicht besorgen. Der erschlichene Anker vereinigt darum auch im
// VOLLEN Index nicht mehr — die Zeile darunter sagte bis 1559 das Gegenteil.
await asChild(gHandy.deviceId, [mallory.deviceId]);
store.set("aregoland_contacts", JSON.stringify([
  { deviceId: gHandy.deviceId, displayName: "Mama", addedAt: "2026-01-01T00:00:00.000Z", accountKeyJwk: guardian.acct.publicKeyJwk },
  { deviceId: mallory.deviceId, displayName: "M", addedAt: "2026-01-01T00:00:00.000Z", accountKeyJwk: guardian.acct.publicKeyJwk },
]));
{
  const full = buildPersonIndex({ provenOnly: false, claimsOk: "Test: volle Fassung (Anzeige/Zuordnung)" });
  ok(full.personIdOf(mallory.deviceId) !== full.personIdOf(gHandy.deviceId),
     "1559: der erschlichene Anker vereinigt nicht mehr, auch nicht im vollen Index");
}
ok(!isSenderMyGuardian(gHandy.deviceId, mallory.deviceId), "WEG 2β (erschlichener Konto-Schluessel) → KEIN Bypass");
ok(gate(gHandy.deviceId, mallory.deviceId, "w2b") !== "apply", "WEG 2β → kein apply");

// ── 7b. WEG 2β, zweite Lage: der Bypass darf auch am VOLLEN Index nicht haengen
// Die Zeile oben hat mit 1559 ihre Schaerfe verloren: „kein Bypass" ist auch
// wahr, wenn im vollen Index ohnehin nichts mehr zusammenkommt. Was 1501 hier
// festnagelte — dass `isSenderMyGuardian` den BEWEIS-Modus fragt und nicht den
// vollen Index —, braucht darum weiter eine Lage, in der der volle Index sehr
// wohl vereinigt. Der Beleg wird dafuer von Hand danebengelegt; ueber den echten
// Weg ist das seit 1559 unerreichbar (dazu muesste Mallory den privaten
// Geraete-Schluessel der Mutter halten), und genau darum steht diese Lage hier
// als Waechter ueber der Zeile und nicht als Angriff.
await asChild(gHandy.deviceId, [mallory.deviceId]);
store.set("aregoland_contacts", JSON.stringify([
  { deviceId: gHandy.deviceId, displayName: "Mama", addedAt: "2026-01-01T00:00:00.000Z", accountKeyJwk: guardian.acct.publicKeyJwk, accountKeyCert: "beleg" },
  { deviceId: mallory.deviceId, displayName: "M", addedAt: "2026-01-01T00:00:00.000Z", accountKeyJwk: guardian.acct.publicKeyJwk, accountKeyCert: "beleg" },
]));
{
  const full = buildPersonIndex({ provenOnly: false, claimsOk: "Test: volle Fassung (Anzeige/Zuordnung)" });
  ok(full.personIdOf(mallory.deviceId) === full.personIdOf(gHandy.deviceId),
     "Vorbedingung: im VOLLEN Index sind beide dieselbe Person (Hebel 693 lebt dort)");
}
ok(!isSenderMyGuardian(gHandy.deviceId, mallory.deviceId), "WEG 2β am vollen Index → KEIN Bypass");
ok(gate(gHandy.deviceId, mallory.deviceId, "w2b2") !== "apply", "WEG 2β am vollen Index → kein apply");

console.log(failed ? `\n${failed} Fehler` : "\nAlle Pruefungen gruen");
process.exit(failed ? 1 : 0);
