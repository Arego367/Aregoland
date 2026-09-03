// Beglaubigung der geteilten Kontakt-Geraete-Liste (Aufgabe 1500).
//
// Die geteilte Liste beantwortet seit 1500 ZWEI Fragen, die ihre alten
// Signaturen nicht beantworten konnten — beide in EINER Unterschrift
// (`rosterAttestation`):
//   • WER sind die aufgefuehrten Geraete? (Beglaubigung je Geraet, 1414bn)
//   • WESSEN Liste ist das? (Absender-Kennung in der signierten Form, 1477x/1501d)
//
// Was dieser Lauf festnagelt:
//   1. Ehrliche Liste → beglaubigt; das Zweitgeraet ist im Beweis-Modus bewiesen.
//   2. Weiterreichen der ECHTEN Liste ueber eine fremde Leitung → kein Beweis
//      (Haelfte α), und der Konto-Schluessel wird NICHT gebunden (Haelfte β).
//   3. Fremdes Geraet in die eigene Liste kopieren (1414bn) → kein Beweis.
//   4. UEBERGANG: eine Liste ohne Beglaubigung faellt NICHT durch — sie wird
//      angenommen, gespeichert und benutzt, sie traegt nur keine Berechtigung
//      (P14/P16/S15). Der voile Index bleibt unveraendert.
//   5. Der nachtraegliche Beweis bei GLEICHEM Versions-Stempel kommt an — sonst
//      erreichte ein Fingerabdruck-Konto seinen Beweis nach dem Einrichtungs-
//      Moment nie, und niemand saehe es.
//   6. Ein NEUERER Stand ohne Beglaubigung raeumt den alten Beweis ab.
//   7. (1500n) Eine DURCHGEFALLENE Beglaubigung kostet nur ihr eigenes Geraet
//      den Beweis, nicht die ganze Liste — der ANKER bleibt die Ausnahme.
//   8. (1500p) Verwalter↔Kind in genau diesem Zustand, beide Lagen.
//
// WIE VERLAESSLICH — gemessen, nicht geschaetzt (1500a/1500n):
//   heiler Baum        12 von 12 Laeufen gruen (0 Fehlalarme)
//   Anker weg (Beweis)         3 rot   ← die tragende Zeile
//   Anker weg (Konto-Bindung)  1 rot   ← Stand vor 1500
//   Glied 4 ganz weg           4 rot   (1414bn, eingekopiertes Fremd-Geraet)
//   Glied 4 zurueck auf `return []`  4 rot  (Stand vor 1500n, davon 1 auf R2)
//   Anker-Ausnahme weg         2 rot
//   beglaubigte Listen aus dem Beweis-Modus  1 rot
//
// UND DREI MUTANTEN BLIEBEN GRUEN — das gehoert hierher, nicht weggelassen:
//   • `sender` aus der signierten Form nehmen  → gruen
//   • die Kette in der Konto-Bindung gegen die alte Signatur tauschen → gruen
// Diese zwei sind ZWEITE Riegel hinter dem Anker, und der Anker allein haelt.
// Wer hier aufraeumt: sie sind harmlos, der ANKER ist es nicht.
//
//   • 693 zurueck in den Beweis-Modus → gruen  (bis 1559 stand hier: 1 rot)
// Der dritte ist eine ANDERE Sorte Gruen und die gefaehrlichere zu lesen: nicht
// „ein zweiter Riegel haelt", sondern DIESER AUFBAU KENNT DEN SCHADEN NICHT MEHR.
// Abschnitt 10 legt seine Kontakte OHNE `accountKeyCert` ab; seit 1559 liest
// `readContactAccountKeys` nur belegte Anker, der erschlichene kommt also in
// KEINEM Modus mehr in den Index — die Zeile ist gruen, egal wo 693 steht.
// Gemessen 2x2 ueber den EXIT-CODE (ein Textmuster zaehlt hier falsch):
//   Filter an  / Hebel raus  0 rot      Filter an  / Hebel drin  0 rot
//   Filter aus / Hebel raus  1 rot      Filter aus / Hebel drin  2 rot
// Die untere Reihe ist die Gegenprobe, dass die Zeile NICHT tot ist — sie faellt
// sehr wohl, nur erst, wenn der Anker ueberhaupt hineinkommt.
// WER DIE 693-SCHRANKE BEWACHT SEHEN WILL: tests/guardian-bypass-roster.smoke.mjs,
// Abschnitt 7b — dort wird der Beleg von Hand danebengelegt, damit der Anker in
// den Index kommt. Derselbe Mutant gegen ALLE 208 `.mjs`-Eintraege des Gates:
// genau jener eine kippt, alle uebrigen bleiben gruen (Tester 1613 fuer die
// 203 unter `tests/`, 1477bp fuer die 5 unter `signaling-server/` — dort
// 5 von 5 gruen, mit wie ohne Mutant).
//
// DIE ZAHL DAVOR WAR ZWEIMAL EINE SELBSTAUSWAHL, und das ist der Grund, warum
// sie hier so ausfuehrlich steht:
//   „13 Laeufe, die `provenOnly`/`isSenderAccountProven` anfassen" (1559w)
//        — ausgesucht nach einem TEXTMUSTER. Ein Lauf, der die Schranke prueft,
//          ohne eines der beiden Woerter zu tragen, waere nie gefahren worden.
//   „203 bzw. 204 Eintraege unter `tests/`" (1559au)
//        — die Korrektur davon, ausgesucht nach dem VERZEICHNIS. Damit fielen
//          die 5 signaling-server-Laeufe heraus, ohne dass es jemandem auffiel.
// Beide Male war die Zahl richtig fuer die Menge, die sie gezaehlt hat, und
// beide Male war die Menge enger als die Behauptung. Erst gegen das GANZE
// Gate ist „der letzte Waechter" eine Aussage statt einer Formulierung.
// NICHT gemessen ist die Playwright-Haelfte; das schwaecht den Satz, aendert
// aber die Folgerung nicht (7b nicht ausbauen).
//
// Laeuft als:  npx tsx tests/contact-roster-attestation.smoke.mjs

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
const { buildPersonIndex } = await import("../src/app/lib/person-identity.ts");
const { getAttestedContactDevices } = await import("../src/app/lib/contact-device-rosters.ts");

