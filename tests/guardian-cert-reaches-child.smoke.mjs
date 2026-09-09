// Der Tipp „Geraet bestaetigen" muss WIRKEN — Verwalter-Zweitgeraet beim
// gesperrten Kind (Aufgabe 1562, P14/P16).
//
// DIE LAGE. Ein Fingerabdruck-Konto (Android-Keystore/Passkey) kann seinen
// touch-freien Konto-Schluessel nicht im Hintergrund beglaubigen. Ohne
// Beglaubigung traegt die geteilte Geraete-Liste des Verwalters keinen Beweis,
// beim Kind gilt dann nur noch sein ERSTgeraet (Kanal-Gleichheit) — und beim
// GESPERRTEN Kind (FSK 6) gibt es kein „Annehmen": `gateIncomingShare` verwirft
// still (`dropped`). Der Verwalter schreibt vom PC, beim Kind kommt nichts an,
// und keiner von beiden erfaehrt es.
//
// Aufloesen kann das der Mensch, mit genau einem Tipp (`GuardianCertBanner`,
// seit 1562 app-weit). Dieser Lauf nagelt fest, dass der Tipp haelt, was er
// sagt: nach ihm muss der Verwalter sein gesperrtes Kind vom Zweitgeraet
// erreichen — OHNE gemeinsame Gruppe, OHNE Familien-Verbund (726) und OHNE
// Neustart. Alle drei Traeger sind hier bewusst NICHT im Spiel; wer sie
// mitlaufen liesse, wuerde messen, dass irgendetwas traegt, nicht dass DIESER
// Weg traegt.
//
// WAS GEMESSEN KAPUTT WAR (1562d, der Anlass fuer diesen Lauf). Die
// Beglaubigung wurde beim Tipp erzeugt und abgelegt, der Hinweis verschwand —
// und die Liste ging weiter OHNE Beweis hinaus. Grund: die ausgehende Liste
// liest die Beglaubigung nicht aus dem Zertifikats-Speicher, sondern aus dem
// GESPEICHERTEN Konto-Geraete-Eintrag (`buildSelfDevice`), und der wurde erst
// beim naechsten App-Start neu gebaut. `attestableDevices` verlangt eine
// Beglaubigung JE GERAET, der eigene Eintrag hatte keine, also stand der
// Absender nicht in der beglaubigten Menge — und `buildMyDeviceRosterMessage`
// baut den `rosterAttestation` nur, wenn er selbst darin steht. Der Mensch sah
// ein „erledigt", das keines war (**P16**).
//
// DARUM MISST DIESER LAUF DEN ZWISCHENSTAND MIT (Abschnitt 2b), nicht nur das
// Ergebnis: der eigene Listen-Eintrag muss die Beglaubigung SOFORT tragen. Das
// Endergebnis allein taugt nicht — es laesst sich auch ueber 726 oder den
// Gruppen-Beleg herstellen, und dann bliebe der Lauf gruen, waehrend der Weg
// darunter gebrochen ist.
//
// WAS HIER NICHT GEPRUEFT WIRD. Die Angriffs-Seite — dass ein Fremder den
// Verwalter-Bypass NICHT bekommt — haengt in `guardian-bypass-roster.smoke.mjs`
// und `contact-roster-attestation.smoke.mjs`. Dieser Lauf haelt die
// Gegenrichtung (der EHRLICHE Weg muss offen sein); wer ihn gruen sieht, hat
// die Angriffs-Seite damit nicht mitgeprueft. Beide zusammen, weil ein Riegel,
// der den ehrlichen Verwalter mitnimmt, kein Ergebnis ist, sondern ein
// getauschtes Loch.
//
// WIE VERLAESSLICH — gemessen, nicht geschaetzt (Zahlen unten am Eintrag im
// Deploy-Gate und in Card 3.x). Der Mutant ist woertlich der Stand vor 1562:
// `announceSelfDevice()` aus `ensureAccountKeyCert` heraus.
//
// Laeuft als:  npx tsx tests/guardian-cert-reaches-child.smoke.mjs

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
const { ensureAccountKeyCert, getAccountKeyCertSig } =
  await import("../src/app/lib/account-key-cert.ts");
const { getAccountRoster } = await import("../src/app/lib/account-devices.ts");
const { buildMyDeviceRosterMessage, handleIncomingDeviceRoster } =
  await import("../src/app/lib/device-roster-share.ts");
const { isSenderMyGuardian, gateIncomingShare } = await import("../src/app/lib/share-consent.ts");
const { deviceCertHintCase } = await import("../src/app/lib/device-cert-hint.ts");

let failed = 0;
function ok(cond, msg) { if (!cond) { console.error("FAIL:", msg); failed++; } else console.log("ok:", msg); }

const STAMP = "2026-02-01T00:00:00.000Z";

async function newDevice() {
  const pair = await generateIdentityKeyPair();
  const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(pair);
  return { deviceId: await deriveDeviceIdFromJwk(publicKeyJwk), publicKeyJwk, privateKeyJwk };
}

