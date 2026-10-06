// Der Konto-Anker im Koppel-Payload (Aufgabe 1559).
//
// Das Erst-Koppeln — QR, Kurzcode, Teilen-Link, Kontakt-Anfrage, Sym-Pairing,
// contact_reverse — uebergab dem Empfaenger einen KONTO-Schluessel, den die
// Gegenseite frei setzen konnte. Der GERAETE-Schluessel wurde gegen die Kennung
// geprueft (`isKeySelfCertifying`), der Konto-Schluessel hing an nichts (S17).
// Daran haengt der Personen-Hebel 693: zwei Kontakte mit demselben gebundenen
// Anker sind EINE Person. Wer Annas Konto-Schluessel in seinen eigenen Code
// schrieb, wurde beim Opfer mit ihr vereinigt (gemessen 1500o).
//
// Was dieser Lauf festnagelt:
//   1. Ehrlicher Weg: Anker gebunden, Annas zwei Geraete sind EINE Person —
//      und der ANFRAGE-Weg dazu, der als einziger zwischenlagert und darum als
//      einziger einen Nachweis unterwegs verlieren kann.
//   2. Fremder Konto-Schluessel ohne Nachweise → kein Anker, keine Vereinigung.
//   3. Annas ECHTE Nachweise weitergereicht → kein Anker (sie gelten fuer IHR
//      Geraet, die Kennung steht in der unterschriebenen Aussage).
//   4. DIE FALLE, an der eine Beglaubigung ALLEIN scheitert: Mallory
//      beglaubigt Annas Konto-Schluessel mit ihrem EIGENEN echten
//      Geraete-Schluessel. Glied 1 und 2 gehen auf — erst Glied 3 (der
//      Konto-Schluessel unterschreibt die Kennung) haelt.
//   5. Die Gegenprobe dazu, an der Glied 3 ALLEIN scheitert: Mallory laesst
//      ihren eigenen Konto-Schluessel fuer ANNAS Kennung einstehen. Glied 3
//      geht auf — erst Glied 2 (Annas Geraete-Schluessel muesste beglaubigen)
//      haelt. BEIDE Glieder sind also tragend, keines ist Zierde.
//   6. UEBERGANG (S15): ein vor 1559 gebundener Anker ohne Beleg vereinigt
//      nicht mehr — und er blockiert die spaetere, belegte Bindung nicht.
//   7. GEGENRICHTUNG: der Kontakt entsteht in JEDEM dieser Faelle. Ein Riegel,
//      der das Koppeln mitnimmt, waere kein Ergebnis (P14/P16).
//   8. Der Absender legt die Nachweise ueberhaupt bei — sonst verloere der
//      ehrliche Weg den Anker still. Und sie passen durch die feste Schranke
//      des Servers (gemessen 1560 von 4096 mit realistischem Signal-Bundle):
//      reisst die, bricht nicht der Anker, sondern das KOPPELN auf allen vier
//      Server-Wegen zugleich.
//   9. Tripwire: kein neuer Weg schreibt den Anker roh aus einem Payload.
//
// WIE VERLAESSLICH — gemessen am Endstand, nicht geschaetzt (1559a):
//   heiler Baum                                12 von 12 Laeufen gruen
//   Glied 3 weg (nur Beglaubigung geprueft)     4 von 4 rot  (2 Pruefungen)
//   Glied 2 weg (nur Geraete-Bindung geprueft)  4 von 4 rot  (2 Pruefungen)
//   ganze Pruefung weg (Stand vor 1559)         4 von 4 rot  (8 Pruefungen)
//   Beleg-Bedingung im Personen-Index weg       4 von 4 rot  (1 Pruefung)
//   Speicher-Tuer `withProvenAnchor` weg        4 von 4 rot  (2 Pruefungen)
//   Absender legt die Nachweise nicht bei       4 von 4 rot  (8 Pruefungen)
//   Zwischenlager verliert die Geraete-Bindung  4 von 4 rot  (2 Pruefungen)
//   Payload waechst ueber die Server-Schranke   4 von 4 rot  (1 Pruefung)
//   neunte Anlege-Stelle schreibt roh           4 von 4 rot  (1 Pruefung)
// Jeder Mutant wurde vor dem Lesen seines Ergebnisses im Baum nachgewiesen —
// ein Mutant, der nicht greift, meldet dasselbe Gruen wie ein heiler Riegel.
//
// DER VORLETZTE IST DER, DEN DIESER LAUF FAST NICHT GEHABT HAETTE. Er blieb
// zuerst GRUEN, obwohl der Schaden echt war: Fall 1b zaehlte die drei
// Anker-Felder von Hand auf, statt den Weg zu fahren, den der Empfaenger nimmt —
// er prueft also die eigene Abschrift und nicht den Code. Seit die Aufzaehlung
// in `carriedAccountAnchor` steht und dieser Fall sie ruft, faellt er um. Wer
// hier einen Fall ergaenzt: fahre die Funktion, nicht ihre Idee.
//
// DIE ERSTEN ZWEI SIND DER GRUND, WARUM ES DIESEN LAUF GIBT. Beide Glieder
// sehen einzeln aus wie „geprueft", und beide sind einzeln durchlaessig: eine
// Beglaubigung ist eine Unterschrift ueber einen OEFFENTLICHEN Wert (jeder kann
// einen fremden Konto-Schluessel beglaubigen), und eine Geraete-Bindung ist eine
// Aussage ueber eine OEFFENTLICHE Kennung (jeder kann fuer ein fremdes Geraet
// einstehen). Erst zusammen binden sie. Wer hier aufraeumt und ein Glied fuer
// doppelt haelt, macht den Angriff aus 1500o wieder auf — mit einer Pruefung im
// Code, die aussieht, als hielte sie.
//
// RESTFLAECHE (**P14**), hier NICHT gedeckt: Eine Gegenseite OHNE Beglaubigung
// (App-Fassung vor 834, oder ein Fingerabdruck-Konto vor seinem
// Einrichtungs-Moment) bindet keinen Anker mehr. Das ist dieselbe Flaeche, die
// die geteilte Geraete-Liste seit 1500 hat, und sie kostet nur ANZEIGE (eine
// Person kurz doppelt); Kontakt, Chat und Anruf stehen unveraendert. Fall 2
// haelt fest, dass der Kontakt dabei entsteht — nicht, dass jemand es erfaehrt.
//
// Gefahren wird mit ECHTEN Schluesseln und dem ECHTEN Sende-Weg
// (`createSharePayload` → `encodePayload` → `decodePayload`), nicht mit einer
// nachgebauten kanonischen Form — sonst prueft der Lauf nur, dass zwei Kopien
// derselben Idee zueinander passen (der Fehler aus 1257).
//
// Laeuft als:  npx tsx tests/pairing-account-key-proof.smoke.mjs