let failed = 0;
function ok(cond, msg) { if (!cond) { console.error("FAIL:", msg); failed++; } else console.log("ok:", msg); }

const rosters = () => JSON.parse(store.get("aregoland_contact_device_rosters") ?? "{}");
// 1606m: ueber die API statt von der Platte. Der Schluss steht nicht mehr im
// Speicher — dort liegt der BELEG, und der Schluss entsteht fluechtig aus seiner
// Pruefung. Das ist zugleich die ehrlichere Messung: gelesen wird, was die App
// benutzt, nicht was auf der Platte steht.
const attestedOf = (id) => getAttestedContactDevices(id).map((d) => d.deviceId);
const contactsOf = () => JSON.parse(store.get("aregoland_contacts") ?? "[]");
const same = (a, b) => a.length === b.length && a.every((x) => b.includes(x));

/** Ein frisches Geraet: Schluesselpaar + selbst-zertifizierende Kennung. */
async function newDevice() {
  const pair = await generateIdentityKeyPair();
  const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(pair);
  return { deviceId: await deriveDeviceIdFromJwk(publicKeyJwk), publicKeyJwk, privateKeyJwk };
}

/**
 * Eine ganze Person aufbauen und ihre `device_roster`-Nachricht bauen lassen —
 * mit dem ECHTEN Sende-Weg (`buildMyDeviceRosterMessage`), nicht mit einer
 * nachgebauten kanonischen Form. Sonst pruefte der Lauf nur, dass zwei Kopien
 * derselben Idee zueinander passen, und ein Auseinanderdriften von Sende- und
 * Empfangs-Seite bliebe unsichtbar.
 */
async function buildPerson(deviceCount, stamps) {
  const devices = [];
  for (let i = 0; i < deviceCount; i++) devices.push(await newDevice());
  const acct = await exportKeyPairAsJWK(await generateIdentityKeyPair());
  const asDevice = (d, extra = {}) => store.set("aregoland_identity", JSON.stringify({
    deviceId: d.deviceId, publicKeyJwk: d.publicKeyJwk, privateKeyJwk: d.privateKeyJwk,
    keyType: "jwk", createdAt: "2026-01-01T00:00:00.000Z", ...extra,
  }));

  // Je Geraet seine EIGENE Beglaubigung ueber DENSELBEN Konto-Schluessel — das
  // ist Glied 4, und genau das kann kein Fremder fuer ein anderes Geraet tun.
  // Geraet 0 zuletzt, damit am Ende SEINE Beglaubigung im Speicher liegt (die
  // schickt der Absender nachrichten-weit mit).
  const certs = {};
  store.set("aregoland_account_key", JSON.stringify({ publicKeyJwk: acct.publicKeyJwk, privateKeyJwk: acct.privateKeyJwk, createdAt: "2026-01-01T00:00:00.000Z" }));
  for (const d of [...devices.slice(1), devices[0]]) {
    asDevice(d);
    store.delete("aregoland_account_key_cert");
    certs[d.deviceId] = await ensureAccountKeyCert({ allowTouch: false });
  }

  // Absender ist Geraet 0; die Konto-Geraete-Liste fuehrt alle.
  asDevice(devices[0], { isMainDevice: true });
  const msgs = [];
  for (const updatedAt of stamps) {
    const roster = {};
    for (const [i, d] of devices.entries()) {
      roster[d.deviceId] = { deviceId: d.deviceId, publicKeyJwk: d.publicKeyJwk, isMain: i === 0, updatedAt, accountKeyCert: certs[d.deviceId] };
    }
    store.set("aregoland_account_devices", JSON.stringify(roster));
    store.set("aregoland_account_devices_share_at", updatedAt);
    store.delete("aregoland_account_devices_share_sig");
    msgs.push(await buildMyDeviceRosterMessage());
  }
  return { devices, acct, certs, msg: msgs[0], msgs };
}