/** Dieses Geraet sein — `extra` setzt Schluessel-Art / Hauptgeraet-Marke. */
function asDevice(d, extra = {}) {
  store.set("aregoland_identity", JSON.stringify({
    deviceId: d.deviceId, publicKeyJwk: d.publicKeyJwk, privateKeyJwk: d.privateKeyJwk,
    keyType: "jwk", createdAt: "2026-01-01T00:00:00.000Z", ...extra,
  }));
}

/** Der eigene Listen-Eintrag dieses Geraets — der ZWISCHENSTAND, um den es geht. */
function ownEntry(deviceId) {
  return getAccountRoster().find((d) => d.deviceId === deviceId);
}

/**
 * Die Welt des KINDES: eigene Identitaet mit `is_child`, der bezeugte
 * Verwalter-Anker (out-of-band, nicht faelschbar), KEINE Kontakte, FSK 6.
 * Kein Familien-Verbund und keine gemeinsame Gruppe — die beiden anderen
 * Traeger bleiben absichtlich draussen.
 */
async function asLockedChild(guardianId) {
  const me = await newDevice();
  store.clear();
  store.set("aregoland_identity", JSON.stringify({
    deviceId: me.deviceId, publicKeyJwk: me.publicKeyJwk, privateKeyJwk: me.privateKeyJwk,
    keyType: "jwk", createdAt: "2026-01-01T00:00:00.000Z",
    is_child: true, guardians: [guardianId],
  }));
  store.set("aregoland_guardian_anchors", JSON.stringify([{ id: guardianId, updatedAt: "2026-01-01T00:00:00.000Z" }]));
  store.set("aregoland_contacts", JSON.stringify([]));
  store.set("aregoland_fsk", JSON.stringify({ level: 6, verified: true }));
  return me;
}

/** Was das Gate zu einem Paket dieses Absenders sagt. */
function gate(fromDeviceId, peerId, objectId) {
  return gateIncomingShare({
    kind: "shopping_list", objectId, fromDeviceId, peerId,
    title: "Einkauf", payload: { id: objectId, items: [] },
  });
}

// ── Aufbau: Verwalter mit Handy (Erstgeraet) und PC (Zweitgeraet) ────────────
// Der PC hat seine Beglaubigung schon (Software-Konto, touch-frei) — sie steht
// per Konto-Sync im Roster des Handys. Das HANDY hat noch keine: der Zustand
// eines Fingerabdruck-Kontos vor seinem Einrichtungs-Moment.
store.clear();
const handy = await newDevice();
const pc = await newDevice();
const acct = await exportKeyPairAsJWK(await generateIdentityKeyPair());
store.set("aregoland_account_key", JSON.stringify({
  publicKeyJwk: acct.publicKeyJwk, privateKeyJwk: acct.privateKeyJwk, createdAt: "2026-01-01T00:00:00.000Z",
}));

asDevice(pc);
const pcCert = await ensureAccountKeyCert({ allowTouch: false });
ok(!!pcCert, "Vorbedingung: das Zweitgeraet hat seine eigene Beglaubigung");

asDevice(handy, { isMainDevice: true });
store.delete("aregoland_account_key_cert");
store.set("aregoland_account_devices", JSON.stringify({
  [handy.deviceId]: { deviceId: handy.deviceId, publicKeyJwk: handy.publicKeyJwk, isMain: true, updatedAt: STAMP },
  [pc.deviceId]: { deviceId: pc.deviceId, publicKeyJwk: pc.publicKeyJwk, isMain: false, updatedAt: STAMP, accountKeyCert: pcCert },
}));
store.set("aregoland_account_devices_share_at", STAMP);
store.delete("aregoland_account_devices_share_sig");

const pcFremd = await newDevice(); // ein Kontakt, fuer Abschnitt 6

// ── 1. VOR dem Tipp: die Liste traegt keinen Beweis, das Kind sieht nichts ──
// Vorbedingung, nicht Zusicherung: ohne Beglaubigung KANN es keinen Beweis
// geben. Waere hier schon einer, wuerde der Rest dieses Laufs nichts messen.
ok(!getAccountKeyCertSig(), "Vorbedingung: das Erstgeraet hat noch keine Beglaubigung");
const vorher = await buildMyDeviceRosterMessage();
ok(!!vorher && !vorher.rosterAttestation, "Vorbedingung: die Liste geht ohne Beweis hinaus");

{
  const merker = { ...store };
  await asLockedChild(handy.deviceId);
  ok(await handleIncomingDeviceRoster(handy.deviceId, vorher), "Vorbedingung: die unbewiesene Liste kommt beim Kind an");
  ok(gate(handy.deviceId, pc.deviceId, "v1") === "dropped",
     "Vorbedingung: gesperrtes Kind (FSK 6) verwirft das Zweitgeraet still");
  ok(gate(handy.deviceId, handy.deviceId, "v2") === "apply",
     "Gegenrichtung: das ERSTgeraet traegt auch ohne Beweis (Kanal-Gleichheit)");
  void merker;
}

