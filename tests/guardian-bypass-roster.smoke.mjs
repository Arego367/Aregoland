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
// WIE VERLAESSLICH — gemessen gegen 58a6c8fd, nicht geschaetzt (69 Pruefungen):
//   heiler Baum                                     12 von 12 Laeufen gruen
//   :201 zurueck auf `isSenderAccountBound`          4 von 4 rot  (16 Pruefungen)
//   Filter JE GERAET auf die ganze Liste gelockert   4 von 4 rot  ( 6 Pruefungen)
//   726 (Familien-Verbund) aus dem Index heraus      4 von 4 rot  ( 3 Pruefungen)
//   693 zurueck in den Beweis-Modus                  4 von 4 rot  ( 2 Pruefungen)
//   `keepSelfCertified` ohne Fingerabdruck           4 von 4 rot  ( 1 Pruefung)
//   `learnAccountKeyFromRoster` ohne Pruefung        4 von 4 rot  ( 1 Pruefung)
//   BEIDE Selbst-Zertifizierungen weg (Bypass OFFEN) 4 von 4 rot  ( 4 Pruefungen)
//   `sender` aus der kanonischen Form heraus         4 von 4 rot  ( 2 Pruefungen)
//   nur BEGLAUBIGTE Listen speichern (P16 gebrochen) 4 von 4 rot  ( 8 Pruefungen)
//   834o auf die NORMALE Linie ausgeweitet           4 von 4 rot  ( 6 Pruefungen)
//   alle DREI Bindungen zusammen heraus              4 von 4 rot  ( 8 Pruefungen)
//   Anker-Nachschlag ALLEIN heraus                   0 von 4 rot  — s.u.
//   Kanal-Kennung ALLEIN aus der Kette               0 von 4 rot  — s.u.
// Alle dreizehn nach dem Wachsen des Laufs NEU gefahren, nicht fortgeschrieben —
// die zwei falschen Zahlen unten sind beide dadurch entstanden, dass eine Zahl
// stehenblieb, waehrend sich etwas anderes bewegte.
// ZWEI DAVON NACHGEMESSEN GEGEN 04773608: nach 58a6c8fd wurden noch zwei Module
// angefasst, durch die dieser Lauf geht — `share-consent.ts` (1562ai) und
// `device-roster-share.ts` (1501v). Nachgefahren wurde je der Mutant, dessen
// Rot-Werden DURCH das beruehrte Modul laeuft: der erste → unveraendert 16 rot,
// `sender` → unveraendert 4 von 4 rot (2 Pruefungen), beide bei 69 Pruefungen.
// Beide fremden Aenderungen waren am Ende nur Kommentar — gemessen wurde aber
// VOR dem Nachlesen, sonst haette das Argument („kann mich nicht betreffen")
// die Messung ersetzt, und genau dann misst man gar nicht mehr.
//   DER VORLETZTE IST DER WAHRSCHEINLICHSTE KUENFTIGE GRIFF (Messung des Testers
//   1501x, hier nachgestellt): den Absender-Riegel der Verwalter-Linie (834o)
//   auch auf die normale Kontakt-Linie zu legen — genau das lag in 1501c als
//   Vorschlag auf dem Tisch. Er wuerde den Bypass nicht sicherer machen (der ist
//   ueber den Beweis zu), sondern **P16** brechen: eine weitergereichte Liste
//   fiele dann still durch, statt als Behauptung ohne Beweis dazuliegen. Wer ihn
//   baut, sieht in den sechs roten Zeilen direkt, WAS er bricht.
//
//   GEGENGERECHNET (1501v): der Tester hat `src/` und diesen Lauf in eine
//   Wegwerf-Kopie unter /tmp gelegt (node_modules nur verlinkt) und die Mutanten
//   DORT gefahren — der Aregoland-Baum blieb unberuehrt. Neun von zehn Zahlen
//   stimmten exakt; die zehnte war „alle drei Bindungen zusammen → 7", und die
//   war nicht falsch gemessen, sondern ALT: bei 66 Pruefungen sind es 8, weil
//   Abschnitt 8 eine Zusicherung dazugelegt hat.
// Jeder Mutant wurde vor dem Lesen seines Ergebnisses im Baum nachgewiesen —
// ein Mutant, der nicht greift, meldet dasselbe Gruen wie ein heiler Riegel.
// Wie noetig das ist, hat dieselbe Messung gezeigt: der `learnAccountKeyFromRoster`-
// Mutant stand beim ersten Anlauf mit seinem Marker MITTEN in der Zeile und hat
// den Aufruf auskommentiert statt ihn zu entschaerfen. Er meldete 0 von 4 rot —
// dasselbe Bild wie ein Riegel, der haelt.
// Der erste ist woertlich der Stand, den 1501d gemessen hat. Die drei mittleren
// halten die GEGENRICHTUNG: ohne sie koennte ein Riegel gut aussehen, der den
// ehrlichen Verwalter mitnimmt.
//
// DIE KANAL-KENNUNG BINDET DREIFACH, NICHT ZWEIFACH — und hier stand bis 1501t
// beides falsch: erst eine Zahl, dann meine eigene Korrektur daran.
//
// Bis 1501r stand „Anker aus `verifyRosterAttestation` heraus → 4 von 4 rot (6)".
// Das war stehengeblieben (geschrieben in d5a24904; 1500n/53490641 hat die
// Funktion danach umgebaut) — der Tester hatte in 1501r ausdruecklich dazugesagt,
// dass er die Mutanten-Zahlen NICHT nachzaehlt, und genau die war es.
//
// In 1501s habe ich daraus „zwei Riegel, die einander decken" gemacht. Auch das
// war zu grob. Gemessen sind es DREI Bindungen an die Kanal-Kennung:
//   1. der ANKER-NACHSCHLAG (`find(d => d.deviceId === contactDeviceId)`) — der
//      Kurzschluss: wer nicht in der Liste steht, faellt sofort;
//   2. `senderDeviceId: contactDeviceId` in der KETTE (Glied 1) — die Zeile, die
//      wirklich RECHNET: der genommene Eintrag muss zur Kanal-Kennung hashen;
//   3. `sender` in `canonicalRosterAttestation` — die Nicht-Uebertragbarkeit:
//      unterschrieben wird FUER genau eine Kennung.
// 1 und 2 sind mit Zusicherungen prinzipiell nicht trennbar: der Nachschlag
// garantiert `anchor.deviceId === contactDeviceId`, also rechnen beide immer
// dasselbe. Jeder EINZELN heraus → 0 von 4 rot, beide gemessen. Wer nur „Anker
// und `sender`" als Paar schuetzt, laesst ausgerechnet 2 ungedeckt.
//
// 3 IST trennbar, und das ist Abschnitt 8 (Befund des Testers, 1501t): das
// ZWEITgeraet des Verwalters liefert die Liste des ERSTgeraets aus. Dort ist der
// Anker ERFUELLT — der PC steht beglaubigt in genau dieser Liste —, und es faellt
// allein an Glied 3. Das ist die einzige Lage, in der man `sender` arbeiten sieht.
//   ⚠️ WAS DAS NICHT HEISST: `sender` ist damit kein Riegel gegen einen ANGRIFF.
//   Unter Geschwistern desselben Kontos ist das, was er verhindert, harmlos —
//   Handy und PC sind ohnehin dieselbe Person. Gegen den FREMDEN greifen 1 und 2.
//   Der Satz aus 1500a („unter Geschwister-Geraeten folgenlos") war insofern
//   richtig; falsch war nur der Schluss, man koenne `sender` deshalb ausbauen.
//   Er ist die dritte Lage Farbe auf demselben Blech: einzeln entbehrlich,
//   zusammen der Grund, warum ein einzelner Fehlgriff nichts oeffnet.
//
// DER LETZTE HAENGT SEIT 1559 GANZ AN ABSCHNITT 7b — und das ist der Satz, der
// hier fehlen wuerde, wenn ihn jemand fuer redundant haelt. Die Zeile stammt aus
// 1501k; damals fing der Abschnitt 7 den Mutanten selbst. Seit 1559 kann er das
// nicht mehr: er legt seine Kontakte ohne `accountKeyCert` ab, und der Index
// liest nur belegte Anker — der erschlichene kommt in KEINEM Modus mehr hinein.
// 7b legt den Beleg von Hand daneben und ist damit die einzige Lage, in der der
// volle Index ueberhaupt noch vereinigt. Gemessen gegen ALLE 208 `.mjs`-Eintraege
// des Gates: genau DIESER eine kippt, alle uebrigen bleiben gruen (Tester 1613
// fuer die 203 unter `tests/`, 1477bp fuer die 5 unter `signaling-server/`).
// Die Zahl davor war ZWEIMAL eine Selbstauswahl: erst „13 Laeufe, die
// `provenOnly`/`isSenderAccountProven` im Text tragen" (1559w, nach Textmuster),
// dann „203 Eintraege unter `tests/`" (1559au, nach Verzeichnis) — jedes Mal
// richtig fuer die gezaehlte Menge und enger als die Behauptung. NICHT gemessen
// ist die Playwright-Haelfte. Unter den gruenen ist auch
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
// BEIDE FASSUNGEN BLEIBEN, obwohl sie heute dasselbe Bild erzeugen — sie fallen
// an VERSCHIEDENEN Stellen durch: die mit Zertifikat an Glied 4, die ohne schon
// an `attestableDevices`. Ein Umbau kann die eine Stelle anfassen, ohne die
// andere zu beruehren; dann haelt nur noch eine der beiden Fassungen etwas.
// Wie tragend der Filter ist, hat der Tester unabhaengig nachgerechnet
// (1501r): in VIER von acht Angriffs-Verfassungen stuende das Verwalter-Geraet
// bei gelockertem Filter im Personen-Index. Es ist kein Randfall.
//
// ZWEI WEITERE WEG-1-FASSUNGEN AUS 1501r, beide nachgestellt und beide gemessen
// (Abschnitt 4c und 4d). Der Tester hatte VIER geliefert; die anderen zwei stehen
// bewusst NICHT hier, und auch das ist gemessen statt geraten:
//   Muell-Zertifikat am Fremd-Geraet  → abgelegt 2, beglaubigt 1  (wie Abschnitt 4)
//   Fremd-Geraet als `isMain`         → abgelegt 2, beglaubigt 1  (wie Abschnitt 4)
// Beide enden Zeichen fuer Zeichen wie Abschnitt 4 und fallen an derselben
// Stelle (Glied 4). `isMain` fuettert im Index nur `mainIds` und geht in `union`
// gar nicht ein — nachgesehen in `person-identity.ts`. Sie brauchen also keinen
// eigenen Abschnitt; wer sie spaeter vermisst, findet hier den Grund.
//
// UND EINE KORREKTUR AM URTEIL DES TESTERS, nicht an seiner Messung: die
// untergeschobene Kennung (4c) hat er als „war nie ein Weg und braucht keinen
// Riegel" eingeordnet, weil auch die alte Zeile dort nein sagte. Das erste stimmt,
// das zweite nicht. Nachgemessen tragen ZWEI Zeilen diesen Fall — `keepSelfCertified`
// und die Selbst-Zertifizierung in `verifyAccountKeyCertificate` —, und nimmt man
// beide weg, ist der Verwalter-Bypass WIRKLICH offen. Vor 4c war das ungedeckt:
// `keepSelfCertified` allein weggenommen machte KEINEN von 27 Laeufen rot, die
// diese Module ueberhaupt anfassen; bei beiden weg wurden 2 der 27 rot, aber beide
// aus einem anderen Grund (Zertifikats-Primitive, Haus-Beweis) — kein Lauf verband
// den Griff mit dem Verwalter-Bypass. Dasselbe fuer 4d: `learnAccountKeyFromRoster`
// ohne Pruefung machte 0 von 27 rot.
//   Der Tester hat die Korrektur in 1501t angenommen und unabhaengig bestaetigt —
//   auf einem anderen Weg als meinem, und der Unterschied gehoert dazu: er hat
//   die zwei Zeilen NICHT entfernt, sondern ihr ERGEBNIS von Hand in den Speicher
//   gelegt (Verwalter-Kennung im Eintrag UND in `attested`) und dort `apply`
//   abgelesen, auch beim gesperrten Kind. Meine Zahl oben (4 von 4 rot) kommt
//   dagegen aus echten Mutanten. Zwei Wege, dasselbe Ergebnis.
//
// 4c UND 4d STEHEN AUS VERSCHIEDENEN GRUENDEN HIER — wer spaeter aufraeumt, darf
// sie nicht als dasselbe lesen (Unterscheidung des Testers, 1501t, gemessen):
//   4d ist eine ANGRIFFS-VERFASSUNG — die alte Zeile sagte dort ja.
//   4c ist es NICHT: dort sagte auch die alte Zeile nein. Es steht als
//     UNGEDECKTER RIEGEL hier, nicht als Angriff. Beides ist ein gueltiger Grund,
//     aber nur der erste ist eine Aussage darueber, dass jemand hereinkam.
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
//     Eine SACKGASSE ist es seit 1562 nicht mehr: der Mensch kann es selbst
//     aufloesen (`device-cert-hint.ts` / `GuardianCertBanner` weisen darauf hin,
//     dass die Konto-Beglaubigung fehlt), und dass der Tipp wirklich wirkt,
//     haelt ein eigener Lauf daneben (`guardian-cert-reaches-child`). **P14**
//     ist damit erfuellt: der Grund steht da, und es steht dabei, wer ihn
//     aufloesen kann. Der Ausfall selbst bleibt, bis er es tut.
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
const { ensureAccountKeyCert, verifyAccountKeyCertificate } = await import("../src/app/lib/account-key-cert.ts");
const { buildMyDeviceRosterMessage, handleIncomingDeviceRoster } =
  await import("../src/app/lib/device-roster-share.ts");