/** Empfaenger-Welt: eigene Identitaet, gegebene Kontakte, leerer Roster-Speicher. */
async function asReceiver(contactIds, opts = {}) {
  const me = await newDevice();
  store.clear();
  store.set("aregoland_identity", JSON.stringify({
    deviceId: me.deviceId, publicKeyJwk: me.publicKeyJwk, privateKeyJwk: me.privateKeyJwk,
    keyType: "jwk", createdAt: "2026-01-01T00:00:00.000Z",
    ...(opts.guardians ? { guardians: opts.guardians, is_child: true } : {}),
  }));
  store.set("aregoland_contacts", JSON.stringify(
    contactIds.map((id) => ({ deviceId: id, displayName: "X", addedAt: "2026-01-01T00:00:00.000Z" })),
  ));
  return me;
}

// ── Personen bauen (jede in ihrer eigenen localStorage-Welt) ──────────────────
const STAMP = "2026-02-01T00:00:00.000Z";
const LATER = "2026-03-01T00:00:00.000Z";
store.clear();
const anna = await buildPerson(2, [STAMP, LATER]);
const [anna1, anna2] = anna.devices;
ok(!!anna.msg?.rosterAttestation, "ehrlicher Absender legt den Beweis bei");
ok(anna.msg.devices.length === 2, "Liste fuehrt beide Geraete");

store.clear();
const mallory = await buildPerson(1, [STAMP]);
const [mallory1] = mallory.devices;

// ── 1. Ehrliche Liste → Beweis, und das Zweitgeraet gilt im Beweis-Modus ──────
await asReceiver([anna1.deviceId]);
ok(await handleIncomingDeviceRoster(anna1.deviceId, anna.msg), "ehrliche Liste → angenommen");
ok(same(attestedOf(anna1.deviceId), [anna1.deviceId, anna2.deviceId]),
   "ehrliche Liste → beide Geraete beglaubigt");
{
  const proven = buildPersonIndex({ provenOnly: true });
  ok(proven.personIdOf(anna2.deviceId) === proven.personIdOf(anna1.deviceId),
     "Beweis-Modus: das Zweitgeraet gehoert bewiesen zur selben Person");
}

// ── 2. Weiterreichen der ECHTEN Liste ueber eine fremde Leitung ───────────────
// Haelfte α (Personen-Index) und Haelfte β (Konto-Schluessel-Bindung) zugleich.
await asReceiver([anna1.deviceId, mallory1.deviceId]);
ok(await handleIncomingDeviceRoster(anna1.deviceId, anna.msg), "Vorbedingung: Annas echte Liste liegt vor");
const relayed = await handleIncomingDeviceRoster(mallory1.deviceId, anna.msg);
ok(relayed, "weitergereichte Liste faellt NICHT still durch (angenommen wie bisher, P16)");
ok(attestedOf(mallory1.deviceId).length === 0, "weitergereichte Liste → kein Beweis (α)");
ok(!contactsOf().find((c) => c.deviceId === mallory1.deviceId)?.accountKeyJwk,
   "weitergereichte Liste bindet den fremden Konto-Schluessel NICHT (β)");
{
  const proven = buildPersonIndex({ provenOnly: true });
  ok(proven.personIdOf(mallory1.deviceId) !== proven.personIdOf(anna2.deviceId),
     "Beweis-Modus: Weiterreichende wird NICHT mit dem Zweitgeraet vereinigt (α)");
  ok(proven.personIdOf(mallory1.deviceId) !== proven.personIdOf(anna1.deviceId),
     "Beweis-Modus: Weiterreichende wird NICHT mit dem Erstgeraet vereinigt");
}
// Gegenprobe zur Aussage darueber: die EIGENE Leitung traegt weiterhin.
ok(same(attestedOf(anna1.deviceId), [anna1.deviceId, anna2.deviceId]),
   "Gegenprobe: ueber die eigene Leitung bleibt die Liste bewiesen");