// 2373c, in addition to the list above:
//   9b. The REAL binding sites, not `couple()`: every contact literal that
//       spreads `provenAccountAnchor(x)` is cut out of its module and evaluated
//       with a forged payload; it must carry no anchor (and, as counter-probe,
//       it does carry Anna's with her honest payload). Measured 2 of 2 red each:
//       `...p,` spliced in before or after the proven spread (2 checks), the
//       stored object widened to `{ ...contact, ...p }` (1 check), the proven
//       spread commented out or put behind `false ? … : p` (site count).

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
const { loadIdentity } = await import("../src/app/auth/identity.ts");
const { ensureAccountKeyCert, ensureAccountDeviceBinding, provenAccountAnchor, carriedAccountAnchor } =
  await import("../src/app/lib/account-key-cert.ts");
const { createSharePayload, encodePayload, decodePayload } =
  await import("../src/app/auth/share.ts");
const { saveContact, loadContacts } = await import("../src/app/auth/contacts.ts");
const { addContactRequest, getContactRequest } = await import("../src/app/lib/contact-requests.ts");
const { buildPersonIndex } = await import("../src/app/lib/person-identity.ts");
const { warnPoint } = await import("./gate-warn-point.mjs");
// 2457f: points that read source text or this machine report through warnPoint — they warn, they do not stop the gate (A28).
// 1561: `buildPersonIndex` verlangt seine Fassung im Aufruf — die volle nur mit
// einem Satz, warum die Behauptung an dieser Stelle richtig ist. Hier ist sie es,
// weil dieser Lauf genau die ANZEIGE-Seite misst: 1559 sagt, dass ein unbelegter
// Anker auch dort nicht mehr vereinigt. Mit dem Beweis-Modus waere jede Zeile
// unten schon deshalb gruen, weil 693 dort gar nicht erst wohnt — sie pruefte
// dann nichts.
const FULL = { provenOnly: false, claimsOk: "Test: volle Fassung (misst genau die Anzeige-Seite aus 1500o)" };