const { buildPersonIndex } = await import("../src/app/lib/person-identity.ts");
const { getAttestedContactDevices } = await import("../src/app/lib/contact-device-rosters.ts");
const { resolveGuardianTargets, clearServerVerbuende } =
  await import("../src/app/lib/signal/guardian-targets.ts");
const { setSessionToken } = await import("../src/app/auth/session-token.ts");
const { isSenderMyGuardian, gateIncomingShare } = await import("../src/app/lib/share-consent.ts");


/**
 * 1606: Den Familien-Verbund gibt es nur noch ueber die ECHTE Tuer — die
 * Aufloesung beim eigenen Server. Einen Setzer, dem man eine fertige Gruppe
 * reicht, gibt es nicht mehr (er stellte gemessen einen Fremden in alle
 * Sende-Mengen). Der Lauf stellt darum den SERVER: er antwortet fuer `anker` mit
 * `targets`, und daraus entsteht die Gruppe.
 */
async function seedVerbund(anker, targets) {
  const meId = JSON.parse(store.get("aregoland_identity") ?? "{}").deviceId ?? "ME";
  setSessionToken("test-token");
  const echt = globalThis.fetch;
  globalThis.fetch = async (url) => String(url).includes("/call/guardian-targets")
    ? { ok: true, status: 200, json: async () => ({ ok: true, targets }) }
    : echt(url);
  try {
    await resolveGuardianTargets(meId, { keyType: "jwk", privateKeyJwk: {} }, anker, { kid: meId });
  } finally { globalThis.fetch = echt; }
}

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
  // Dieselbe Liste zusaetzlich aus der Sicht jedes WEITEREN Geraets — gebraucht
  // fuer Abschnitt 8. `msg` wird ZUERST gebaut und bleibt damit unveraendert das,
  // was alle anderen Abschnitte schon benutzen; hier kommt nur etwas dazu.
  const msgs = { [devices[0].deviceId]: msg };
  for (const d of devices.slice(1)) {
    asDevice(d);
    store.set("aregoland_account_key_cert", certs[d.deviceId]);
    store.delete("aregoland_account_devices_share_sig");
    msgs[d.deviceId] = await buildMyDeviceRosterMessage();
  }
  asDevice(devices[0], { isMainDevice: true });
  store.set("aregoland_account_key_cert", certs[devices[0].deviceId]);
  return { devices, acct, certs, msg, msgs };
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
/**
 * `devices` sind rohe Eintraege; `signer` das Geraet, das ausliefert.
 * `declaredAccountKeyJwk` setzt den BEHAUPTETEN Konto-Schluessel abweichend vom
 * unterschreibenden — das ist die einzige Art, den Angriff aus Abschnitt 4d zu
 * bauen, und ueber den ehrlichen Sende-Weg gibt es sie nicht.
 */