// ── 3. Fremdes Geraet in die eigene Liste kopieren (1414bn) ───────────────────
// Ben kennt Annas Eintrag samt ihrer Beglaubigung (er hat ihre Liste bekommen)
// und stellt ihn neben seinen. Seine eigene Unterschrift geht ECHT auf.
store.clear();
const ben = await buildPerson(1, [STAMP]);
const [ben1] = ben.devices;
store.set("aregoland_account_devices", JSON.stringify({
  [ben1.deviceId]: { deviceId: ben1.deviceId, publicKeyJwk: ben1.publicKeyJwk, isMain: true, updatedAt: STAMP, accountKeyCert: ben.certs[ben1.deviceId] },
  [anna2.deviceId]: { deviceId: anna2.deviceId, publicKeyJwk: anna2.publicKeyJwk, isMain: false, updatedAt: STAMP, accountKeyCert: anna.certs[anna2.deviceId] },
}));
store.delete("aregoland_account_devices_share_sig");
const benMsg = await buildMyDeviceRosterMessage();
ok(!!benMsg?.rosterAttestation, "Vorbedingung: Ben legt einen Beweis bei (seine Unterschrift geht auf)");
ok(benMsg.devices.length === 2, "Vorbedingung: Bens Liste fuehrt Annas Geraet mit");

await asReceiver([ben1.deviceId]);
ok(await handleIncomingDeviceRoster(ben1.deviceId, benMsg), "Bens Liste → angenommen (Unterschrift ist echt)");
ok(!attestedOf(ben1.deviceId).includes(anna2.deviceId),
   "eingekopiertes Fremd-Geraet → KEIN Beweis fuer dieses Geraet (Glied 4 faellt, 1414bn)");
ok(attestedOf(ben1.deviceId).includes(ben1.deviceId),
   "… und Bens EIGENES Geraet bleibt bewiesen — der Fremd-Eintrag kostet ihn nicht seinen Beweis (1500n)");
{
  const proven = buildPersonIndex({ provenOnly: true });
  ok(proven.personIdOf(ben1.deviceId) !== proven.personIdOf(anna2.deviceId),
     "Beweis-Modus: Ben wird NICHT mit Annas Geraet vereinigt");
  // Der VOLLE Index bleibt unveraendert — dort ist die Behauptung weiter drin,
  // und das ist Absicht (Anzeige/Zuordnung). Faellt diese Zeile um, hat der
  // Umbau still am vollen Index gedreht.
  const full = buildPersonIndex({ provenOnly: false, claimsOk: "Test: volle Fassung (Anzeige/Zuordnung)" });
  ok(full.personIdOf(ben1.deviceId) === full.personIdOf(anna2.deviceId),
     "voller Index unveraendert: die Behauptung vereinigt dort weiterhin");
}

// ── 4. UEBERGANG: Absender mit aelterem Stand (kein Beweis) ───────────────────
const legacy = { ...anna.msg };
delete legacy.rosterAttestation;
await asReceiver([anna1.deviceId]);
ok(await handleIncomingDeviceRoster(anna1.deviceId, legacy),
   "Liste ohne Beweis → angenommen (kein stiller Durchfall, P14/P16/S15)");
ok(rosters()[anna1.deviceId]?.devices?.length === 2, "Liste ohne Beweis → vollstaendig gespeichert");
ok(attestedOf(anna1.deviceId).length === 0, "Liste ohne Beweis → gilt als Behauptung");
{
  const full = buildPersonIndex({ provenOnly: false, claimsOk: "Test: volle Fassung (Anzeige/Zuordnung)" });
  ok(full.personIdOf(anna2.deviceId) === full.personIdOf(anna1.deviceId),
     "Liste ohne Beweis: der volle Index vereinigt wie vor dem Umbau");
  const proven = buildPersonIndex({ provenOnly: true });
  ok(proven.personIdOf(anna2.deviceId) !== proven.personIdOf(anna1.deviceId),
     "Liste ohne Beweis: der Beweis-Modus vereinigt NICHT");
}

// ── 5. Der Beweis kommt NACHTRAEGLICH, bei gleichem Versions-Stempel ──────────
// Genau die Lage eines Fingerabdruck-Kontos nach seinem Einrichtungs-Moment:
// Inhalt unveraendert, also derselbe Stempel — die LWW haette den Nachschlag
// sonst still verworfen und der Beweis waere nie angekommen.
ok(await handleIncomingDeviceRoster(anna1.deviceId, anna.msg),
   "Beweis bei gleichem Stempel → angenommen (nicht von der LWW verschluckt)");