// ── 2. DER TIPP: „Geraet bestaetigen" im Hinweis ────────────────────────────
// Zurueck in die Welt des Verwalter-Handys. Genau der Aufruf, den der Knopf im
// `GuardianCertBanner` macht — nichts nachgebaut.
store.clear();
store.set("aregoland_account_key", JSON.stringify({
  publicKeyJwk: acct.publicKeyJwk, privateKeyJwk: acct.privateKeyJwk, createdAt: "2026-01-01T00:00:00.000Z",
}));
asDevice(handy, { isMainDevice: true });
store.set("aregoland_account_devices", JSON.stringify({
  [handy.deviceId]: { deviceId: handy.deviceId, publicKeyJwk: handy.publicKeyJwk, isMain: true, updatedAt: STAMP },
  [pc.deviceId]: { deviceId: pc.deviceId, publicKeyJwk: pc.publicKeyJwk, isMain: false, updatedAt: STAMP, accountKeyCert: pcCert },
}));
store.set("aregoland_account_devices_share_at", STAMP);
store.delete("aregoland_account_devices_share_sig");

const sig = await ensureAccountKeyCert({ allowTouch: true });
ok(!!sig, "der Tipp erzeugt die Beglaubigung");

// 2b. DER ZWISCHENSTAND — die Zeile, die 1562 gekostet hat. Ohne sie ist alles
// darunter noch herstellbar (726, Gruppen-Beleg), und der Lauf bliebe gruen,
// waehrend dieser Weg gebrochen ist.
ok(ownEntry(handy.deviceId)?.accountKeyCert === sig,
   "der eigene Listen-Eintrag traegt die Beglaubigung SOFORT (kein Neustart noetig)");
// Und er fasst NUR sich selbst an (Schritt F, Punkt 3): der Eintrag des
// Zweitgeraets bleibt unveraendert, es kommt kein Geraet dazu.
ok(ownEntry(pc.deviceId)?.accountKeyCert === pcCert,
   "der Eintrag des Zweitgeraets bleibt unangetastet");
ok(getAccountRoster().length === 2, "es kommt kein Geraet dazu");

const nachher = await buildMyDeviceRosterMessage();
ok(!!nachher.rosterAttestation, "die Liste geht im SELBEN Lauf MIT Beweis hinaus");

// ── 3. Beim gesperrten Kind: aus `dropped` wird `apply` ─────────────────────
{
  await asLockedChild(handy.deviceId);
  ok(await handleIncomingDeviceRoster(handy.deviceId, nachher), "die bewiesene Liste kommt beim Kind an");
  ok(isSenderMyGuardian(handy.deviceId, pc.deviceId),
     "das Verwalter-Zweitgeraet gilt jetzt als Verwalter");
  ok(gate(handy.deviceId, pc.deviceId, "n1") === "apply",
     "gesperrtes Kind (FSK 6): das Zweitgeraet traegt — ohne Gruppe, ohne 726, ohne Neustart");
  ok(gate(handy.deviceId, handy.deviceId, "n2") === "apply",
     "Gegenrichtung: das Erstgeraet traegt weiterhin");
}

// ── 4. Die Form, die ein FINGERABDRUCK-Konto wirklich sendet ────────────────
// Ein Touch-Konto legt seiner Liste KEINE Geraete-Signatur bei (`signature`
// bleibt leer — es duerfte dafuer ein Fingerabdruck-Fenster aufreissen, und das
// darf ein Hintergrund-Lauf nicht). Getragen wird sie allein von der
// Konto-Signatur und der Kette darunter. Hier nachgestellt, weil der Lauf sonst
// nur die Software-Form misst — und die ist nicht die, um die es geht.
{
  const wieTouchKonto = { ...nachher, signature: "" };
  await asLockedChild(handy.deviceId);
  ok(await handleIncomingDeviceRoster(handy.deviceId, wieTouchKonto),
     "Touch-Konto-Form (ohne Geraete-Signatur): die Liste kommt an");
  ok(gate(handy.deviceId, pc.deviceId, "t1") === "apply",
     "Touch-Konto-Form: das Zweitgeraet traegt beim gesperrten Kind");
}