let failed = 0;
function ok(cond, msg) { if (!cond) { console.error("FAIL:", msg); failed++; } else console.log("ok:", msg); }

const STAMP = "2026-01-01T00:00:00.000Z";
const contactsOf = () => JSON.parse(store.get("aregoland_contacts") ?? "[]");
const anchorOf = (id) => contactsOf().find((c) => c.deviceId === id)?.accountKeyJwk;

/** Ein frisches Geraet: Schluesselpaar + selbst-zertifizierende Kennung. */
async function newDevice() {
  const pair = await generateIdentityKeyPair();
  const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(pair);
  return { deviceId: await deriveDeviceIdFromJwk(publicKeyJwk), publicKeyJwk, privateKeyJwk };
}

function asIdentity(d, name) {
  store.set("aregoland_identity", JSON.stringify({
    deviceId: d.deviceId, publicKeyJwk: d.publicKeyJwk, privateKeyJwk: d.privateKeyJwk,
    keyType: "jwk", displayName: name, createdAt: STAMP,
  }));
}

function asAccountKey(pub, priv) {
  store.set("aregoland_account_key", JSON.stringify({ publicKeyJwk: pub, privateKeyJwk: priv, createdAt: STAMP }));
  store.delete("aregoland_account_key_cert");
  store.delete("aregoland_account_device_binding");
}

/**
 * Der ECHTE Sende-Weg eines Geraets: Nachweise bilden lassen, Payload bauen und
 * ueber die Leitung schicken (kodieren + dekodieren). Genau das, was QR-Link,
 * Kurzcode, Kontakt-Anfrage und Sym-Pairing tragen.
 */
async function shareFrom(device, acct, name) {
  asIdentity(device, name);
  asAccountKey(acct.publicKeyJwk, acct.privateKeyJwk);
  await ensureAccountKeyCert({ allowTouch: false });
  await ensureAccountDeviceBinding();
  return decodePayload(encodePayload(createSharePayload(loadIdentity(), 5 * 60 * 1000)));
}

/** Empfaenger-Welt: eigene Identitaet, leerer Kontakt-Speicher. */
async function asReceiver() {
  const me = await newDevice();
  store.clear();
  asIdentity(me, "Ich");
  store.set("aregoland_contacts", "[]");
  return me;
}

/** Was das Koppeln tut: Kontakt anlegen, Anker NUR wenn bewiesen. */
async function couple(p) {
  saveContact({
    deviceId: p.deviceId,
    displayName: p.displayName,
    publicKeyJwk: p.publicKeyJwk,
    addedAt: new Date().toISOString(),
    ...(await provenAccountAnchor(p)),
  });
}

// ── Personen bauen (jede in ihrer eigenen localStorage-Welt) ──────────────────
store.clear();
const annaAcct = await exportKeyPairAsJWK(await generateIdentityKeyPair());
const anna1 = await newDevice();
const anna2 = await newDevice();
const annaShare1 = await shareFrom(anna1, annaAcct, "Anna");
const annaShare2 = await shareFrom(anna2, annaAcct, "Anna");