ok(same(attestedOf(anna1.deviceId), [anna1.deviceId, anna2.deviceId]),
   "nachgereichter Beweis → jetzt beglaubigt");

// ── 6. Ein NEUERER Stand ohne Beweis raeumt den alten Beweis ab ───────────────
// Sonst haftete ein alter Beweis an einer neuen Liste, die er nie gedeckt hat.
// ECHT neu unterschrieben mit dem spaeteren Stempel — ein blosses Hochsetzen
// von `updatedAt` braeche die Signatur und wuerde schon vorher abgelehnt.
const newerLegacy = { ...anna.msgs[1] };
delete newerLegacy.rosterAttestation;
ok(await handleIncomingDeviceRoster(anna1.deviceId, newerLegacy), "neuerer Stand ohne Beweis → angenommen");
ok(attestedOf(anna1.deviceId).length === 0, "neuerer Stand ohne Beweis → alter Beweis abgeraeumt");

// ── 7. Abschwaechen: eine Beglaubigung wegnehmen ──────────────────────────────
// Die beglaubigte Menge folgt dem Inhalt. Wer daran dreht, verliert den Beweis
// (Absage), er erschleicht keinen.
const stripped = { ...anna.msg, devices: anna.msg.devices.map((d) => (d.deviceId === anna2.deviceId ? { ...d, accountKeyCert: undefined } : d)) };
await asReceiver([anna1.deviceId]);
ok(await handleIncomingDeviceRoster(anna1.deviceId, stripped), "Liste mit entfernter Beglaubigung → angenommen");
ok(attestedOf(anna1.deviceId).length === 0, "entfernte Beglaubigung → Beweis faellt ganz (keine Teil-Uebernahme)");

// ── 8. Verwalter-Linie (R2-Flaeche): ehrlicher Verwalter traegt weiter ────────
await asReceiver([], { guardians: [anna1.deviceId] });
ok(await handleIncomingDeviceRoster(anna1.deviceId, anna.msg), "Verwalter-Linie mit Beweis → angenommen");
ok(same(attestedOf(anna1.deviceId), [anna1.deviceId, anna2.deviceId]),
   "Verwalter-Linie → Geraete beglaubigt (Kind erreicht das Zweitgeraet bewiesen)");
await asReceiver([], { guardians: [anna1.deviceId] });
ok(await handleIncomingDeviceRoster(anna1.deviceId, legacy),
   "Verwalter-Linie OHNE Beweis → weiterhin angenommen (kein Rueckschritt gegen 834o)");
ok(attestedOf(anna1.deviceId).length === 0, "Verwalter-Linie ohne Beweis → Behauptung");

// ── 9. Weiterreichen auf die Verwalter-Linie ──────────────────────────────────
await asReceiver([], { guardians: [mallory1.deviceId] });
ok(!(await handleIncomingDeviceRoster(mallory1.deviceId, anna.msg)),
   "Verwalter-Linie: weitergereichte Fremd-Liste → abgelehnt (834o haelt)");