// ── 5. Abgebrochener Touch: ein Nein bleibt ein Nein (**P16**) ──────────────
// Scheitert das Signieren (Nutzer bricht den Fingerabdruck ab), darf NICHTS
// halb passieren: keine Beglaubigung, kein Eintrag, kein Beweis in der Liste.
// Nachgestellt ueber eine Identitaet ohne privaten Schluessel — `getSigningKey`
// faellt dort genauso durch wie ein abgebrochener Touch.
{
  store.clear();
  store.set("aregoland_account_key", JSON.stringify({
    publicKeyJwk: acct.publicKeyJwk, privateKeyJwk: acct.privateKeyJwk, createdAt: "2026-01-01T00:00:00.000Z",
  }));
  store.set("aregoland_identity", JSON.stringify({
    deviceId: handy.deviceId, publicKeyJwk: handy.publicKeyJwk, keyType: "jwk",
    isMainDevice: true, createdAt: "2026-01-01T00:00:00.000Z",
  }));
  store.set("aregoland_account_devices", JSON.stringify({
    [handy.deviceId]: { deviceId: handy.deviceId, publicKeyJwk: handy.publicKeyJwk, isMain: true, updatedAt: STAMP },
    [pc.deviceId]: { deviceId: pc.deviceId, publicKeyJwk: pc.publicKeyJwk, isMain: false, updatedAt: STAMP, accountKeyCert: pcCert },
  }));
  store.set("aregoland_account_devices_share_at", STAMP);
  store.delete("aregoland_account_devices_share_sig");

  ok((await ensureAccountKeyCert({ allowTouch: true })) === null, "abgebrochener Touch: keine Beglaubigung");
  ok(!ownEntry(handy.deviceId)?.accountKeyCert, "abgebrochener Touch: kein Eintrag in der eigenen Liste");
  const halb = await buildMyDeviceRosterMessage();
  ok(!halb.rosterAttestation, "abgebrochener Touch: die Liste behauptet keinen Beweis");
}

