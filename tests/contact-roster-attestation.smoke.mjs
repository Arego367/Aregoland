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
//
// WIE VERLAESSLICH — gemessen, nicht geschaetzt (1500a):
//   heiler Baum        12 von 12 Laeufen gruen (0 Fehlalarme)
//   Anker weg (Beweis)         3 rot   ← die tragende Zeile
//   Anker weg (Konto-Bindung)  1 rot   ← Stand vor 1500
//   Glied 4 weg                2 rot   (1414bn, eingekopiertes Fremd-Geraet)
//   beglaubigte Listen aus dem Beweis-Modus  1 rot
//   693 zurueck in den Beweis-Modus          1 rot
//
// UND ZWEI MUTANTEN BLIEBEN GRUEN — das gehoert hierher, nicht weggelassen:
//   • `sender` aus der signierten Form nehmen  → gruen
//   • die Kette in der Konto-Bindung gegen die alte Signatur tauschen → gruen
// Beide sind ZWEITE Riegel hinter dem Anker, und der Anker allein haelt. Wer
// hier aufraeumt: die gruenen Mutanten sind harmlos, der ANKER ist es nicht.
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

let failed = 0;
function ok(cond, msg) { if (!cond) { console.error("FAIL:", msg); failed++; } else console.log("ok:", msg); }

const rosters = () => JSON.parse(store.get("aregoland_contact_device_rosters") ?? "{}");
const attestedOf = (id) => rosters()[id]?.attested ?? [];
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
ok(attestedOf(ben1.deviceId).length === 0,
   "eingekopiertes Fremd-Geraet → KEIN Beweis (Glied 4 faellt, 1414bn)");
{
  const proven = buildPersonIndex({ provenOnly: true });
  ok(proven.personIdOf(ben1.deviceId) !== proven.personIdOf(anna2.deviceId),
     "Beweis-Modus: Ben wird NICHT mit Annas Geraet vereinigt");
  // Der VOLLE Index bleibt unveraendert — dort ist die Behauptung weiter drin,
  // und das ist Absicht (Anzeige/Zuordnung). Faellt diese Zeile um, hat der
  // Umbau still am vollen Index gedreht.
  const full = buildPersonIndex();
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
  const full = buildPersonIndex();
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
// Gemessen am Code (1500a): QR/Kurzcode/Link/Anfrage pruefen den GERAETE-
// Schluessel gegen die Kennung, den KONTO-Schluessel NICHT — er ist ein Feld,
// das die Gegenseite frei setzt. Wer Annas Konto-Schluessel in seinen eigenen
// Code schreibt, wuerde ueber Hebel 693 mit ihr vereinigt. Darum ist 693 im
// Beweis-Modus draussen. Faellt diese Zeile um, ist er zurueck.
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
  const full = buildPersonIndex();
  ok(full.personIdOf(mallory1.deviceId) === full.personIdOf(anna1.deviceId),
     "voller Index unveraendert: 693 vereinigt dort weiterhin (Anzeige)");
}

console.log(failed ? `\n${failed} Fehler` : "\nAlle Pruefungen gruen");
process.exit(failed ? 1 : 0);