// ── 10. Konto-Schluessel aus dem Erst-Koppeln traegt keine Berechtigung ───────
// Gemessen am Code (1500a): QR/Kurzcode/Link/Anfrage prueften den GERAETE-
// Schluessel gegen die Kennung, den KONTO-Schluessel NICHT — er war ein Feld,
// das die Gegenseite frei setzt. Wer Annas Konto-Schluessel in seinen eigenen
// Code schrieb, wurde ueber Hebel 693 mit ihr vereinigt. Darum ist 693 im
// Beweis-Modus draussen.
//
// DIE ERSTE ZEILE BEWACHT DAS NICHT MEHR. Bis 1559 stand hier „faellt sie um,
// ist er zurueck" — seitdem stimmt es nicht: 693 zurueck in den Beweis-Modus
// laesst diesen Lauf gruen (Befund 1477bj, hier nachgemessen). Der Aufbau unten
// legt die Kontakte ohne `accountKeyCert` ab, der erschlichene Anker kommt also
// in KEINEM Modus mehr hinein. Voller Grund und die 2x2-Zahlen im Kopf der
// Datei; bewacht wird die Schranke heute in
// tests/guardian-bypass-roster.smoke.mjs, Abschnitt 7b.
//
// 1559 HAT DIE WURZEL GESCHLOSSEN, und die zweite Zeile sagt seitdem das
// Gegenteil von vorher: der erschlichene Anker vereinigt auch im VOLLEN Index
// nicht mehr. Er kommt gar nicht erst hinein — ein Anker zaehlt nur mit seinem
// Beleg (`accountKeyCert`), und den kann sich der Angreifer nicht besorgen. Das
// war die Anzeige-Seite aus 1500o („die App fuehrt zwei Menschen als einen").
// Die Schranke selbst hat 1559 NICHT verschoben — und dass sie stehen bleibt,
// ist inzwischen ENTSCHIEDEN (CEO, 1559s): 693 bleibt aus dem Beweis-Modus
// draussen, nicht auf Abruf. Ein Zurueck gewaenne auch nichts, denn was der
// Hebel dort beitrug, traegt seit 1500 die beglaubigte Liste selbst.
await asReceiver([anna1.deviceId]);
store.set("aregoland_contacts", JSON.stringify([
  { deviceId: anna1.deviceId, displayName: "Anna", addedAt: "2026-01-01T00:00:00.000Z", accountKeyJwk: anna.acct.publicKeyJwk },
  // Der Angreifer hat beim Koppeln Annas Konto-Schluessel als seinen ausgegeben.
  { deviceId: mallory1.deviceId, displayName: "M", addedAt: "2026-01-01T00:00:00.000Z", accountKeyJwk: anna.acct.publicKeyJwk },
]));
{
  const proven = buildPersonIndex({ provenOnly: true });
  ok(proven.personIdOf(mallory1.deviceId) !== proven.personIdOf(anna1.deviceId),
     "Beweis-Modus: erschlichener Konto-Schluessel vereinigt NICHT (693 ist hier raus)");
  const full = buildPersonIndex({ provenOnly: false, claimsOk: "Test: volle Fassung (Anzeige/Zuordnung)" });
  ok(full.personIdOf(mallory1.deviceId) !== full.personIdOf(anna1.deviceId),
     "voller Index seit 1559: unbelegter Anker vereinigt auch dort nicht mehr");
}
// Und die Gegenprobe dazu — der EHRLICHE Anker traegt weiter. Sonst waere oben
// nur die halbe Aussage geprueft: „vereinigt nicht" ist auch wahr, wenn 693 tot
// ist. Der Beleg kommt hier aus der Bindung, die `handleIncomingDeviceRoster`
// oben selbst vorgenommen hat.
{
  await asReceiver([anna1.deviceId, anna2.deviceId]);
  ok(await handleIncomingDeviceRoster(anna1.deviceId, anna.msg), "Vorbedingung: Annas echte Liste bindet den Anker");
  const bound = contactsOf().find((c) => c.deviceId === anna1.deviceId);
  ok(!!bound?.accountKeyJwk && !!bound?.accountKeyCert,
     "geprueft gebundener Anker traegt seinen Beleg mit (1559)");
  store.set("aregoland_contacts", JSON.stringify([
    bound,
    { ...bound, deviceId: anna2.deviceId, displayName: "Anna PC" },
  ]));
  const full = buildPersonIndex({ provenOnly: false, claimsOk: "Test: volle Fassung (Anzeige/Zuordnung)" });
  ok(full.personIdOf(anna1.deviceId) === full.personIdOf(anna2.deviceId),
     "Gegenprobe: der BELEGTE Anker vereinigt weiterhin (693 lebt, nur ehrlich)");
}

// ── 11. Eine STEHENGEBLIEBENE Beglaubigung kostet nur ihr Geraet (1500n) ─────
// Befund des Testers, 1500n: ein Geschwister, dessen Beglaubigung ueber einen
// ALTEN Konto-Schluessel laeuft, faellt in Glied 4 durch — und nahm bis hierher
// den Beweis der GANZEN Liste mit, auch den des Erstgeraets, das seine eigene
// Beglaubigung sauber dabei hat.
//
// Der Zustand entsteht ueber den normalen Weg: laufen zwei Konto-Schluessel
// zusammen (`mergeAccountKey`, aeltester gewinnt), ist die Beglaubigung des
// unterlegenen Geraets alt-gebunden. `getAccountKeyCertSig()` liefert dann null,
// sein neuer Eintrag geht ohne Beglaubigung raus — aber `mergeDevice` laesst die
// ALTE im Speicher stehen (1221k, dort mit Absicht). Ein Fingerabdruck-Konto
// kann ohne Nutzer-Geste nicht neu beglaubigen, und Verwalter wie Kind sind
// beide Fingerabdruck-Konten: der Ausfall sitzt auf R2-Flaeche und dauert dort
// am laengsten.
//
// Drei Verfassungen, gemessen — nur die Beglaubigung ist verschieden:
store.clear();
const conv = await buildPerson(2, [STAMP]);
const [c1, c2] = conv.devices;
const altAcct = await exportKeyPairAsJWK(await generateIdentityKeyPair());