// ── 6. WEM der Hinweis ueberhaupt gilt (1562, zweiter Teil) ────────────────
// Die Bedingung ist die Aussage, die schiefgehen kann: bis 1562o verlangte sie
// verknuepfte Kinder, und ein KINDERLOSES Konto mit Zweitgeraet sah nie etwas —
// obwohl seit 1561 auch die Sende-Ziele am Beweis-Modus haengen und sein
// Zweitgeraet bei Anrufen still bleibt (1561e, Zeile H5: dort gibt es kein
// Netz). Darum steht sie in `device-cert-hint.ts` und nicht in der Komponente:
// so ist sie ohne React pruefbar.
//
// Jeder Fall setzt die Welt vollstaendig neu auf, statt einen Zustand
// weiterzudrehen — sonst prueft der zweite Fall den Rest des ersten mit.
{
  const zweitgeraet = { deviceId: pc.deviceId, publicKeyJwk: pc.publicKeyJwk, isMain: false, updatedAt: STAMP, accountKeyCert: pcCert };
  const selbst = { deviceId: handy.deviceId, publicKeyJwk: handy.publicKeyJwk, isMain: true, updatedAt: STAMP };

  /** Eine Welt bauen und den Fall ablesen. `opts` sagt, was drin ist. */
  const fall = (opts) => {
    store.clear();
    store.set("aregoland_account_key", JSON.stringify({
      publicKeyJwk: acct.publicKeyJwk, privateKeyJwk: acct.privateKeyJwk, createdAt: "2026-01-01T00:00:00.000Z",
    }));
    store.set("aregoland_identity", JSON.stringify({
      deviceId: handy.deviceId, publicKeyJwk: handy.publicKeyJwk, privateKeyJwk: handy.privateKeyJwk,
      // Fingerabdruck-Konto: nur dort fehlt die Beglaubigung ueberhaupt je.
      keyType: opts.touch === false ? "jwk" : "android-keystore", keystoreAlias: "x",
      isMainDevice: true, createdAt: "2026-01-01T00:00:00.000Z",
      // 1657j: `isChildAccount` liest ZWEI Formen (`is_child === true` ODER
      // `accountType === "child"`, siehe `child-lock.ts`). `kindKonto: true`
      // meint die erste, `kindKonto: "<wort>"` setzt `accountType: "<wort>"` —
      // mit `"child"` die zweite Form, mit irgendetwas anderem die Gegenprobe
      // auf den GENAUEN Vergleich. Beide Formen gefahren, sonst faellt die
      // zweite spaeter aus `isChildAccount` heraus und dieser Lauf bleibt
      // gruen — die Sorte, die still bricht.
      //
      // Die Fallunterscheidung fragt `=== true` und nicht bloss auf
      // Wahrheitswert: beim ersten Anlauf tat sie das, und damit wurde JEDE
      // Zeichenkette zu `is_child: true` — die Gegenprobe unten war dann ein
      // echtes Kind-Konto und fiel zu Recht um. Genau dafuer ist sie da.
      ...(opts.kindKonto === true ? { is_child: true, guardians: ["x".repeat(24)] }
        : typeof opts.kindKonto === "string" ? { accountType: opts.kindKonto, guardians: ["x".repeat(24)] }
        : {}),
    }));
    const roster = { [handy.deviceId]: selbst };
    if (opts.zweitgeraet !== false) roster[pc.deviceId] = zweitgeraet;
    store.set("aregoland_account_devices", JSON.stringify(roster));
    store.set("aregoland_account_devices_share_at", STAMP);
    // Form wie `loadLinkedChildren` sie verlangt: `childId` + `displayName`.
    // Beim ersten Anlauf stand hier `name` — der Filter warf den Eintrag weg,
    // und der Verwalter-Fall fiel auf "contacts" zurueck. Genau dafuer ist der
    // Abschnitt da.
    if (opts.kinder) store.set("aregoland_linked_children", JSON.stringify([{ childId: "k1", displayName: "Kind" }]));
    if (opts.kontakte) store.set("aregoland_contacts", JSON.stringify([{ deviceId: pcFremd.deviceId, displayName: "Alex", addedAt: STAMP }]));
    // 1606j: eine gemeinsame Gruppe, in der das ERSTgeraet dieses Kontos steht.
    // Genau so sieht der Mitglieder-Spiegel aus: EIN Geraet je Person, und das
    // handelnde Zweitgeraet ist nicht dieses eine.
    if (opts.gruppe) store.set("aregoland_group_members", JSON.stringify({ g1: [{ deviceId: handy.deviceId, displayName: "ich", role: "owner" }] }));
    if (opts.beglaubigt) store.set("aregoland_account_key_cert", opts.beglaubigt);
    return deviceCertHintCase();
  };

  // Der Fall, um den es 1562o ging — vorher stumm.
  ok(fall({ kontakte: true }) === "contacts",
     "kinderloses Konto mit Kontakten und Zweitgeraet: Hinweis (der Fall aus 1561)");
  // Und der alte Fall bleibt der alte — mit seinem eigenen, schwereren Text.
  ok(fall({ kinder: true }) === "guardian",
     "Konto mit verknuepften Kindern: weiterhin der Verwalter-Text");
  ok(fall({ kinder: true, kontakte: true }) === "guardian",
     "beides: der Verwalter-Fall gewinnt (ein Hinweis, nicht zwei)");

  // Die drei Vorbedingungen, jede einzeln — sonst deckt eine den Ausfall der
  // anderen zu und der Hinweis stuende irgendwann ueberall. (Es waren vier;
  // `kein Kind-Konto` ist mit 1657 zum Verwalter-Fall gewandert, wo sein Grund
  // hingehoert — die Zeilen dazu stehen unten.)
  ok(fall({ kontakte: true, kinder: true, zweitgeraet: false }) === "none",
     "ohne Zweitgeraet: kein Hinweis (es gibt nichts zu verlieren)");
  ok(fall({ kontakte: true, kinder: true, touch: false }) === "none",
     "Software-Konto: kein Hinweis (es beglaubigt sich touch-frei selbst)");
  // 1657: HIER STAND BIS DAHIN `=== "none"` MIT DEM TITEL „Kind-Konto: kein
  // Hinweis" — und genau die Zeile war der Ausfall. `isChildAccount` sass als
  // VIERTE Vorbedingung ganz oben und schnitt alle drei Faelle ab, obwohl sein
  // Grund nur fuer einen traegt (ein Kind ist kein Verwalter). Ein Kind auf
  // Android ist ein Fingerabdruck-Konto (834): sein Zweitgeraet fiel aus den
  // Kreis-Zielen, und niemand sagte es ihm — **P14**, und das Alter aendert an
  // der Erreichbarkeit nichts (**R12**).
  ok(fall({ kontakte: true, kindKonto: true }) === "contacts",
     "Kind-Konto mit Kontakten: Hinweis (der Fall aus 1657)");
  ok(fall({ gruppe: true, kindKonto: true }) === "groups",
     "Kind-Konto im Kreis: Hinweis (der Fall aus 1657)");
  // Die GEGENRICHTUNG, und sie ist die Haelfte, die den Rest der Zeile traegt:
  // der Verwalter-Text bleibt dem Kind erspart. Ohne diese Zeile koennte jemand
  // `isChildAccount` ganz ausbauen, und einem Kind erschiene „damit dein Kind
  // deine anderen Geraete erkennt".
  ok(fall({ kinder: true, kindKonto: true }) === "none",
     "Kind-Konto mit (fremd gesetzten) verknuepften Kindern: KEIN Verwalter-Text");
  ok(fall({ kinder: true, kontakte: true, kindKonto: true }) === "contacts",
     "Kind-Konto: der Verwalter-Fall faellt aus, der Kontakt-Fall bleibt");
  ok(fall({ kindKonto: true }) === "none",
     "Kind-Konto ohne Kontakt und ohne Kreis: kein Hinweis (niemand, dem gegenueber es zaehlt)");
  // Und die drei Vorbedingungen gelten fuer das Kind unveraendert — sonst
  // stuende der Hinweis dort, wo er fuer alle anderen zu Recht schweigt.
  ok(fall({ kontakte: true, kindKonto: true, zweitgeraet: false }) === "none",
     "Kind-Konto ohne Zweitgeraet: kein Hinweis");
  ok(fall({ kontakte: true, kindKonto: true, touch: false }) === "none",
     "Kind-Konto als Software-Konto: kein Hinweis (es beglaubigt sich touch-frei selbst)");

  // 1657j: DIESELBEN Zusicherungen ueber die ZWEITE Kind-Form (`accountType`).
  // Der Prueferf hat beide gefahren und beide tragen (1657f) — ungedeckt war
  // nicht das Verhalten, sondern der HALT. Ohne diese Zeilen koennte die zweite
  // Form spaeter aus `isChildAccount` fallen, ohne dass etwas rot wird.
  // JEDE dieser Zeilen setzt `kinder: true` DAZU, und das ist der ganze Punkt:
  // ohne verknuepfte Kinder haengt das Ergebnis gar nicht an `isChildAccount`,
  // und die Zeile waere trivial wahr. Beim ersten Anlauf stand hier
  // `fall({ kontakte: true, kindKonto: "child" }) === "contacts"` — gemessen
  // blieb das gruen, auch als die zweite Form ganz aus `isChildAccount` heraus
  // war. Erst mit `kinder: true` faellt der Verwalter-Text weg oder eben nicht,
  // und genau dieser Unterschied ist die zweite Form.
  ok(fall({ kinder: true, kontakte: true, kindKonto: "child" }) === "contacts",
     "Kind-Konto ueber `accountType`: Verwalter-Fall faellt aus, Kontakt-Fall bleibt");
  ok(fall({ kinder: true, gruppe: true, kindKonto: "child" }) === "groups",
     "Kind-Konto ueber `accountType`: Verwalter-Fall faellt aus, Kreis-Fall bleibt");
  ok(fall({ kinder: true, kindKonto: "child" }) === "none",
     "Kind-Konto ueber `accountType`: KEIN Verwalter-Text");
  // Und die Gegenprobe, ohne die die drei Zeilen nichts sagen: `accountType`
  // mit einem ANDEREN Wert ist kein Kind-Konto. Sie nagelt den genauen
  // Vergleich fest — ohne sie waere „`accountType` ist ueberhaupt gesetzt"
  // genauso gruen, und aus einem Erwachsenen mit gesetztem Feld wuerde still
  // ein Kind.
  ok(fall({ kinder: true, kindKonto: "adult" }) === "guardian",
     "Gegenprobe: `accountType` mit anderem Wert ist KEIN Kind (Verwalter-Text steht)");
  ok(fall({}) === "none",
     "weder Kinder noch Kontakte noch Gruppe: kein Hinweis (niemand, dem gegenueber es zaehlt)");

  // ── 1606j: die gemeinsame Gruppe zaehlt auch ────────────────────────────
  // Bis dahin war die Gruppe ein NETZ — der Gruppen-Beleg (1477) trug das
  // Zweitgeraet auch ohne Beglaubigung. Seit 1606f verlangt der Beleg die eigene
  // Beglaubigung des handelnden Geraets, also genau das, was hier fehlt. Damit
  // ist der Verlust da, und ohne diese Zeile waere er OHNE WORT: ein Konto mit
  // Gruppe, aber ohne Kinder und ohne Kontakte, fiel auf "none" durch (**P14**).
  ok(fall({ gruppe: true }) === "groups",
     "Konto nur mit gemeinsamer Gruppe: Hinweis (seit 1606f ist die Gruppe kein Netz mehr)");
  // Und die Rangfolge — ein Hinweis, nicht drei. Der schwerere gewinnt.
  ok(fall({ gruppe: true, kontakte: true }) === "contacts",
     "Gruppe und Kontakte: der Kontakt-Text gewinnt");
  ok(fall({ gruppe: true, kinder: true }) === "guardian",
     "Gruppe und Kinder: der Verwalter-Text gewinnt");
  // Die drei Vorbedingungen gelten fuer den Gruppen-Fall genauso — sonst stuende
  // er, wo die anderen zu Recht schweigen.
  ok(fall({ gruppe: true, touch: false }) === "none",
     "Gruppe, aber Software-Konto: kein Hinweis");
  ok(fall({ gruppe: true, zweitgeraet: false }) === "none",
     "Gruppe, aber nur ein Geraet: kein Hinweis");
  ok(fall({ gruppe: true, beglaubigt: JSON.stringify({ pub: "x", sig: "y" }) }) === "groups",
     "Gegenprobe: eine Beglaubigung auf einen FREMDEN Schluessel zaehlt als fehlend");

  // WIE VERLAESSLICH die drei Zeilen sind — gemessen gegen 753c2630, jeder
  // Mutant vorher im Baum nachgewiesen:
  //   Gruppen-Fall ganz heraus        4 von 4 rot (2 Pruefungen)
  //   Rangfolge verdreht (Gruppe vor
  //   Kontakten)                      4 von 4 rot (1 Pruefung)
  // Der zweite ist der wichtigere: ohne ihn koennte jemand den Fall einbauen
  // und dabei den KONTAKT-Text verdraengen, ohne dass etwas rot wird — der
  // Hinweis staende dann da und saehe richtig aus, waehrend er den falschen
  // Verlust benennt.
  //
  // WAS HIER BEWUSST NICHT STEHT: dass in dieser Lage kein Beleg mehr gebaut
  // wird. Das ist der heutige Zustand und ein gemessener Preis (1606j), aber
  // eine Zusicherung darauf wuerde beim Reparieren rot und den Deploy fuer alle
  // aufhalten. Festgenagelt ist die Eigenschaft, die in JEDEM Fall gelten muss:
  // der Verlust hat ein Wort (**P14**).

  // Und er geht wieder weg, sobald die Beglaubigung da ist — auch das ist eine
  // Zusicherung: ein Hinweis, der stehen bleibt, waere ein zweiter Ausfall.
  {
    store.clear();
    store.set("aregoland_account_key", JSON.stringify({
      publicKeyJwk: acct.publicKeyJwk, privateKeyJwk: acct.privateKeyJwk, createdAt: "2026-01-01T00:00:00.000Z",
    }));
    store.set("aregoland_identity", JSON.stringify({
      deviceId: pc.deviceId, publicKeyJwk: pc.publicKeyJwk, privateKeyJwk: pc.privateKeyJwk,
      keyType: "jwk", createdAt: "2026-01-01T00:00:00.000Z",
    }));
    const echt = await ensureAccountKeyCert({ allowTouch: false });
    ok(fall({ kontakte: true, beglaubigt: JSON.stringify(JSON.parse(store.get("aregoland_account_key_cert"))) }) === "none",
       "mit gueltiger Beglaubigung: kein Hinweis mehr");
    void echt;
  }
}