store.clear();
const mallyAcct = await exportKeyPairAsJWK(await generateIdentityKeyPair());
const mally = await newDevice();
const mallyShare = await shareFrom(mally, mallyAcct, "M");

// ── 8. Der Absender legt die Nachweise ueberhaupt bei ─────────────────────────
ok(!!annaShare1.accountKeyJwk, "Absender legt den Konto-Schluessel bei");
ok(!!annaShare1.accountKeyCert, "Absender legt die Beglaubigung bei (Glied 2)");
ok(!!annaShare1.accountKeySignature, "Absender legt die Geraete-Bindung bei (Glied 3)");

// ── 1. Ehrlicher Weg: Anker gebunden, zwei Geraete = EINE Person ──────────────
await asReceiver();
await couple(annaShare1);
await couple(annaShare2);
ok(!!anchorOf(anna1.deviceId), "ehrlicher Koppel-Payload → Anker gebunden");
ok(!!contactsOf().find((c) => c.deviceId === anna1.deviceId)?.accountKeyCert,
   "… und sein Beleg liegt daneben (der Personen-Index liest genau ihn)");
{
  const full = buildPersonIndex(FULL);
  ok(full.personIdOf(anna1.deviceId) === full.personIdOf(anna2.deviceId),
     "Annas zwei Geraete sind EINE Person (693 traegt den ehrlichen Weg weiter)");
}

// ── 2. Fremder Konto-Schluessel ohne Nachweise ────────────────────────────────
await asReceiver();
await couple(annaShare1);
await couple({ ...mallyShare, accountKeyJwk: annaShare1.accountKeyJwk, accountKeyCert: undefined, accountKeySignature: undefined });
ok(!anchorOf(mally.deviceId), "fremder Konto-Schluessel ohne Nachweise → kein Anker");
{
  const full = buildPersonIndex(FULL);
  ok(full.personIdOf(mally.deviceId) !== full.personIdOf(anna1.deviceId),
     "… und keine Vereinigung, AUCH im vollen Index (die Anzeige-Seite aus 1500o)");
}
ok(!!contactsOf().find((c) => c.deviceId === mally.deviceId),
   "GEGENRICHTUNG: der Kontakt entsteht trotzdem (kein stiller Durchfall, P16)");

// ── 3. Annas ECHTE Nachweise weitergereicht ──────────────────────────────────
await asReceiver();
await couple(annaShare1);
await couple({
  ...mallyShare,
  accountKeyJwk: annaShare1.accountKeyJwk,
  accountKeyCert: annaShare1.accountKeyCert,
  accountKeySignature: annaShare1.accountKeySignature,
});
ok(!anchorOf(mally.deviceId), "Annas echte Nachweise unter fremder Kennung → kein Anker");
{
  const full = buildPersonIndex(FULL);
  ok(full.personIdOf(mally.deviceId) !== full.personIdOf(anna1.deviceId),
     "… und keine Vereinigung");
}

// ── 4. DIE FALLE: Mallory beglaubigt Annas Konto-Schluessel selbst ───────────
// Eine Beglaubigung ist eine Unterschrift ueber einen OEFFENTLICHEN Wert — die
// kann jeder leisten. Mit ihrem EIGENEN echten Geraete-Schluessel beglaubigt
// Mallory Annas Konto-Schluessel; Glied 1 (Kennung↔Geraete-Schluessel) und
// Glied 2 (Beglaubigung) gehen damit auf. Faellt Glied 3 weg, ist der Angriff
// aus 1500o wieder offen — mit einer Pruefung, die aussieht, als hielte sie.
store.clear();
asIdentity(mally, "M");
asAccountKey(annaShare1.accountKeyJwk, mallyAcct.privateKeyJwk);
const forgedCert = await ensureAccountKeyCert({ allowTouch: false });
const forgedBinding = await ensureAccountDeviceBinding();
ok(!!forgedCert, "Vorbedingung: Mallory kann Annas Konto-Schluessel beglaubigen (Glied 2 ist erschleichbar)");