/** Beglaubigung EINES Geraets ueber EINEN bestimmten Konto-Schluessel. */
async function certOver(dev, acct) {
  store.set("aregoland_identity", JSON.stringify({ deviceId: dev.deviceId, publicKeyJwk: dev.publicKeyJwk, privateKeyJwk: dev.privateKeyJwk, keyType: "jwk", createdAt: "2026-01-01T00:00:00.000Z" }));
  store.set("aregoland_account_key", JSON.stringify({ publicKeyJwk: acct.publicKeyJwk, privateKeyJwk: acct.privateKeyJwk, createdAt: "2026-01-01T00:00:00.000Z" }));
  store.delete("aregoland_account_key_cert");
  return ensureAccountKeyCert({ allowTouch: false });
}
const staleCert = await certOver(c2, altAcct);   // ueber den ALTEN Schluessel

/** Die Liste von c1 aus bauen, mit frei gewaehlter Beglaubigung fuer c2. */
async function convMessage(certForC2) {
  store.set("aregoland_identity", JSON.stringify({ deviceId: c1.deviceId, publicKeyJwk: c1.publicKeyJwk, privateKeyJwk: c1.privateKeyJwk, keyType: "jwk", isMainDevice: true, createdAt: "2026-01-01T00:00:00.000Z" }));
  store.set("aregoland_account_key", JSON.stringify({ publicKeyJwk: conv.acct.publicKeyJwk, privateKeyJwk: conv.acct.privateKeyJwk, createdAt: "2026-01-01T00:00:00.000Z" }));
  store.set("aregoland_account_key_cert", JSON.stringify({ pub: JSON.stringify({ kty: conv.acct.publicKeyJwk.kty, crv: conv.acct.publicKeyJwk.crv, x: conv.acct.publicKeyJwk.x, y: conv.acct.publicKeyJwk.y }), sig: conv.certs[c1.deviceId] }));
  store.set("aregoland_account_devices", JSON.stringify({
    [c1.deviceId]: { deviceId: c1.deviceId, publicKeyJwk: c1.publicKeyJwk, isMain: true, updatedAt: STAMP, accountKeyCert: conv.certs[c1.deviceId] },
    [c2.deviceId]: { deviceId: c2.deviceId, publicKeyJwk: c2.publicKeyJwk, isMain: false, updatedAt: STAMP, ...(certForC2 ? { accountKeyCert: certForC2 } : {}) },
  }));
  store.set("aregoland_account_devices_share_at", STAMP);
  store.delete("aregoland_account_devices_share_sig");
  return buildMyDeviceRosterMessage();
}

const msgGut    = await convMessage(conv.certs[c2.deviceId]); // a) beide ueber denselben
const msgOhne   = await convMessage(null);                    // b) c2 ganz ohne
const msgVeralt = await convMessage(staleCert);               // c) c2 ueber den ALTEN

for (const [name, msg, erwartet] of [
  ["a) beide Beglaubigungen ueber denselben Schluessel", msgGut,    [c1.deviceId, c2.deviceId]],
  ["b) Zweitgeraet ganz OHNE Beglaubigung",              msgOhne,   [c1.deviceId]],
  ["c) Zweitgeraet mit VERALTETER Beglaubigung",         msgVeralt, [c1.deviceId]],
]) {
  await asReceiver([c1.deviceId]);
  ok(await handleIncomingDeviceRoster(c1.deviceId, msg), `${name} → Liste angenommen`);
  ok(same(attestedOf(c1.deviceId), erwartet), `${name} → beglaubigt: ${erwartet.length} Geraet(e)`);
  const proven = buildPersonIndex({ provenOnly: true });
  const traegt = proven.personIdOf(c2.deviceId) === proven.personIdOf(c1.deviceId);
  ok(traegt === erwartet.includes(c2.deviceId), `${name} → Zweitgeraet traegt: ${erwartet.includes(c2.deviceId) ? "ja" : "nein"}`);
  // DAS ist der Befund: in (c) verlor bis 1500n auch das ERSTGERAET seinen
  // Beweis, obwohl seine eigene Beglaubigung sauber dabei ist.
  ok(attestedOf(c1.deviceId).includes(c1.deviceId),
     `${name} → das Erstgeraet behaelt seinen Beweis`);
}