// ── 7. EIN GERAET ALLEIN GENUEGT NICHT (1657s) ──────────────────────────────
//
// WARUM DIESER ABSCHNITT EXISTIERT. Seit 1657n haengen DREI Oberflaechen-Texte
// an genau einer Eigenschaft — `guardianCert.bannerBody`, `contactsBody` und
// `groupsBody` sagen alle „Bestaetige jedes deiner Geraete einmal — auch die
// anderen, nicht nur dieses". Gemessen ist sie (Pruefer 1657m/q ueber Kreis-Beleg
// und Anruf-Ziele, Developer 1657n ueber diesen Weg hier), gehalten war sie von
// KEINEM Lauf: die Abschnitte oben fahren die Verfassung, in der beide bestaetigt
// sind. Wird der Code spaeter so gelockert, dass EINE Bestaetigung reicht, sind
// alle drei Texte wieder falsch und nichts wird rot (Befund des Pruefers, 1657q).
//
// BEIDE HAELFTEN, NICHT EINE — sie fallen an verschiedenen Stellen, und keine
// deckt die andere:
//   · „nur das ZWEITgeraet bestaetigt": der AUSLIEFERNDE steht nicht in
//     `attestableDevices`, also baut `buildMyDeviceRosterMessage` gar kein
//     `rosterAttestation`; und selbst wenn, faellt der Anker an Glied 1+2
//     (`verifyAccountKeyCertificate` gibt ohne Beglaubigung `false`).
//   · „nur das ERSTgeraet bestaetigt": die Liste geht MIT Beweis hinaus, der
//     Eintrag des Zweitgeraets faellt aber an Glied 4 durch (dieselbe Funktion,
//     je Geraet).
//
// ⚠️ DIE EIGENSCHAFT HAENGT AN DREI ZEILEN, NICHT AN EINER — darum erreicht KEIN
// Ein-Zeilen-Mutant DIESE HALTE. „Diese Halte", nicht „den Lauf": das ist der
// Unterschied, an dem die erste Fassung dieses Absatzes im Gate gescheitert ist
// (Befund des Pruefers, 1657v). Gemessen von mir gegen acc4d813 (je 3 Laeufe,
// jeder Mutant vorher im Baum nachgewiesen) und vom Pruefer unabhaengig gegen
// 27afe316 mit demselben Ergebnis; die eine strittige Zeile habe ich gegen
// b9d6a508 nachgefahren, 3/3:
//   `attestableDevices` ohne die Cert-Bedingung ALLEIN
//        -> beide neuen Halte gruen (das Zweitgeraet kommt zwar in die Menge,
//           faellt aber an Glied 4). Der LAUF ist dabei trotzdem 2 ROT — an den
//           ALTEN Halten „die Liste geht ohne Beweis hinaus" und „abgebrochener
//           Touch". Die Zeile ist also NICHT ungedeckt, nur nicht von hier.
//   Glied 4 ALLEIN weggelassen
//        -> neue Halte gruen, Lauf gruen (das Zweitgeraet ist gar nicht erst in
//           der Menge).
//   die Kette ALLEIN gelockert
//        -> neue Halte gruen, Lauf gruen (ohne Beweis kommt die Liste nicht bis
//           dorthin).
// Erst Filter + Glied 4 zusammen -> rot am „nur das ERSTgeraet"-Halt; alle drei
// -> rot an beiden. Das ist eine Eigenschaft des CODES (doppelt verriegelt),
// keine Schwaeche dieser Halte — aber wer SIE nachmisst, muss die Zeilen
// ZUSAMMEN herausnehmen, sonst liest er ein falsches Gruen.
//
// Die POSITIV-KONTROLLE (beide bestaetigt -> es traegt) steht dabei nicht aus
// Hoeflichkeit da: ohne sie waere dieser Abschnitt auch dann gruen, wenn gar
// nichts mehr ginge, und genau das waere die stille Sorte.
{
  const w = await newDevice();          // Erstgeraet — das Kind kennt den Verwalter hierueber
  const z = await newDevice();          // Zweitgeraet
  const konto = await exportKeyPairAsJWK(await generateIdentityKeyPair());
  const kanon = (j) => JSON.stringify({ kty: j.kty, crv: j.crv, x: j.x, y: j.y });

  /** Eine echte Beglaubigung fuer ein Geraet — das ist „einmal bestaetigt". */
  const certFuer = async (d) => {
    store.clear();
    store.set("aregoland_account_key", JSON.stringify({
      publicKeyJwk: konto.publicKeyJwk, privateKeyJwk: konto.privateKeyJwk, createdAt: "2026-01-01T00:00:00.000Z",
    }));
    asDevice(d);
    store.delete("aregoland_account_key_cert");
    return ensureAccountKeyCert({ allowTouch: true });
  };
  const certW = await certFuer(w);
  const certZ = await certFuer(z);
  ok(!!certW && !!certZ, "Vorbedingung: fuer beide Geraete laesst sich eine Beglaubigung erzeugen");

  /** Die Welt auf dem ERSTgeraet — `hat` sagt, welche Eintraege beglaubigt sind. */
  const welt = (hat) => {
    store.clear();
    store.set("aregoland_account_key", JSON.stringify({
      publicKeyJwk: konto.publicKeyJwk, privateKeyJwk: konto.privateKeyJwk, createdAt: "2026-01-01T00:00:00.000Z",
    }));
    asDevice(w, { isMainDevice: true });
    const eintrag = (d, c) => ({
      deviceId: d.deviceId, publicKeyJwk: d.publicKeyJwk, isMain: d === w, updatedAt: STAMP,
      ...(c ? { accountKeyCert: c } : {}),
    });
    store.set("aregoland_account_devices", JSON.stringify({
      [w.deviceId]: eintrag(w, hat.erst ? certW : null),
      [z.deviceId]: eintrag(z, hat.zweit ? certZ : null),
    }));
    store.set("aregoland_account_devices_share_at", STAMP);
    store.delete("aregoland_account_devices_share_sig");
    // Abgelegt wird `{pub, sig}` — eine NACKTE Signatur zaehlt als fehlend
    // (`loadStored`), und dieser Abschnitt haette dann seinen eigenen Aufbau
    // gemessen statt den Code. Genau der Fehlgriff aus 1657l.
    if (hat.erst) store.set("aregoland_account_key_cert", JSON.stringify({ pub: kanon(konto.publicKeyJwk), sig: certW }));
  };

  /** Eine Verfassung ganz fahren: Liste auf dem Erstgeraet bauen, beim Kind einspielen. */
  const fahre = async (hat, marke) => {
    welt(hat);
    const msg = await buildMyDeviceRosterMessage();
    await asLockedChild(w.deviceId);
    const kam = await handleIncomingDeviceRoster(w.deviceId, msg);
    return {
      kam: !!kam,
      zweitTraegt: gate(w.deviceId, z.deviceId, "s" + marke) === "apply",
      erstTraegt: gate(w.deviceId, w.deviceId, "e" + marke) === "apply",
    };
  };

  const nurZweit = await fahre({ erst: false, zweit: true }, "1");
  ok(!nurZweit.zweitTraegt,
     "nur das ZWEITgeraet bestaetigt: es traegt beim Kind NICHT — ein Geraet allein genuegt nicht");

  const nurErst = await fahre({ erst: true, zweit: false }, "2");
  ok(!nurErst.zweitTraegt,
     "nur das ERSTgeraet bestaetigt: das Zweitgeraet traegt ebenfalls nicht");
  // Und in DIESER Haelfte kommt die Liste sehr wohl an — sonst waere die Zeile
  // darueber auch dann wahr, wenn gar nichts durchginge.
  ok(nurErst.kam && nurErst.erstTraegt,
     "Gegenprobe zur Haelfte: die Liste kommt an und das Erstgeraet traegt");

  const beide = await fahre({ erst: true, zweit: true }, "3");
  ok(beide.zweitTraegt,
     "POSITIV-KONTROLLE: mit BEIDEN Bestaetigungen traegt das Zweitgeraet");

  // VERLAESSLICHKEIT — gemessen gegen acc4d813, je 3 Laeufe, jeder Mutant vorher
  // im Baum nachgewiesen:
  //   Filter + Glied 4 zusammen heraus      3/3 rot, an „nur das ERSTgeraet"
  //   Filter + Glied 4 + Kette heraus       3/3 rot, an BEIDEN neuen Halten
  //   heiler Baum                           3/3 gruen
  // Der zweite ist die Lockerung, um die es geht: „eine Bestaetigung reicht".
  // Der erste zeigt, dass die zwei Halte NICHT dieselbe Zeile messen — er
  // toetet den einen und laesst den anderen stehen.
}

console.log(failed ? `\n${failed} Pruefung(en) ROT` : "\nAlle Pruefungen gruen");
process.exit(failed ? 1 : 0);