await asReceiver();
await couple(annaShare1);
await couple({ ...mallyShare, accountKeyJwk: annaShare1.accountKeyJwk, accountKeyCert: forgedCert, accountKeySignature: forgedBinding });
ok(!anchorOf(mally.deviceId), "erschlichene Beglaubigung → kein Anker (Glied 3 haelt)");
{
  const full = buildPersonIndex(FULL);
  ok(full.personIdOf(mally.deviceId) !== full.personIdOf(anna1.deviceId),
     "… und keine Vereinigung");
}

// ── 5. Gegenprobe: Glied 3 allein reicht auch nicht ──────────────────────────
// Mallory laesst ihren EIGENEN Konto-Schluessel fuer ANNAS Kennung einstehen
// (Glied 3 geht auf — sie haelt den privaten Konto-Schluessel) und schreibt
// Annas oeffentliche Kennung + Geraete-Schluessel in ihren Code. Beglaubigen
// kann sie fuer Anna nicht: dafuer braucht es Annas privaten Geraete-Schluessel.
// Ginge das durch, haenge Annas Kennung an Mallorys Anker — und ueber ihren
// eigenen, ehrlich gekoppelten Kontakt waeren beide EINE Person.
store.clear();
asIdentity({ ...mally, deviceId: anna1.deviceId }, "M");
asAccountKey(mallyAcct.publicKeyJwk, mallyAcct.privateKeyJwk);
const bindingForAnna = await ensureAccountDeviceBinding();
ok(!!bindingForAnna, "Vorbedingung: Mallory unterschreibt ihre Aussage ueber Annas Kennung (Glied 3 ist erschleichbar)");

await asReceiver();
await couple(mallyShare);
await couple({
  deviceId: anna1.deviceId, displayName: "Anna", publicKeyJwk: anna1.publicKeyJwk,
  exp: Date.now() + 60_000, n: "n5", v: 1,
  accountKeyJwk: mallyShare.accountKeyJwk, accountKeyCert: mallyShare.accountKeyCert,
  accountKeySignature: bindingForAnna,
});
ok(!anchorOf(anna1.deviceId), "fremde Kennung unter eigenem Anker → kein Anker (Glied 2 haelt)");
{
  const full = buildPersonIndex(FULL);
  ok(full.personIdOf(mally.deviceId) !== full.personIdOf(anna1.deviceId),
     "… und keine Vereinigung");
}

// ── 6. UEBERGANG (S15): Bestand von vor 1559 ─────────────────────────────────
await asReceiver();
store.set("aregoland_contacts", JSON.stringify([
  { deviceId: anna1.deviceId, displayName: "Anna", publicKeyJwk: anna1.publicKeyJwk, addedAt: STAMP, accountKeyJwk: annaShare1.accountKeyJwk },
  { deviceId: mally.deviceId, displayName: "M", publicKeyJwk: mally.publicKeyJwk, addedAt: STAMP, accountKeyJwk: annaShare1.accountKeyJwk },
]));
{
  const full = buildPersonIndex(FULL);
  ok(full.personIdOf(mally.deviceId) !== full.personIdOf(anna1.deviceId),
     "Bestands-Anker ohne Beleg vereinigt nicht mehr (S15)");
}
ok(loadContacts().length === 2, "… die Kontakte selbst bleiben unangetastet");
ok(!loadContacts().find((c) => c.deviceId === anna1.deviceId)?.accountKeyJwk,
   "… ihr unbelegter Anker wird beim Lesen abgeraeumt");