// Der Anker ist die Ausnahme und muss es bleiben: faellt SEINE Beglaubigung
// durch, ist die ganze Liste eine Behauptung. Wer ausliefert, muss sich
// ausweisen — sonst waere der Weiterreich-Weg wieder offen.
const msgAnkerKaputt = await (async () => {
  const m = await convMessage(conv.certs[c2.deviceId]);
  const fremd = await certOver(c1, altAcct);
  return { ...m, devices: m.devices.map((d) => (d.deviceId === c1.deviceId ? { ...d, accountKeyCert: fremd } : d)) };
})();
await asReceiver([c1.deviceId]);
ok(await handleIncomingDeviceRoster(c1.deviceId, msgAnkerKaputt), "Anker mit falscher Beglaubigung → Liste angenommen");
ok(attestedOf(c1.deviceId).length === 0,
   "Anker mit falscher Beglaubigung → GANZE Liste bleibt Behauptung (der Ausliefernde muss sich ausweisen)");

// ── 12. Verwalter↔Kind in genau diesem Zustand (R2, aus 1500p) ──────────────
// Der CEO hat in 1500p auf etwas hingewiesen, das noch niemand gefahren hatte:
// 834o verwirft eine Verwalter-Liste ohne gueltige Kette weiter (unangetastet),
// und der Verwalter-Bypass haengt seit 1500b am BEWEIS. Beides zusammen im
// Konvergenz-Zustand aus 1500n — hier gemessen statt vermutet.
//
// Zwei Lagen, und sie fallen verschieden aus:
const { isSenderMyGuardian } = await import("../src/app/lib/share-consent.ts");

/** Kind-Welt mit verankertem Verwalter (der Anker ist Bedingung des Bypasses). */
async function asChildOf(guardianId) {
  const me = await asReceiver([], { guardians: [guardianId] });
  store.set("aregoland_guardian_anchors", JSON.stringify([{ id: guardianId }]));
  return me;
}

// LAGE 1 — das ZWEITGERAET des Verwalters traegt die veraltete Beglaubigung.
// Die Kette von 834o haengt am Absender (c1), nicht am Geschwister: die Liste
// kommt an. Ohne den Umbau aus 1500n haette das ganze Konto seinen Beweis
// verloren und der Verwalter waere von KEINEM Geraet mehr durchgekommen.
await asChildOf(c1.deviceId);
ok(await handleIncomingDeviceRoster(c1.deviceId, msgVeralt),
   "Verwalter-Linie, veraltete Beglaubigung am Zweitgeraet → Liste kommt an (834o traegt)");
ok(same(attestedOf(c1.deviceId), [c1.deviceId]),
   "… und das Erstgeraet des Verwalters behaelt seinen Beweis");
ok(isSenderMyGuardian(c1.deviceId, c1.deviceId) === true,
   "… der ehrliche Verwalter kommt von seinem Erstgeraet durch (R2)");
ok(isSenderMyGuardian(c1.deviceId, c2.deviceId) === false,
   "… von dem Geraet mit der veralteten Beglaubigung nicht — das ist unvermeidbar, seine Beglaubigung geht nicht auf");

// Gegenprobe auf derselben Ebene: mit GUELTIGER Beglaubigung traegt genau
// dasselbe Zweitgeraet. Ohne sie hiesse das „false" oben womoeglich nur, dass
// der Aufbau gar nicht steht (1375).
await asChildOf(c1.deviceId);
ok(await handleIncomingDeviceRoster(c1.deviceId, msgGut), "Gegenprobe: dieselbe Liste mit gueltiger Beglaubigung → angenommen");
ok(isSenderMyGuardian(c1.deviceId, c2.deviceId) === true,
   "Gegenprobe: dann traegt das Zweitgeraet des Verwalters sehr wohl (R2)");

// LAGE 2 — das ERSTGERAET (der verankerte Verwalter selbst) hat keine gueltige
// nachrichten-weite Beglaubigung. Dann verwirft 834o die ganze Aktualisierung,
// wie seit 834o vorgesehen. Wichtig: ein SCHON GESPEICHERTER Stand bleibt
// stehen — der Bypass bricht dadurch nicht weg, er friert nur ein.
await asChildOf(c1.deviceId);
ok(await handleIncomingDeviceRoster(c1.deviceId, msgGut), "Aufbau: gueltiger Stand liegt beim Kind");
const ohneKette = { ...msgGut, accountKeyCert: undefined };
ok(!(await handleIncomingDeviceRoster(c1.deviceId, ohneKette)),
   "Verwalter ohne gueltige Kette → Aktualisierung verworfen (834o, unveraendert)");
ok(same(attestedOf(c1.deviceId), [c1.deviceId, c2.deviceId]),
   "… der zuvor gespeicherte Stand bleibt stehen (kein Wegbrechen, S15)");
ok(isSenderMyGuardian(c1.deviceId, c2.deviceId) === true,
   "… und der Verwalter kommt von beiden Geraeten weiter durch");

console.log(failed ? `\n${failed} Fehler` : "\nAlle Pruefungen gruen");
process.exit(failed ? 1 : 0);