async function forgeRoster(signer, acct, signerCert, devices, updatedAt = STAMP, declaredAccountKeyJwk = null) {
  const canonical = canonicalRoster(devices, updatedAt);
  const asKey = (jwk) => ({ keyType: "jwk", privateKeyJwk: jwk });
  return {
    _t: "device_roster",
    senderDeviceId: signer.deviceId,
    devices,
    updatedAt,
    signature: await signData(asKey(signer.privateKeyJwk), canonical),
    accountKeyJwk: declaredAccountKeyJwk ?? acct.publicKeyJwk,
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
  clearServerVerbuende();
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
  await seedVerbund(gHandy.deviceId, [gPc.deviceId]);
  ok(isSenderMyGuardian(gHandy.deviceId, gPc.deviceId), "Zweitgeraet ohne Beweis: der Familien-Verbund (726) traegt");
  ok(gate(gHandy.deviceId, gPc.deviceId, "l3") === "apply", "Zweitgeraet ohne Beweis, mit 726 → apply");
  console.log(`     (ohne 726 und ohne Beweis: ${withoutVerbund ? "Bypass" : "kein Bypass"} — Restflaeche 1501e)`);
  clearServerVerbuende();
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
  await seedVerbund(gHandy.deviceId, [gPc.deviceId]);
  ok(gate(gHandy.deviceId, gPc.deviceId, "s2") === "apply",
     "gesperrtes Kind (FSK 6): Verwalter-Zweitgeraet traegt ueber 726");
  clearServerVerbuende();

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
  // 1606m: ueber die API gelesen — der Schluss steht nicht mehr auf der Platte,
  // dort liegt der BELEG. Gemessen wird damit, was die App benutzt.
  const belegtM = getAttestedContactDevices(mallory.deviceId).map((d) => d.deviceId);
  ok(belegtM.length > 0 && !belegtM.includes(gHandy.deviceId),
     "Vorbedingung: der Eintrag ist beglaubigt — aber NICHT fuer das Verwalter-Geraet");
  ok(!isSenderMyGuardian(gHandy.deviceId, mallory.deviceId), "WEG 1 ohne Beglaubigung → KEIN Bypass (Filter je Geraet)");
  ok(gate(gHandy.deviceId, mallory.deviceId, "w1c") !== "apply", "WEG 1 ohne Beglaubigung → kein apply");
}

// ── 4c. WEG 1 mit UNTERGESCHOBENER Kennung — der Riegel, den keiner hatte ───
// Der Angreifer schreibt die KENNUNG des Verwalters ueber seinen EIGENEN
// Geraete-Schluessel. Der Tester hat den Fall in 1501r gefahren und ihn
// ausdruecklich als „braucht keinen Riegel" eingeordnet — weil auch die alte
// Zeile hier nein sagte, war es in 1501d nie ein Weg.
//
// NACHGEMESSEN STIMMT DIE ZWEITE HAELFTE NICHT: „war nie ein Weg" sagt nichts
// darueber, ob heute eine Zeile ihn traegt. Es tragen ZWEI, und beide waren
// ungedeckt:
//   `keepSelfCertified` (contact-device-rosters.ts) haelt den Eintrag aus dem
//   SPEICHER, `isKeySelfCertifying` in `verifyAccountKeyCertificate` haelt ihn
//   aus dem BEWEIS. Einzeln geriegelt faellt nur der Zwischenstand — nimmt man
//   BEIDE weg, oeffnet der Verwalter-Bypass wirklich.
// Gemessen gegen 9a881643, jeder Mutant vorher im Baum nachgewiesen:
//   `keepSelfCertified` weg   → 0 von 27 Laeufen rot, die diese Module anfassen
//   beide weg                 → Bypass offen; von den 27 werden 2 rot, aber
//                               beide aus einem anderen Grund (Zertifikats-
//                               Primitive und Haus-Beweis). KEIN Lauf verband
//                               den Griff mit dem Verwalter-Bypass.
// Darum steht der Fall hier, und darum misst er den ZWISCHENSTAND mit: das
// Ergebnis „kein Bypass" allein deckt einer der beiden Riegel dem anderen zu.
{
  await asChild(gHandy.deviceId, [mallory.deviceId]);
  const spoofed = await forgeRoster(mallory, attacker.acct, attacker.certs[mallory.deviceId], [
    { deviceId: mallory.deviceId, publicKeyJwk: mallory.publicKeyJwk, isMain: true, updatedAt: STAMP, accountKeyCert: attacker.certs[mallory.deviceId] },
    // Die Kennung des Verwalters — aber der Schluessel des Angreifers.
    { deviceId: gHandy.deviceId, publicKeyJwk: mallory.publicKeyJwk, isMain: false, updatedAt: STAMP, accountKeyCert: attacker.certs[mallory.deviceId] },
  ]);
  ok(await handleIncomingDeviceRoster(mallory.deviceId, spoofed), "Weg 1 untergeschoben: faellt nicht still durch (P16)");
  const stored = JSON.parse(store.get("aregoland_contact_device_rosters") ?? "{}")[mallory.deviceId] ?? {};
  ok(!(stored.devices ?? []).some((d) => d.deviceId === gHandy.deviceId),
     "WEG 1 untergeschoben, ZWISCHENSTAND: die Kennung liegt gar nicht erst im Speicher (keepSelfCertified)");
  ok(!(stored.attested ?? []).includes(gHandy.deviceId),
     "WEG 1 untergeschoben, ZWISCHENSTAND: sie steht auch nicht im Beweis (Glied 4 self-zertifiziert)");
  ok(!isSenderMyGuardian(gHandy.deviceId, mallory.deviceId), "WEG 1 untergeschoben → KEIN Bypass");
  ok(gate(gHandy.deviceId, mallory.deviceId, "w1d") !== "apply", "WEG 1 untergeschoben → kein apply");
}

// ── 4d. WEG 1 mit FREMDEM Konto-Schluessel — wie 7b entstehen WUERDE ─────────
// Der Angreifer behauptet das KONTO des Verwalters: `accountKeyJwk` ist der
// echte oeffentliche Konto-Schluessel der Mutter (er stand auf der Leitung),
// unterschrieben ist mit seinem eigenen. Das faellt an Glied 1+2, also VOR
// Glied 4 — als einzige der Weg-1-Fassungen bleibt hier gar nichts beglaubigt.
//
// WARUM DIESE LAGE HIERHER GEHOERT UND NICHT IN DEN UNTERBAU: Abschnitt 7b legt
// den erschlichenen Konto-Schluessel VON HAND daneben und sagt im Kommentar, ueber
// den echten Weg sei das seit 1559 unerreichbar. Dieser Satz war GELESEN. Hier
// wird er gefahren — der Weg, auf dem sich der Angreifer die Vorbedingung von 7b
// besorgen wuerde, endet an `learnAccountKeyFromRoster`. Gemessen: laesst man
// dort die Pruefung weg (`if (valid && cert)` → `if (cert)`), bindet sich der
// Angreifer den Konto-Schluessel der Mutter an — und von den 27 Laeufen, die
// diese Module anfassen, wird KEIN EINZIGER rot. Zum offenen Bypass fehlt dann
// nur noch 693 im Beweis-Modus, und das haelt 7b.
{
  await asChild(gHandy.deviceId, [mallory.deviceId]);
  const claimedAccount = await forgeRoster(mallory, attacker.acct, attacker.certs[mallory.deviceId], [
    { deviceId: mallory.deviceId, publicKeyJwk: mallory.publicKeyJwk, isMain: true, updatedAt: STAMP, accountKeyCert: attacker.certs[mallory.deviceId] },
    { deviceId: gHandy.deviceId, publicKeyJwk: gHandy.publicKeyJwk, isMain: false, updatedAt: STAMP, accountKeyCert: guardian.certs[gHandy.deviceId] },
  ], STAMP, guardian.acct.publicKeyJwk);
  ok(await handleIncomingDeviceRoster(mallory.deviceId, claimedAccount), "Weg 1 fremdes Konto: faellt nicht still durch (P16)");
  const stored = JSON.parse(store.get("aregoland_contact_device_rosters") ?? "{}")[mallory.deviceId] ?? {};
  // Die Vorbedingung messen, nicht annehmen — sonst prueft die Zeile darunter
  // eine Lage, in der das Verwalter-Geraet gar nicht dabei ist.
  ok((stored.devices ?? []).some((d) => d.deviceId === gHandy.deviceId),
     "Vorbedingung: das Verwalter-Geraet liegt im Eintrag des Angreifers");
  ok((stored.attested ?? []).length === 0,
     "WEG 1 fremdes Konto, ZWISCHENSTAND: NICHTS ist beglaubigt (Glied 1+2 haelt vor Glied 4)");
  const mine = JSON.parse(store.get("aregoland_contacts") ?? "[]").find((c) => c.deviceId === mallory.deviceId) ?? {};
  ok(!mine.accountKeyJwk,
     "WEG 1 fremdes Konto, ZWISCHENSTAND: der Konto-Schluessel des Verwalters wird NICHT an den Angreifer gebunden (1559)");
  ok(!isSenderMyGuardian(gHandy.deviceId, mallory.deviceId), "WEG 1 fremdes Konto → KEIN Bypass");
  ok(gate(gHandy.deviceId, mallory.deviceId, "w1e") !== "apply", "WEG 1 fremdes Konto → kein apply");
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

// ── 8. GESCHWISTER-WEITERREICHEN — die einzige Lage, die `sender` ALLEIN haelt ─
// KEIN ANGRIFF, sondern eine RIEGEL-ISOLIERUNG. Der Unterschied gehoert dazu,
// sonst liest der Naechste hier eine Gefahr, die es nicht gibt: was `sender`
// hier verhindert, ist unter Geschwistern desselben Kontos HARMLOS — Handy und
// PC sind ohnehin dieselbe Person. Der Abschnitt steht trotzdem, weil er die
// einzige Lage ist, in der man `sender` ueberhaupt arbeiten SIEHT.
//
// Der Aufbau (Befund des Testers, 1501t): das ZWEITgeraet des Verwalters
// liefert die Liste des ERSTgeraets aus. Damit ist der Anker ERFUELLT — der PC
// steht mit Beglaubigung in genau dieser Liste —, und Glied 1+2 gehen auf. Es
// faellt allein an Glied 3, weil die Nutzlast die Kennung traegt, FUER die
// unterschrieben wurde. Beide Nachrichten unterscheiden sich in genau EINEM:
// wer sie signiert hat. Nachgemessen gegen 65ff3fd2:
//   PC liefert die Liste des HANDYS aus    Anker haelt: ja   beglaubigt: 0
//   PC liefert seine EIGENE Liste aus      Anker haelt: ja   beglaubigt: 2
//   Fremder liefert die Handy-Liste aus    Anker haelt: NEIN beglaubigt: 0
// Nur in der dritten Zeile greift der Anker — darum trennen die ersten beiden.
//
// BEIDE NACHRICHTEN KOMMEN AUS DEM ECHTEN SENDE-WEG. Das ist hier wesentlich:
// `sender` allein wird heute schon rot, aber an der VORBEDINGUNG von 4b — meine
// von Hand gebaute Nachricht spiegelt die kanonische Form, und die Spiegelung
// passt dann nicht mehr. Das ist ein Formatabgleich, keine Aussage ueber
// Verhalten. Dieser Abschnitt braucht keinen Spiegel und misst darum wirklich,
// was die Zeile TUT.
{
  const eigene = guardian.msgs[gPc.deviceId];
  const weitergereicht = guardian.msgs[gHandy.deviceId];

  // Vorbedingung MESSEN statt annehmen: In BEIDEN Nachrichten steht der PC
  // beglaubigt in der Liste, die er ausliefert. Ohne diese zwei Zeilen koennte
  // die Zusicherung darunter am Anker haengen statt an `sender`.
  // WACHE UEBER DEN AUFBAU SELBST. Die ganze Trennung haengt daran, dass sich
  // die beiden Nachrichten NUR im Unterschriften-Kopf unterscheiden. Driften
  // Stempel oder Geraete-Liste auseinander, bliebe der Abschnitt GRUEN und
  // wuerde nur nicht mehr `sender` isolieren, sondern eine Mischung aus `sender`
  // und Listen-Unterschied — genau die Sorte Gruen, gegen die 4b gebaut ist.
  // Darum steht die Bedingung als Zusicherung da und nicht als Kommentar.
  //
  // IHR AUSLOESER IST EINE ZEILE ENTFERNT, und wo genau, habe ich erst im
  // zweiten Anlauf richtig gemessen. Der Fehlgriff ist: die Beglaubigung vor dem
  // Bauen LOESCHEN statt setzen. Dann signiert `ensureAccountKeyCert` neu und
  // schreibt ueber `announceSelfDevice()` den eigenen Listen-Eintrag neu.
  //
  // ENTSCHEIDEND IST DER ERSTE BAU — der des Erstgeraets, also `msg`:
  //   loeschen vor `const msg = …`      → 2 rot, BEIDE Haelften der Wache
  //   loeschen nur in der `msgs`-Schleife → gruen, folgenlos
  // Der Grund steht in `buildMyDeviceRosterMessage`: es liest `getAccountRoster()`
  // (Zeile 292) VOR `ensureAccountKeyCert` (311). Die neu geschriebene Liste
  // trifft also nie die Nachricht, die sie ausgeloest hat, sondern erst die
  // NAECHSTE. Wer nur in der Schleife loescht, aendert darum gar nichts.
  //
  // ICH HATTE GENAU DAS GEMESSEN und daraus geschlossen, die Wache habe keinen
  // Ausloeser (1501w). Der Tester hat den Griff eine Zeile hoeher gesetzt und
  // beide Haelften rot bekommen (1501x, hier nachgestellt und bestaetigt). Wer
  // eine Wache fuer triggerlos erklaert, hat womoeglich nur an der falschen
  // Stelle gezogen — das ist dieselbe Klasse wie ein Mutant, der nicht greift.
  // Zusaetzlich einzeln belegt: abweichender Stempel → 1 rot, vertauschtes
  // `isMain` in der Liste → 1 rot. Keine der beiden Haelften ist Deko.
  //
  // ⚠️ DIESE ZWEI ZAHLEN GELTEN NUR FUER REINE ZUSICHERUNGS-MUTANTEN — die, die
  // die VERGLEICHS-Seite verdrehen und die Nachricht in Ruhe lassen. Wer den
  // Unterschied stattdessen an der NACHRICHT SELBST erzeugt (der naheliegendere
  // Griff), misst nichts anderes und bekommt trotzdem andere Zahlen: die
  // veraenderte Nachricht wird dann auch nicht mehr ANGENOMMEN, und alles, was
  // unter ihr haengt, faellt mit. Gemessen gegen 04773608:
  //   Vergleichs-Seite verdreht (Stempel bzw. `isMain`)   je 1 rot
  //   `eigene` veraendert (Stempel bzw. `isMain`)         je 5 rot
  //   `weitergereicht` veraendert (Stempel)                  3 rot
  // Der Befund ist vom Tester (1501z, dort mit 5); die 3 kam beim Nachmessen
  // dazu, und sie ist der Grund, warum hier eine REGEL steht und keine Zahl: es
  // sind nicht zwei Lesarten, sondern so viele, wie es Nachrichten gibt. Unter
  // `eigene` haengen vier Zusicherungen, unter `weitergereicht` zwei — die Zahl
  // sagt also, WO gegriffen wurde, nicht wie stark die Wache ist. Wer das nicht
  // weiss, haelt beim naechsten Nachfahren eine der Zahlen fuer falsch und
  // raeumt die Wache ab. Alle drei Lesarten sagen dasselbe: keine Haelfte ist Deko.
  ok(eigene.updatedAt === weitergereicht.updatedAt,
     "Aufbau-Wache: beide Nachrichten tragen denselben Stempel");
  ok(JSON.stringify(eigene.devices) === JSON.stringify(weitergereicht.devices),
     "Aufbau-Wache: beide Nachrichten tragen dieselbe Geraete-Liste — der Unterschied liegt NUR in der Unterschrift");

  for (const [was, m] of [["eigenen", eigene], ["weitergereichten", weitergereicht]]) {
    const eintrag = (m.devices ?? []).find((d) => d.deviceId === gPc.deviceId);
    ok(!!eintrag && await verifyAccountKeyCertificate({
      deviceId: gPc.deviceId, identityPublicKeyJwk: eintrag.publicKeyJwk,
      accountKeyJwk: m.accountKeyJwk, accountKeyCert: eintrag.accountKeyCert,
    }), `Vorbedingung: der ANKER haelt auch in der ${was} Liste des Zweitgeraets`);
  }

  await asChild(gHandy.deviceId, [mallory.deviceId]);
  ok(await handleIncomingDeviceRoster(gPc.deviceId, eigene), "Zweitgeraet liefert seine eigene Liste aus");
  ok(getAttestedContactDevices(gPc.deviceId).length === 2,
     "eigene Liste des Zweitgeraets: BEIDE Geraete beglaubigt");
  // Gegenprobe: der ehrliche Verwalter traegt auf diesem Weg an beiden Geraeten.
  ok(isSenderMyGuardian(gHandy.deviceId, gPc.deviceId), "Gegenprobe: ehrlicher Verwalter traegt ueber die Liste des Zweitgeraets");
  ok(gate(gHandy.deviceId, gPc.deviceId, "g1") === "apply", "Gegenprobe: … und das Gate sagt apply");

  await asChild(gHandy.deviceId, [mallory.deviceId]);
  ok(await handleIncomingDeviceRoster(gPc.deviceId, weitergereicht), "Zweitgeraet reicht die Erstgeraet-Liste weiter (P16)");
  const durch = JSON.parse(store.get("aregoland_contact_device_rosters") ?? "{}")[gPc.deviceId] ?? {};
  // Praezisierung des Testers (1501v): Anker und Kanal-Kennung greifen hier sehr
  // wohl — sie sind nur ERFUELLT. `sender` ist der einzige, der das ERGEBNIS
  // aendert. Der Unterschied ist nicht Wortklauberei: „die anderen zwei versagen
  // hier" wuerde zu einem Riegel gegen Geschwister einladen, und der waere ein
  // zweites Loch.
  ok((durch.attested ?? []).length === 0,
     "GESCHWISTER weitergereicht → NICHTS beglaubigt (nur `sender` aendert hier das Ergebnis)");
  // Und der Eintrag entsteht so oder so — `sender` entscheidet nicht ueber das
  // SPEICHERN, nur darueber, ob die Liste als BEWEIS zaehlt.
  //
  // AUF REINE ERKENNUNG IST DIESE ZEILE REDUNDANT, und das ist gemessen (1501x,
  // fuenf Mutanten): sie feuert in KEINEM allein, es geht immer mindestens eine
  // andere mit hoch. Sie bleibt trotzdem, aus einem anderen Grund — was sonst
  // mit hochgeht, sind fast durchweg VORBEDINGUNGEN („weitergereicht,
  // angenommen"), und die sagen „der Aufbau steht nicht mehr", nicht „die
  // Eigenschaft ist gebrochen". Diese Zeile ist die einzige Zusicherung, die die
  // Eigenschaft SELBST ausspricht: die Liste wird abgelegt, auch ohne Beweis.
  // Wer sie streicht, spart eine Zeile und laesst den Naechsten aus fuenf
  // umgefallenen Vorbedingungen rueckwaerts raten, WAS kaputt ist.
  ok((durch.devices ?? []).length === 2,
     "GESCHWISTER weitergereicht: die Liste wird trotzdem abgelegt (P16 — nichts faellt still durch)");
}

console.log(failed ? `\n${failed} Fehler` : "\nAlle Pruefungen gruen");
process.exit(failed ? 1 : 0);