// Und er blockiert die spaetere, belegte Bindung nicht (TOFU laeuft sonst auf
// einen Anker, den es fuer den Index gar nicht mehr gibt).
await couple(annaShare1);
ok(!!anchorOf(anna1.deviceId) && !!contactsOf().find((c) => c.deviceId === anna1.deviceId)?.accountKeyCert,
   "… und die belegte Bindung kommt danach durch");

// ── 1b. Der ANFRAGE-Weg: der Anker wird erst beim ANNEHMEN gebunden ─────────
// Er ist der einzige der Eingaenge, bei dem der Payload ZWISCHENGELAGERT wird —
// und damit der einzige, bei dem ein Nachweis auf dem Weg verlorengehen kann,
// ohne dass jemand es merkt: der Kontakt entstuende ganz normal, nur ohne Anker.
// Genau das ist beim Bauen passiert (die Ablage nahm die Beglaubigung mit, die
// Geraete-Bindung nicht), und ohne diesen Fall waere es gruen geblieben.
await asReceiver();
addContactRequest({
  deviceId: annaShare1.deviceId,
  displayName: annaShare1.displayName,
  publicKeyJwk: annaShare1.publicKeyJwk,
  receivedAt: Date.now(),
  // Genau das, was der Empfangs-Weg tut — die Aufzaehlung steht in EINER
  // Funktion und nicht hier, sonst pruefte dieser Fall nur die Abschrift.
  ...carriedAccountAnchor(annaShare1),
});
{
  const req = getContactRequest(annaShare1.deviceId);
  ok(!!req?.accountKeyCert && !!req?.accountKeySignature,
     "die abgelegte Anfrage hebt BEIDE Nachweise auf");
  await couple(req);
  ok(!!anchorOf(annaShare1.deviceId), "angenommene Anfrage → Anker gebunden (ehrlicher Weg traegt)");
}

// ── 8b. Die Nachweise passen durch die Schranke des Servers ─────────────────
// Der Signaling-Server nimmt einen Koppel-Payload nur bis zu einer festen
// Zeichenzahl an (`payload.length > N` → HTTP 400) — an VIER Stellen: Kurzcode
// hinterlegen, Sym-Pairing, Kontakt-Anfrage, Empfehlung. 1559 macht jeden
// Payload um ~300 Zeichen groesser. Reisst die Schranke, bricht nicht der
// Anker, sondern das KOPPELN selbst, und zwar auf allen vier Wegen zugleich.
// Die Schranke wird aus dem Server GELESEN, nicht hier abgeschrieben.
{
  const { readFileSync } = await import("node:fs");
  const server = readFileSync("signaling-server/server.js", "utf8");
  const limits = [...server.matchAll(/payload\.length > (\d+)/g)].map((m) => Number(m[1]));
  warnPoint(limits.length >= 4, `Gegenprobe: die Schranke steht im Server (gefunden: ${limits.length})`);
  const limit = Math.min(...limits);
  // Ein Payload mit realistischem Signal-Bundle (libsignal-Groessen) — ohne das
  // waere die Messung zu guenstig, das Bundle ist der groesste Brocken darin.
  const b64 = (n) => Buffer.from(crypto.getRandomValues(new Uint8Array(n))).toString("base64");
  asIdentity(anna1, "Anna Beispielname");
  asAccountKey(annaAcct.publicKeyJwk, annaAcct.privateKeyJwk);
  store.set("aregoland_al_id", "AL-1234-5678-90");
  store.set("aregoland_local_signal_bundle", JSON.stringify({
    v: 1, deviceId: anna1.deviceId, signalIdentityKey: b64(33), registrationId: 12345,
    signedPreKeyId: 7, signedPreKey: b64(33), signedPreKeySignature: b64(64), accountSig: b64(64),
  }));
  await ensureAccountKeyCert({ allowTouch: false });
  await ensureAccountDeviceBinding();
  const size = encodePayload(createSharePayload(loadIdentity(), 300000)).length;
  ok(size <= limit, `Koppel-Payload passt durch die Server-Schranke (${size} von ${limit})`);
}

// ── 9. Tripwire: kein neuer Weg schreibt den Anker roh aus einem Payload ─────
// Die Reparatur sitzt an acht Stellen, und die neunte entsteht durch Abschreiben
// der alten Zeile. Gezaehlt wird darum in genau den Modulen, die einen Kontakt
// ANLEGEN (`saveContact`), wie oft dort ein `accountKeyJwk:` von Hand gesetzt
// wird. Erlaubt ist KEINE: gebunden wird ueber `provenAccountAnchor`,
// zwischengelagert ueber `carriedAccountAnchor` — beide als Spreizung, nie als
// Feld. Von Hand aufgezaehlt sieht ein halber Nachweis vollstaendig aus, und
// genau so ist beim Bau von 1559 die Geraete-Bindung aus der Anfrage-Ablage
// gefallen.
{
  const { execSync } = await import("node:child_process");
  const sh = (cmd) => execSync(cmd, { encoding: "utf8" }).trim();
  const writers = sh("grep -rl 'saveContact(' src/ --include=*.ts --include=*.tsx || true")
    .split("\n").filter((f) => f && f !== "src/app/auth/contacts.ts");
  warnPoint(writers.length >= 6, `Gegenprobe: die Anlege-Module werden gefunden (${writers.length})`);
  const raw = writers.flatMap((f) => sh(`grep -n 'accountKeyJwk:' ${f} || true`)
    .split("\n").filter(Boolean).map((l) => `${f}:${l}`));
  warnPoint(raw.length === 0, `kein handgesetzter Anker in den Anlege-Modulen (gefunden: ${raw.length})`);
  if (raw.length !== 0) console.error(raw.join("\n"));
}

// ── 9b. Every real binding site, driven with a forged payload (2373c) ────────
// Section 9 only greps for a hand-written `accountKeyJwk:` field, and `couple()`
// above is this test's own copy of the pairing step. So a raw anchor that comes
// in by SPREAD at a real site (`...p, ...(await provenAccountAnchor(p))`) passed
// both: the grep sees no field, and the copy is not the site (measured 1352h).
// Here every contact object literal that spreads `provenAccountAnchor(x)` in
// the contact-writing modules is cut out of its file and EVALUATED, with the
// real `provenAccountAnchor` and `x` = a forged payload (Anna's anchor, with
// and without Mallory's self-made certificate). What the literal builds must
// carry no anchor. The counter-probe: the same literal with Anna's honest
// payload does carry her anchor — so the spread is evaluated, not skipped.
{
  const { ts, parse, findAll, calleeName, drive, spy } = await import("./harness/source-reader.mjs");
  const { execSync } = await import("node:child_process");
  const writers = execSync("grep -rl 'saveContact(' src/ --include=*.ts --include=*.tsx || true", { encoding: "utf8" })
    .trim().split("\n").filter((f) => f && f !== "src/app/auth/contacts.ts");
  const unwrap = (e) => { while (e && (ts.isParenthesizedExpression(e) || ts.isAwaitExpression(e))) e = e.expression; return e; };
  const anchorSpread = (lit) => lit.properties.find((pr) => ts.isSpreadAssignment(pr)
    && ts.isCallExpression(unwrap(pr.expression)) && calleeName(unwrap(pr.expression)) === "provenAccountAnchor");
  // Does the literal end up in `saveContact` — directly, or through the const it is assigned to?
  const reachesSave = (lit) => {
    const p = lit.parent;
    if (ts.isCallExpression(p) && calleeName(p) === "saveContact" && p.arguments[0] === lit) return true;
    if (ts.isVariableDeclaration(p) && ts.isIdentifier(p.name)) {
      let fn = p.parent;
      while (fn && !ts.isFunctionLike(fn)) fn = fn.parent;
      return findAll(fn ?? p.getSourceFile(), (n) => ts.isCallExpression(n) && calleeName(n) === "saveContact"
        && n.arguments[0] && ts.isIdentifier(n.arguments[0]) && n.arguments[0].text === p.name.text).length > 0;
    }
    return false;
  };
  const sites = writers.flatMap((f) => findAll(parse(f), (n) => ts.isObjectLiteralExpression(n) && !!anchorSpread(n))
    .map((lit) => ({ f, lit, arg: unwrap(anchorSpread(lit).expression).arguments[0] })));
  // 2943: the two code-redeem paths (short code, scan) share ONE literal in
  // src/app/lib/contact-accept.ts; the forwarded link keeps its own (2955ca, a
  // request) and is checked below like every other site.
  ok(sites.length >= 5, `Counter-probe: the binding sites are found (${sites.length}, expected at least 5)`);
  ok(sites.some((s) => s.f === "src/app/lib/contact-accept.ts"),
     "Counter-probe: the shared code-redeem site (contact-accept.ts) is among them");
  for (const f of ["src/app/components/AddContactScreen.tsx", "src/app/components/QRCodeScreen.tsx"]) {
    ok(findAll(parse(f), (n) => ts.isCallExpression(n) && calleeName(n) === "acceptContactPayload").length > 0,
       `${f}: redeems through acceptContactPayload (the shared binding site)`);
  }
  const forgedNoProof = { ...mallyShare, accountKeyJwk: annaShare1.accountKeyJwk, accountKeyCert: undefined, accountKeySignature: undefined };
  const forgedSelfCert = { ...mallyShare, accountKeyJwk: annaShare1.accountKeyJwk, accountKeyCert: forgedCert, accountKeySignature: forgedBinding };
  for (const { f, lit, arg } of sites) {
    const where = `${f}:${lit.getSourceFile().getLineAndCharacterOfPosition(lit.getStart()).line + 1}`;
    warnPoint(reachesSave(lit), `${where}: the literal with the anchor spread is what saveContact stores`);
    if (!arg || !ts.isIdentifier(arg)) { ok(false, `${where}: provenAccountAnchor is handed a plain payload name`); continue; }
    const log = [];
    const run = (payload) => drive(`async () => (${lit.getText()})`, {
      [arg.text]: payload,
      provenAccountAnchor: spy("provenAccountAnchor", provenAccountAnchor, log),
    }, { log, name: f }).value();
    const honest = await run(annaShare1);
    ok(honest.accountKeyJwk && JSON.stringify(honest.accountKeyJwk) === JSON.stringify(annaShare1.accountKeyJwk)
      && log.some((e) => e.call && e.name === "provenAccountAnchor"),
       `${where}: counter-probe: the honest payload binds Anna's anchor through this literal`);
    const noProof = await run(forgedNoProof);
    const selfCert = await run(forgedSelfCert);
    ok(!noProof.accountKeyJwk && !noProof.accountKeyCert,
       `${where}: foreign anchor without proofs → the stored contact carries no anchor`);
    ok(!selfCert.accountKeyJwk && !selfCert.accountKeyCert,
       `${where}: foreign anchor with a self-made certificate → the stored contact carries no anchor`);
  }
}

// 2958bn: the caller's identity object is the one from start-up (name = the
// device ID of a nameless sign-up); the first name was set in the profile later
// and stands only in the stored identity. The payload carries the stored name.
{
  const dev = await newDevice();
  store.clear();
  asIdentity(dev, dev.deviceId);
  const startUp = loadIdentity();
  asIdentity(dev, "Prüf-A");
  ok(createSharePayload(startUp, 60000).displayName === "Prüf-A",
     "2958bn: a name set after start-up travels, not the start-up object's empty one");
  const other = await newDevice();
  ok(createSharePayload({ ...startUp, deviceId: other.deviceId, displayName: "Anders" }, 60000).displayName === "Anders",
     "2958bn: a foreign identity object is not replaced by the stored one");
}

console.log(`\n${failed === 0 ? "alle Pruefungen gruen" : `${failed} Fehler`}`);
process.exit(failed === 0 ? 0 : 1);
