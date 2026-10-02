// Die Zustell-Tuer wird BENUTZT: Nachricht, Datei, Anruf und Klingeln gehen
// durch sie hindurch — und die Ziel-Mengen haben sich dabei nicht verschoben
// (Deckblatt 1661, Schritt B).
//
// WARUM DIESER LAUF NEBEN `delivery-pipeline.smoke.mjs` STEHT. Der dortige Lauf
// sagt ausdruecklich, was er NICHT deckt: „er sagt nichts darueber, ob die App
// diese Tuer benutzt" — zum Zeitpunkt von Schritt A rief sie niemand. Genau das
// ist die Zusage von Schritt B, und sie ist eine andere: dort wird gemessen,
// dass die Tuer richtig ANTWORTET, hier, dass der Verkehr wirklich durch sie
// laeuft und sich dabei nichts verschoben hat.
//
// DIE EINE FRAGE, DIE ALLES TRAEGT: hat sich beim Umhaengen eine ZIEL-MENGE
// verschoben? Ein Umhaengen, das mehr oder weniger Geraete erreicht, ist keine
// Umhaengung, sondern eine Verhaltensaenderung — und zwar an der Stelle, an der
// 1561 sieben Sende-Stellen auf eine gezogen hat. Abschnitt 1 misst das gegen
// die ALTEN Aufloeser (`resolveCallTargets`, `deliveryFanOut`), Feld fuer Feld,
// nicht gegen eine Abschrift ihrer Ergebnisse.
//
// WAS DIESER LAUF PRUEFT:
//
//  1. GLEICHHEIT DER ZIEL-MENGEN. Fuer `message`/`file`/`call` gegen
//     `resolveCallTargets`, fuer `group-call` gegen `deliveryFanOut` — an echten
//     P-256-Schluesseln und echten, beglaubigten Geraete-Listen (**A13**,
//     derselbe Aufbau wie `delivery-targets.smoke.mjs`). Mit Gegenprobe in beide
//     Richtungen: die Menge traegt wirklich ein Zweitgeraet (sonst hiesse
//     „gleich" nur, dass beide leer sind), und eine Sorte mit ANDERER Spalte 1
//     (`task`, `anchor-only`) ist ungleich — sonst hiesse „gleich" nur, dass
//     der Vergleich nichts sieht.
//  2. DER WECK-KANAL KOMMT AUS DER ZEILE. Und zwar als BEZIEHUNG zwischen
//     Anruf und Klingeln („beide klingeln nativ, genau EINES weckt zusaetzlich"),
//     nicht als Vorkommen einzelner Werte: eine Vertauschung traegt dieselben
//     Werte (1575f).
//  3. DIE ANWEISUNG WIRD AUSGEFUEHRT — gemessen am ECHTEN Push-Modul gegen
//     einen abgefangenen `fetch`, also an den wirklich gerufenen Endpunkten
//     (`/push/call`, `/push/wakeup`), nicht an einem Nachbau. Dazu der Wurf,
//     wenn ein Anruf-Push ohne Anruf-Art verlangt wird: ein Klingeln, das nicht
//     klingelt, saehe von aussen aus wie ein Empfaenger, der nicht abnimmt
//     (**P16**).
//  4. DIE DATEI-SPALTE, DIE BEIM UMHAENGEN ENTSTANDEN IST. Seit 1758h
//     `clearedBy: "ack-if-acknowledged"` (davor `parkAt: "before-send-if-acked"`)
//     — in Schritt A stand dort `before-send` und der Alt-Client-Vorbehalt als
//     HALBSATZ im Kommentar daneben. Gemessen wird die Beziehung: dieselbe
//     Sorte, zwei Gegenseiten, dieselbe Reihenfolge, zwei Arten zu raeumen.
//  5. EIN FEHLENDER SPIEGEL SAGT NEIN STATT ZU SCHWEIGEN (`mirrored`).
//  6. DER ECHTE FAN-OUT. `fanOutText` gegen eine Attrappen-Leitung: die Ziele
//     der Zeile werden bedient, VOR dem Senden liegt die Nachricht wirklich in
//     der Warteschlange (in `localStorage` nachgesehen, nicht behauptet), und
//     das nicht erreichte Geraet wird geweckt.
//  7. DIE SENDE-HISTORIE HAT ZWEI ZEITPUNKTE (Schritt C). `sendHistory` war ein
//     `boolean`, und zwei Zeilen mit demselben `true` taten Verschiedenes: die
//     Nachricht bucht „gesendet" NACH dem Senden, Datei und Aufgabe schon beim
//     VORMERKEN (dort ist es eine Resend-Drossel). Wieder als BEZIEHUNG
//     gemessen, mit einer Gegenprobe an einer Zeile, die gar nichts bucht.
//  8. DIE SENDE-STELLEN RUFEN DIE TUER WIRKLICH — zehn Sorten in zwei Dateien
//     (React-Hook und `App.tsx`, beide nicht importierbar), darum ein
//     Quelltext-Riegel. Gefragt wird nach dem IMPORTIERTEN Namen, nicht nach
//     einem hingeschriebenen — ein Alias macht den Lauf nicht rot (1575c) —, mit
//     Gegenprobe, dass das Haus in KEINER der beiden Dateien auftaucht.
//  9. DIE EINE STELLE, AN DER SCHRITT D EINE ZIEL-MENGE VERSCHIEBEN KOENNTE.
//     Die Kreis-Bereiche geben der Tuer keine Mitglieder-Kennungen, sondern
//     SCHON AUFGEFAECHERTE Geraete-Kennungen; `person-devices` darueber ist nur
//     dann verhaltenserhaltend, wenn die Auffaecherung idempotent ist. Gemessen
//     statt angenommen, mit Gegenproben in beide Richtungen.
//
// WAS DIESER LAUF NICHT DECKT — benannt statt verschwiegen:
//
//  * ER SAGT NICHT, DASS ES KEINEN ZWEITEN WEG HINAUS GIBT. Die tieferliegenden
//    Sende-Funktionen sind weiter von ueberall erreichbar; das ist Schritt E.
//    Dieser Lauf misst, dass die vier Sorten durch die Tuer gehen, nicht dass
//    niemand an ihr vorbeigeht.
//  * ANRUF UND KLINGELN GEHEN NUR MIT ZWEI SPALTEN DURCH (Ziele und Weckruf).
//    Ihr Transport bleibt beim Feature, mit Grund im Kopf von
//    `delivery-pipeline.ts` — dieser Lauf misst darum ihre Ziel-Menge und ihren
//    Weck-Kanal, nicht ihre Sende-Schleife.
//  * DIE AUFRUFSTELLEN VON ANRUF UND KLINGELN SIND HIER NICHT GEFAHREN. Sie
//    liegen in `ChatScreen`, `App` und dem Anruf-Orchestrator, also auf
//    React-/Orchestrator-Ebene; dieser Lauf misst, dass die ZEILE die richtige
//    Antwort gibt, nicht dass jene drei Stellen sie auch fragen. Der Fan-out von
//    Text und Datei ist dagegen ECHT gefahren (Abschnitt 6) — das ist der
//    Unterschied, und er steht hier, damit ihn niemand ueberliest.
//  * KEIN DRAHT. Alles hier ist Speicher- und Modul-Ebene; `fetch` ist
//    abgefangen. Dass wirklich ein Telefon klingelt, ist hier nicht gefahren.
//
// WIE VERLAESSLICH — gemessen, nicht geschaetzt. Gegen `0a863546` (origin/main)
// plus diesen Umbau, und jeder Mutant mit dem HALT, an dem er stirbt (zwei
// Mutanten am selben Halt sagen nichts ueber die Halte dahinter, 1562at):
//
//   hier, Node v22.22.1:            heil 5 von 5 GRUEN
//   auf der Gate-Maschine,
//   Node v22.23.2 (einzeln,
//   nicht das ganze Gate):          heil 3 von 3 GRUEN  ·  M1 3 von 3 ROT
//   dieselbe Maschine nach C:       heil 3 von 3 GRUEN  ·  M10 3 von 3 ROT
//   dieselbe Maschine nach D:       heil 3 von 3 GRUEN  ·  M14 3 von 3 ROT
//   dieselbe Maschine nach M:       heil 3 von 3 GRUEN  ·  M19 3 von 3 ROT
//
//   — SEIT 1645a, gemessen gegen `faf777a9` plus diesem Umbau, hier auf
//     Node v22.22.1. Geaendert haben sich zwei Halte in Abschnitt 7 (die
//     Gegenprobe „bucht gar nichts" steht jetzt auf der Termin-ABSAGE, denn die
//     Einladung fuehrt seitdem eine Sende-Historie) und die Sorten-Liste in
//     Abschnitt 8 (`calendar-revoke` kam dazu). —
//
//   hier, Node v22.22.1:            heil 3 von 3 GRUEN
//   N1  `calendar` zurueck auf die alte Termin-Form
//                     -> ROT 3/3, Abschnitt 7 „Termin-Einladung: bucht schon beim Vormerken"
//   N4  Einladung und Absage tauschen ihre Haltbarkeit
//                     -> ROT 3/3, derselbe Halt — die Vertauschung traegt dieselben
//                        Werte und faellt trotzdem durch
//   N5  reine Umbenennung an der Tuer (`ackFuer`, `wartetAufQuittung`)
//                     -> GRUEN GEBLIEBEN 3/3
//
//   Und die ehrliche Grenze dazu: N2/N3 (die zwei Rueckzugs-Zeilen zurueck auf
//   die alte Form) lassen DIESEN Lauf gruen — er misst sie nicht. Rot werden sie
//   in `delivery-pipeline.smoke.mjs`; hier stuende sonst ein Gruen, das mehr
//   verspricht, als der Lauf traegt.
//
// Die zweite Zeile steht da, weil eine Zahl von HIER nichts darueber sagt, wie
// der Lauf DORT ausfaellt: das Gate laeuft auf dem Bau-Server, und die
// Nebenfassung weicht ab (Card 0.54). Gemessen ist beides, nicht nur das
// naheliegende.
//
// UND NOCH EINMAL NACH EINEM FREMDEN COMMIT. Waehrend dieser Umbau lief, kam
// `dc5baefa` (1662b) auf `main` und fasste u.a. `sync-engine.ts` an — ein
// Modul, durch das dieser Lauf geht (der Aufbau der Geraete-Listen laeuft
// darueber, sichtbar an seiner Warnung im Protokoll). Also gemessen und nicht
// geschlossen, und zwar VOR dem Nachlesen, ob es ueberhaupt greifen kann
// (1562aa): mit den Dateien von `dc5baefa` im Baum blieb heil 3 von 3 GRUEN,
// und M1 wurde 3 von 3 ROT — die andere Haelfte der Zahl, die eine fremde
// Aenderung still kippen koennte (1562v).
//
// UND JEDER MUTANT MIT DEM HALT, AN DEM ER STIRBT — zwei Mutanten am selben
// Halt sagen nichts ueber die Halte dahinter (1562at):
//
//   M1  `call` faechert nicht mehr auf (-> `anchor-only`)
//                                -> ROT 3/3, Abschnitt 1 „call: Ziel-Menge unveraendert …"
//   M2  `group-call` -> `anchor-fanout`
//                                -> GRUEN GEBLIEBEN 3/3 (s.u., das ist eine Messung)
//   M2b `group-call` -> `anchor-only` (gar kein Fan-out)
//                                -> ROT 3/3, Abschnitt 1 „group-call: Ziel-Menge unveraendert …"
//   M3  Klingeln weckt nur noch nativ (-> `call-push`)
//                                -> ROT 3/3, Abschnitt 2 „genau EINES von beiden weckt zusaetzlich …"
//   M4  Datei -> `before-send` (die Alt-Client-Spalte wieder weg)
//                                -> ROT 3/3, Abschnitt 4 „Datei an einen Alt-Client …"
//   M5  `mirrored` immer `true`
//                                -> ROT 3/3, Abschnitt 5 „ohne Spiegel-Griff … `mirrored:false`"
//   M6  Anruf-Push ohne Anruf-Art still ueberspringen statt werfen
//                                -> ROT 3/3, Abschnitt 3 „ein Anruf-Push ohne Anruf-Art wirft"
//   M7  `fanOutText` merkt nicht mehr vor (`park` weg)
//                                -> ROT 3/3, Abschnitt 6 „vor dem Senden liegt die Nachricht … in der Warteschlange"
//   M8  `fanOutText` weckt nicht mehr (`wake` weg)
//                                -> ROT 3/3, Abschnitt 6 „genau das nicht erreichte Geraet wird geweckt"
//   M9  durchgehende Umbenennung zweier Tuer-Funktionen
//                                -> GRUEN GEBLIEBEN 3/3
//   M10 Aufgabe -> `sendHistory: "on-send"`
//                                -> ROT 3/3, Abschnitt 7 „Aufgabe: „gesendet" faellt schon beim Vormerken"
//   M10b Nachricht -> `sendHistory: "upfront"`
//                                -> ROT 3/3, Abschnitt 7 „Nachricht: „gesendet" faellt NACH dem Senden"
//   M10c Termin bekommt eine Sende-Historie
//                                -> ROT 3/3, Abschnitt 7 „Gegenprobe: der Termin bucht gar nichts"
//   M11 die Vorab-Marke in `deliver` ausgebaut
//                                -> ROT 3/3, Abschnitt 7 (derselbe Halt wie M10 — darum stehen M10b und M10c daneben)
//   M12 der Hook faellt bei `task` an der Tuer vorbei
//                                -> ROT 3/3, Abschnitt 8 „Sorte 'task' wird durch die Tuer geschickt"
//   M13 die Tuer wird im Hook unter einem ALIAS importiert und durchgehend so gerufen
//                                -> GRUEN GEBLIEBEN 3/3
//   M14 Kreis-Bereich -> `anchor-only` (die Auffaecherung faellt weg)
//                                -> ROT 3/3, Abschnitt 9 „dieselbe Menge auch aus den Mitglieds-Kennungen allein"
//   M15 der Hook faellt bei `group-area` an der Tuer vorbei
//                                -> ROT 3/3, Abschnitt 8 „Sorte 'group-area' wird durch die Tuer geschickt"
//   M16 `App.tsx` faellt bei `group-message` an der Tuer vorbei
//                                -> ROT 3/3, Abschnitt 8 „Sorte 'group-message' wird durch die Tuer geschickt"
//   M17 Kreis-Nachricht -> `person-devices` (sie faechert doch auf)
//                                -> ROT 3/3, Abschnitt 9 „Gegenprobe: die Kreis-NACHRICHT bleibt bei einem Geraet je Mensch"
//   M18 der Moment weckt wie die uebrigen Bereiche (`family`)
//                                -> ROT 3/3, Abschnitt 2 „Kreis-Bereich und Moment wecken mit verschiedenen Sorten"
//   M18b der Moment verliert seinen stillen Rueckzug
//                                -> ROT 3/3, Abschnitt 2 „genau der Moment kennt einen stillen Rueckzug"
//   M19 der Hook faellt bei `task-revoke` an der Tuer vorbei
//                                -> ROT 3/3, Abschnitt 8 „Sorte 'task-revoke' wird durch die Tuer geschickt"
//   M20 der Hook faellt bei `task-list-revoke` an der Tuer vorbei
//                                -> ROT 3/3, Abschnitt 8 „Sorte 'task-list-revoke' wird durch die Tuer geschickt"
//
// M18 UND M18b SIND NACHTRAEGLICH DAZUGEKOMMEN, und der Grund gehoert dazu: der
// erste Anlauf von M18 blieb GRUEN. Der Moment hat eine eigene Zeile, WEIL er
// eine eigene Weck-Sorte und einen stillen Rueckzug hat — und genau darauf gab
// es keinen Halt. Die Aufteilung haette still zusammenfallen koennen. Beide
// Halte fragen darum nach der BEZIEHUNG zu den uebrigen sechs Bereichen, nicht
// nach einem Wert (1575f).
//
// M9 UND M13 werden gesetzt, um zu sehen, dass sie NICHT rot werden: ein Lauf,
// der bei einer harmlosen Umbenennung ausschlaegt, zeigt auf Namen statt auf
// Zusagen und wird beim naechsten fremden Umbau weggeklickt (1575c). M13 ist
// dabei der schaerfere von beiden — Abschnitt 8 ist ein QUELLTEXT-Riegel, also
// genau die Bauform, die sonst an Namen haengt; er liest den Namen der Tuer aus
// dem Import der geprueften Datei, statt ihn hier zu fuehren.
//
// KEIN LAUF BRICHT HIER AB: jeder `ok()` wird in jedem Lauf ausgefuehrt. „Der
// Halt, an dem er stirbt" ist der ERSTE rote — die uebrigen laufen trotzdem.
//
// M2 IST DER LEHRREICHE, UND ER IST KEINE LUECKE DIESES LAUFS, SONDERN EINE
// MESSUNG. `anchor-fanout` und `person-devices` liefern fuer einen GEWOEHNLICHEN
// Kontakt dieselbe Menge — beide loesen ueber die Empfaenger-Tuer auf, und der
// zweite Weg von `anchor-fanout` (die beglaubigte Kontakt-Liste, die
// server-aufgeloesten Verwalter-Geraete) traegt hier nichts bei, was der
// Personen-Index nicht ohnehin haette. Abschnitt 1 nagelt fuer das Klingeln
// darum fest, DASS aufgefaechert wird und WIE WEIT (M2b faellt), nicht ueber
// WELCHEN der beiden Wege. Wer das braucht, misst es an einer Verfassung, in der
// die beiden auseinandergehen — die gibt es (Verwalter-Verbund), und sie steht
// hier bewusst nicht, weil eine ungemessene Zeile schlimmer ist als keine
// (**A17**).
//
// Laeuft als:  npx tsx tests/delivery-pipeline-wired.smoke.mjs

// 2373c — item 8 above is no longer a source-text bolt. Each door call with a
// literal kind in the hook and in `App.tsx` is found by the parser, the
// function around it is cut out and driven (free names are recording
// stand-ins, the door is a recorder), and the handler must hand that kind to
// the door and call no `manager.send…` itself; the moment withdrawal's
// `revoke` is read from what the door was handed. Measured 2 of 2 red each:
// `for (…) void manager.sendTaskInvite(…); return;` before the `task` call
// (both checks of 'task'), `if (false)` before it, a bare `return;` before
// `task-list`, an early `return 'delivered'` before `group-message`, and
// `revoke: true` dropped. M13 (alias through the hook) stays green.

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

// Jeder Netz-Griff wird abgefangen und MITGESCHRIEBEN — Abschnitt 3 und 6 lesen
// daran ab, welcher Push wirklich gerufen wurde. Kein Nachbau des Push-Moduls:
// gemessen wird an seinem echten Ausgang.
const pushes = [];
globalThis.fetch = async (url, init) => {
  pushes.push({ url: String(url), body: init?.body ? JSON.parse(String(init.body)) : null });
  return { ok: true, status: 200, json: async () => ({ ok: true }) };
};

const { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk } =
  await import("../src/app/auth/crypto.ts");
const { ensureAccountKeyCert } = await import("../src/app/lib/account-key-cert.ts");
const { buildMyDeviceRosterMessage, handleIncomingDeviceRoster } =
  await import("../src/app/lib/device-roster-share.ts");
const { clearServerVerbuende } = await import("../src/app/lib/signal/guardian-targets.ts");
const { clearProvenKinship } = await import("../src/app/lib/group-actor-proof.ts");
const { deriveRoomId } = await import("../src/app/auth/share.ts");
// DIE ALTEN AUFLOESER — gegen sie wird die Gleichheit gemessen. Sie stehen
// unveraendert im Baum; wer sie eines Tages ausbaut, macht diesen Lauf rot, und
// das ist richtig so: dann ist die Vergleichszahl weg.
const { resolveCallTargets } = await import("../src/app/lib/call-targets.ts");
const { deliveryFanOut } = await import("../src/app/lib/delivery-targets.ts");
const tuer = await import("../src/app/lib/delivery-pipeline.ts");
const { DELIVERY_RULES, deliveryTargetsFor, deliveryWakeChannels, deliveryWakeFor, deliver } = tuer;
const { sendDeliveryWake } = await import("../src/app/lib/delivery-push.ts");
const { fanOutText } = await import("../src/app/lib/message-fanout.ts");
const { admitSendRoom } = await import("../src/app/lib/send-room.ts");
const { SEND_WAY_KINDS } = await import("../src/app/lib/p2p-manager.ts");
const { loadPendingMessages } = await import("../src/app/lib/chats.ts");
const { warnPoint } = await import("./gate-warn-point.mjs");
// 2457f: points that read source text or this machine report through warnPoint — they warn, they do not stop the gate (A28).

let failed = 0;
function ok(cond, msg) { if (!cond) { console.error("FAIL:", msg); failed++; } else console.log("ok:", msg); }

const STAMP = "2026-02-01T00:00:00.000Z";

async function newDevice() {
  const pair = await generateIdentityKeyPair();
  const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(pair);
  return { deviceId: await deriveDeviceIdFromJwk(publicKeyJwk), publicKeyJwk, privateKeyJwk };
}

/**
 * Eine ganze Person aufbauen und ihre `device_roster`-Nachricht ueber den ECHTEN
 * Sende-Weg bauen lassen — nicht ueber eine nachgebaute kanonische Form, sonst
 * pruefte der Lauf nur zwei Kopien derselben Idee gegeneinander. Uebernommen aus
 * `delivery-pipeline.smoke.mjs` (**A13**).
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
  return { devices, msg };
}

// ── Die Welt aufbauen: ich, Bea (Handy+PC), Cem (Handy+PC) ──────────────────
store.clear();
const bea = await buildPerson(2);
const [beaHandy, beaPc] = bea.devices;
store.clear();
const cem = await buildPerson(2);
const [cemHandy, cemPc] = cem.devices;

clearServerVerbuende();
clearProvenKinship();
store.clear();
const ich = await newDevice();
store.set("aregoland_identity", JSON.stringify({
  deviceId: ich.deviceId, publicKeyJwk: ich.publicKeyJwk, privateKeyJwk: ich.privateKeyJwk,
  keyType: "jwk", createdAt: "2026-01-01T00:00:00.000Z", displayName: "Ich",
}));
store.set("aregoland_contacts", JSON.stringify([
  { deviceId: beaHandy.deviceId, displayName: "Bea", addedAt: "2026-01-01T00:00:00.000Z" },
  { deviceId: cemHandy.deviceId, displayName: "Cem", addedAt: "2026-01-01T00:00:00.000Z" },
]));
ok(await handleIncomingDeviceRoster(beaHandy.deviceId, bea.msg), "Vorbedingung: Beas beglaubigte Liste kommt an");
ok(await handleIncomingDeviceRoster(cemHandy.deviceId, cem.msg), "Vorbedingung: Cems beglaubigte Liste kommt an");

// ── Abschnitt 1: die Ziel-Mengen haben sich NICHT verschoben ─────────────────
{
  // Feld fuer Feld, Reihenfolge inbegriffen. `isKnown` heisst an der Tuer
  // `isAnchor` — derselbe Begriff, und genau das wird hier mitgeprueft.
  const alt = (anchor) => resolveCallTargets(ich.deviceId, anchor)
    .map((t) => `${t.deviceId}|${t.roomId}|${t.isMain}|${t.isKnown}`);
  const neu = (kind, anchor) => deliveryTargetsFor(kind, { fromDeviceId: ich.deviceId, anchors: [anchor] })
    .map((t) => `${t.deviceId}|${t.roomId}|${t.isMain}|${t.isAnchor}`);

  const vorher = alt(beaHandy.deviceId);
  ok(vorher.length === 2, `Vorbedingung: der alte Aufloeser holt Beas Zweitgeraet dazu (${vorher.length})`);
  ok(vorher.some((z) => z.startsWith(beaPc.deviceId)), "Gegenprobe: Beas PC ist wirklich in der ALTEN Menge");

  for (const kind of ["message", "file", "call"]) {
    ok(JSON.stringify(neu(kind, beaHandy.deviceId)) === JSON.stringify(vorher),
       `${kind}: Ziel-Menge unveraendert gegenueber resolveCallTargets (${neu(kind, beaHandy.deviceId).length})`);
  }

  // Die Gegenprobe, dass dieser Vergleich UEBERHAUPT einen Unterschied sehen
  // kann: die Aufgabe loest dieselbe Person ueber `anchor-only` auf und ist
  // darum ungleich (bis 1645k stand hier der Termin). Ohne sie hiesse „gleich"
  // vielleicht nur, dass beide Seiten dasselbe Nichts liefern.
  ok(JSON.stringify(neu("task", beaHandy.deviceId)) !== JSON.stringify(vorher),
     "Gegenprobe: eine Sorte mit anderer Spalte 1 ist ungleich — der Vergleich sieht Unterschiede");

  // Das Klingeln: mehrere Menschen als Anker, gegen `deliveryFanOut` gemessen.
  const mitglieder = [beaHandy.deviceId, cemHandy.deviceId];
  const altRing = [...deliveryFanOut(mitglieder, { exclude: ich.deviceId })].sort();
  const neuRing = deliveryTargetsFor("group-call", { fromDeviceId: ich.deviceId, anchors: mitglieder })
    .map((t) => t.deviceId).sort();
  ok(altRing.length === 4, `Vorbedingung: der alte Fan-out holt beide Geraete beider Menschen (${altRing.length})`);
  ok(JSON.stringify(neuRing) === JSON.stringify(altRing),
     `group-call: Ziel-Menge unveraendert gegenueber deliveryFanOut (${neuRing.length})`);

  // Und die Beziehung, die eine reine Zaehlung nicht sieht: das Klingeln
  // erreicht MEHR Geraete als der 1:1-Anruf an einen der beiden, weil es zwei
  // Menschen adressiert — nicht, weil es weiter aufloest.
  ok(neuRing.length === neu("call", beaHandy.deviceId).length + neu("call", cemHandy.deviceId).length,
     "Klingeln = Anruf an Bea + Anruf an Cem, ohne Ueberschuss");
}

// ── Abschnitt 2: der Weck-Kanal kommt aus der Zeile ──────────────────────────
{
  const anruf = deliveryWakeChannels("call");
  const klingeln = deliveryWakeChannels("group-call");
  const nachricht = deliveryWakeChannels("message");
  const datei = deliveryWakeChannels("file");

  // BEZIEHUNG statt Vorkommen: eine Vertauschung der beiden Zeilen traegt
  // dieselben Werte und muesste hier durchfallen.
  ok(anruf.callPush && klingeln.callPush, "Anruf und Klingeln klingeln beide nativ");
  ok([anruf, klingeln].filter((x) => x.wakeup !== null).length === 1,
     "genau EINES von beiden weckt zusaetzlich gewoehnlich");
  ok(klingeln.wakeup !== null && anruf.wakeup === null,
     "und zwar das Klingeln, nicht der Anruf — nicht umgekehrt");
  ok(!nachricht.callPush && !datei.callPush, "Nachricht und Datei klingeln nie nativ");
  ok(nachricht.wakeup !== datei.wakeup,
     `Nachricht und Datei wecken mit verschiedenen Sorten (${nachricht.wakeup} / ${datei.wakeup})`);

  // Und dasselbe Paar im Kreis: die sechs Bereiche gegen den Moment. Genau
  // dieser Unterschied ist der Grund, warum der Moment eine eigene Zeile hat und
  // nicht mit den Bereichen in einer steht — ohne einen Halt darauf koennte die
  // Aufteilung still zusammenfallen.
  const bereich = deliveryWakeChannels("group-area");
  const moment = deliveryWakeChannels("group-moment");
  ok(bereich.wakeup !== moment.wakeup,
     `Kreis-Bereich und Moment wecken mit verschiedenen Sorten (${bereich.wakeup} / ${moment.wakeup})`);
  // Und die zweite Haelfte der Aufteilung: genau EINER von beiden kennt einen
  // stillen Rueckzug. Als BEZIEHUNG gefragt — eine Vertauschung traegt dieselben
  // Werte (1575f).
  const mitRueckzug = ["group-area", "group-moment"]
    .filter((k) => deliveryWakeChannels(k, { revoke: true }).wakeup !== null);
  ok(mitRueckzug.length === 1 && mitRueckzug[0] === "group-moment",
     `genau der Moment kennt einen stillen Rueckzug (${mitRueckzug.join(",") || "keiner"})`);

  // Die Kanaele sind aus der TABELLE abgeleitet und nicht daneben getippt:
  // dieselbe Zeile, dieselbe Antwort.
  for (const kind of Object.keys(DELIVERY_RULES)) {
    const k = deliveryWakeChannels(kind);
    const w = DELIVERY_RULES[kind].wake;
    const erwartetPush = w.via === "call-push" || w.via === "call-push+wakeup";
    ok(k.callPush === erwartetPush, `${kind}: Anruf-Push folgt der Zeile (${k.callPush})`);
  }
}

// 2558 — gewartet wird auf das, was kommen MUSS, dann noch die alten 50 ms
// fuer das, was NICHT kommen darf. Nur die feste Uhr reichte unter der Last des
// Riegels nicht (rot an 35eecc97, 3 von 3 gruen am selben Stand).
async function bis(bedingung, grenzeMs = 10_000) {
  const ende = Date.now() + grenzeMs;
  while (!bedingung() && Date.now() < ende) await new Promise((r) => setTimeout(r, 10));
  await new Promise((r) => setTimeout(r, 50));
}

// ── Abschnitt 3: die Anweisung wird wirklich ausgefuehrt ─────────────────────
{
  const waker = { deviceId: ich.deviceId, publicKeyJwk: ich.publicKeyJwk, signingKey: { keyType: "jwk", privateKeyJwk: ich.privateKeyJwk } };
  const ziel = (d) => ({ deviceId: d.deviceId, roomId: deriveRoomId(ich.deviceId, d.deviceId) });

  pushes.length = 0;
  sendDeliveryWake(waker, ziel(beaHandy), deliveryWakeFor("group-call"), { callType: "audio" });
  await bis(() => pushes.some((p) => p.url.endsWith("/push/call")) && pushes.some((p) => p.url.endsWith("/push/wakeup")));
  const wege = pushes.map((p) => p.url.replace(/^.*\/push\//, "push/"));
  ok(wege.includes("push/call") && wege.includes("push/wakeup"),
     `Klingeln schickt BEIDE Pushes (${wege.join(",")})`);

  // Gegenprobe: der 1:1-Anruf schickt nur den einen. Anderes Ziel, damit die
  // 20-s-Drossel des Weckrufs die Aussage nicht traegt statt der Zeile.
  pushes.length = 0;
  sendDeliveryWake(waker, ziel(cemHandy), deliveryWakeFor("call"), { callType: "video" });
  await bis(() => pushes.some((p) => p.url.endsWith("/push/call")));
  const wege2 = pushes.map((p) => p.url.replace(/^.*\/push\//, "push/"));
  ok(wege2.includes("push/call") && !wege2.includes("push/wakeup"),
     `Anruf schickt nur den Anruf-Push (${wege2.join(",")})`);
  ok(pushes.some((p) => p.body?.call_type === "video" || p.body?.callType === "video" || JSON.stringify(p.body).includes("video")),
     "die Anruf-Art reist mit");

  // Und ohne Anruf-Art wird geworfen statt still nur den halben Weckruf zu
  // schicken (**P16**).
  let geworfen = null;
  try { sendDeliveryWake(waker, ziel(beaPc), { via: "call-push" }); } catch (e) { geworfen = e; }
  ok(geworfen instanceof Error && /Anruf-Art/.test(String(geworfen.message)),
     `ein Anruf-Push ohne Anruf-Art wirft (${geworfen?.message ?? "nichts geworfen"})`);
}

/** Eine Leitung, die jeden Griff der Tuer in der Reihenfolge mitschreibt. */
function draht(sendResult, acked) {
  const spur = [];
  const w = {
    spur,
    send: async (t) => { spur.push(`send:${t.deviceId}`); return typeof sendResult === "function" ? sendResult(t) : sendResult; },
    ensure: (t) => { spur.push(`ensure:${t.deviceId}`); },
    park: (t) => { spur.push(`park:${t.deviceId}`); },
    unpark: (t) => { spur.push(`unpark:${t.deviceId}`); },
    note: (t, phase) => { spur.push(`note:${phase}:${t.deviceId}`); },
    wake: (t, how) => { spur.push(`wake:${how.via}:${how.kind ?? "-"}:${t.deviceId}`); },
  };
  if (acked !== undefined) w.acknowledges = () => acked;
  return w;
}

// ── Abschnitt 4: die Datei-Spalte, die beim Umhaengen entstanden ist ─────────
//
// `ack-if-acknowledged` (1758h): dieselbe Sorte, zwei Gegenseiten, DIESELBE
// Reihenfolge — vorgemerkt wird fuer beide vorab —, aber zwei Arten zu raeumen.
// Bis 1758h merkte die Zeile gegenueber einem Alt-Client erst nach einem
// Fehlschlag vor (`before-send-if-acked`), und ein Abbruch mitten im
// Auffaechern verlor ihn (1846d). In Schritt A stand hier `before-send` und der
// Vorbehalt als Halbsatz im Kommentar — genau die Bauform, die dieses Deckblatt
// einsammelt.
{
  const anfrage = { fromDeviceId: ich.deviceId, anchors: [beaHandy.deviceId] };

  const a = draht(true, true);
  await deliver("file", anfrage, a);
  const parkA = a.spur.findIndex((s) => s.startsWith("park:"));
  const sendA = a.spur.findIndex((s) => s.startsWith("send:"));
  ok(parkA >= 0 && parkA < sendA, `Datei an eine quittierende Gegenseite: vorgemerkt VOR dem Senden (${a.spur.join(" ")})`);
  ok(!a.spur.some((s) => s.startsWith("unpark:")),
     `…und nach gelungenem Senden NICHT ausgetragen — die Quittung raeumt (${a.spur.join(" ")})`);

  const b = draht(false, false);
  await deliver("file", anfrage, b);
  const sendB = b.spur.findIndex((s) => s.startsWith("send:"));
  const parkB = b.spur.findIndex((s) => s.startsWith("park:"));
  ok(parkB >= 0 && parkB < sendB && !b.spur.some((s) => s.startsWith("unpark:")),
     `Datei an einen Alt-Client, Leitung tot: ebenfalls VORAB vorgemerkt, und der Eintrag bleibt (${b.spur.join(" ")})`);

  const c = draht(true, false);
  await deliver("file", anfrage, c);
  const parkC = c.spur.findIndex((s) => s.startsWith("park:"));
  const sendC = c.spur.findIndex((s) => s.startsWith("send:"));
  const unparkC = c.spur.findIndex((s) => s.startsWith("unpark:"));
  ok(parkC >= 0 && parkC < sendC && sendC < unparkC,
     `Datei an einen Alt-Client, die durchgeht: vorab vorgemerkt und nach dem Senden von der Tuer ausgetragen (${c.spur.join(" ")})`);

  // Und die Beziehung zur Nachricht: dieselbe Sorte Ziel, dieselbe Weck-Politik,
  // GENAU EINE Spalte verschieden. Eine Vertauschung der beiden Zeilen traegt
  // dieselben Werte und faellt hier durch.
  const ohneProsa = (x) => {
    if (Array.isArray(x)) return x.map(ohneProsa);
    if (x && typeof x === "object") {
      const out = {};
      for (const [k, v] of Object.entries(x)) if (k !== "why") out[k] = ohneProsa(v);
      return out;
    }
    return x;
  };
  const gleich = (x, y) => JSON.stringify(ohneProsa(x)) === JSON.stringify(ohneProsa(y));
  const m = DELIVERY_RULES.message, f = DELIVERY_RULES.file;
  ok(gleich(m.targets, f.targets) && gleich(m.offline, f.offline),
     "Nachricht und Datei: dieselbe Ziel-Form, dieselbe Antwort auf Offline");
  ok(f.durability.parkAt === "before-send" && m.durability.parkAt === "before-send"
     && f.durability.clearedBy === "ack-if-acknowledged" && m.durability.clearedBy === "ack",
     "die Datei fragt je Gegenseite, was raeumt, die Nachricht nicht — nicht umgekehrt");
}

// ── Abschnitt 5: ein fehlender Spiegel sagt Nein statt zu schweigen ──────────
{
  const anfrage = { fromDeviceId: ich.deviceId, anchors: [beaHandy.deviceId] };

  const ohne = await deliver("message", anfrage, draht(true));
  ok(ohne.mirrored === false,
     "Nachricht ohne Spiegel-Griff: das Ergebnis sagt `mirrored:false`, obwohl die Zeile einen Topf deklariert");
  ok(DELIVERY_RULES.message.mirror.via === "pot",
     "Gegenprobe: die Zeile deklariert wirklich einen Topf — sonst hiesse das false gar nichts");

  const mit = draht(true);
  mit.mirror = () => { mit.spur.push("mirror"); };
  const erg = await deliver("message", anfrage, mit);
  ok(erg.mirrored === true, "mit Griff: `mirrored:true`");

  const anruf = draht(true);
  anruf.mirror = () => { anruf.spur.push("mirror"); };
  const ergAnruf = await deliver("call", anfrage, anruf);
  ok(ergAnruf.mirrored === false && !anruf.spur.includes("mirror"),
     "Anruf: kein Topf, also kein Spiegel — obwohl der Aufrufer einen anbietet");
}

// ── Abschnitt 6: der ECHTE Fan-out geht durch die Tuer ───────────────────────
//
// Nicht „die Tabelle sagt X", sondern „der Sende-Weg tut X". Die Attrappe ist
// die LEITUNG (der P2P-Manager), nicht der Fan-out: gemessen wird der echte
// `fanOutText` samt echter Warteschlange in `localStorage`.
{
  const gesehen = [];
  const manager = {
    ensureFreshConnection: (rid) => gesehen.push(`ensure:${rid}`),
    // Seit 1825p bekommt der Sende-Weg einen Ausweis, keinen String. Die
    // Attrappe fragt dasselbe Register wie der echte Manager — ein Fan-out, der
    // seinen Raum selbst herstellt, bekaeme hier `false`.
    send: async (raum) => {
      const rid = admitSendRoom(raum, "send", SEND_WAY_KINDS.send);
      if (rid === null) { gesehen.push("send:ohne-ausweis"); return false; }
      gesehen.push(`send:${rid}`);
      // Beim Senden an Beas Handy muss die Nachricht schon in der
      // Warteschlange liegen — `before-send` ist keine Behauptung, sondern hier
      // im Speicher nachgesehen.
      gesehen.push(`queue:${rid}:${loadPendingMessages(rid).length}`);
      return rid !== deriveRoomId(ich.deviceId, beaPc.deviceId);
    },
    sendFile: async () => true,
    peerSupportsDelivery: () => true,
  };
  const waker = { deviceId: ich.deviceId, publicKeyJwk: ich.publicKeyJwk, signingKey: { keyType: "jwk", privateKeyJwk: ich.privateKeyJwk } };

  pushes.length = 0;
  const erg = await fanOutText(manager, ich.deviceId, beaHandy.deviceId, "hallo", "m-1", waker);
  await bis(() => gesehen.filter((x) => x.startsWith("send:")).length >= 2);

  const raumHandy = deriveRoomId(ich.deviceId, beaHandy.deviceId);
  const raumPc = deriveRoomId(ich.deviceId, beaPc.deviceId);
  ok(gesehen.includes(`send:${raumHandy}`) && gesehen.includes(`send:${raumPc}`),
     `beide Ziel-Raeume der Zeile werden bedient (${gesehen.filter((x) => x.startsWith("send:")).length})`);
  ok(gesehen.includes(`queue:${raumHandy}:1`),
     `vor dem Senden liegt die Nachricht wirklich in der Warteschlange (${gesehen.filter((x) => x.startsWith("queue:")).join(",")})`);
  // 1818: Beas PC wird ZURUECKGEHALTEN, statt sofort bedient zu werden — er ist
  // damit weder zugestellt noch „offen". Erst wenn der Beleg des Ankers
  // ausbleibt (dieser Manager-Doppelgaenger kennt `awaitDeliverySpread` gar
  // nicht, also bleibt er aus), geht die Sendung nachtraeglich doch an ihn und
  // er wird geweckt. Gemessen wird ueber das offene Ende, nicht ueber eine
  // Wartezeit.
  ok(erg.delivered === true && erg.pendingDeviceIds.length === 0,
     `der Anker ist bedient, und nichts steht als „nicht erreicht" da (${erg.pendingDeviceIds.length})`);
  ok(erg.heldDeviceIds.length === 1 && erg.heldDeviceIds[0] === beaPc.deviceId,
     `Beas PC ist zurueckgehalten (${erg.heldDeviceIds.length})`);
  await erg.heldSettled;
  await bis(() => pushes.some((p) => /\/push\/wakeup$/.test(p.url)));

  const geweckt = pushes.filter((p) => /\/push\/wakeup$/.test(p.url));
  ok(geweckt.length === 1 && geweckt[0].body?.target_device_id === beaPc.deviceId,
     `genau das nicht erreichte Geraet wird geweckt (${geweckt.length})`);
  ok(geweckt[0]?.body?.kind === "message",
     `und mit der Weck-Sorte aus der Zeile (${geweckt[0]?.body?.kind})`);
  ok(!pushes.some((p) => /\/push\/call$/.test(p.url)),
     "Gegenprobe: eine Nachricht klingelt nicht nativ");
}

// ── Abschnitt 7: die Sende-Historie hat ZWEI Zeitpunkte ─────────────────────
//
// Beim Umhaengen von Termin und Aufgabe (Schritt C) kam die zweite Spalte
// heraus, die als Halbsatz nicht zu halten war: `sendHistory` war ein
// `boolean`, und zwei Zeilen mit demselben `true` taten Verschiedenes. Die
// Nachricht bucht „gesendet", NACHDEM der Kanal die Bytes genommen hat; Datei
// und Aufgabe buchen es schon beim VORMERKEN (dort ist es eine Resend-Drossel,
// keine Aussage ueber den Erfolg). Gemessen wird die BEZIEHUNG, nicht das
// Vorkommen — eine Vertauschung traegt dieselben Werte (1575f).
{
  const anfrage = { fromDeviceId: ich.deviceId, anchors: [beaHandy.deviceId] };

  const n = draht(true);
  await deliver("message", anfrage, n);
  const nSend = n.spur.findIndex((x) => x.startsWith("send:"));
  const nSent = n.spur.findIndex((x) => x.startsWith("note:sent:"));
  ok(nSend >= 0 && nSent >= 0 && nSend < nSent,
     `Nachricht: „gesendet" faellt NACH dem Senden (${n.spur.join(" ")})`);

  const t = draht(false);
  await deliver("task", anfrage, t);
  const tSend = t.spur.findIndex((x) => x.startsWith("send:"));
  const tSent = t.spur.findIndex((x) => x.startsWith("note:sent:"));
  ok(tSend >= 0 && tSent >= 0 && tSent < tSend,
     `Aufgabe: „gesendet" faellt schon beim Vormerken (${t.spur.join(" ")})`);

  // Die Beziehung: beide FUEHREN eine Sende-Historie, und genau EINE von beiden
  // bucht die zweite Marke vor dem Senden.
  ok(!!DELIVERY_RULES.message.durability.sendHistory && !!DELIVERY_RULES.task.durability.sendHistory,
     "beide fuehren ueberhaupt eine Sende-Historie");
  ok(DELIVERY_RULES.message.durability.sendHistory !== DELIVERY_RULES.task.durability.sendHistory,
     `und sie tun es zu verschiedenen Zeitpunkten (${DELIVERY_RULES.message.durability.sendHistory} / ${DELIVERY_RULES.task.durability.sendHistory})`);
  ok(DELIVERY_RULES.task.durability.sendHistory === "upfront" && DELIVERY_RULES.message.durability.sendHistory === "on-send",
     "und zwar die Aufgabe vorab, die Nachricht danach — nicht umgekehrt");

  // Gegenprobe, dass diese Halte ueberhaupt etwas sehen koennen: eine Sorte
  // OHNE Sende-Historie bucht auch keine Marke. Bis 1645a war das der Termin;
  // seitdem fuehrt er eine (dieselbe wie die Aufgabe), und die Gegenprobe steht
  // auf der Termin-ABSAGE — die kann keine fuehren, weil sie keinen
  // Delta-Nachlieferer hat, dem eine Vorab-Marke etwas ersparen wuerde.
  const k = draht(false);
  await deliver("calendar-revoke", anfrage, k);
  ok(!k.spur.some((x) => x.startsWith("note:")),
     `Gegenprobe: die Termin-Absage bucht gar nichts (${k.spur.join(" ")})`);
  // Und die Richtung dazu, damit die Null oben nicht bloss heisst, dass `draht`
  // keine Marke schreiben kann: die Einladung derselben Sorte bucht sehr wohl,
  // und zwar VOR dem Senden (`upfront`).
  const kEin = draht(false);
  await deliver("calendar", anfrage, kEin);
  const kQueued = kEin.spur.findIndex((x) => x.startsWith("note:queued:"));
  const kSend = kEin.spur.findIndex((x) => x.startsWith("send:"));
  ok(kQueued >= 0 && kSend >= 0 && kQueued < kSend,
     `Termin-Einladung: bucht schon beim Vormerken (${kEin.spur.join(" ")})`);
}

// ── Abschnitt 8: Termin, Aufgabe und Liste rufen die Tuer wirklich ──────────
//
// The send sites sit in a React hook and in `App.tsx` and cannot be imported.
// Until 2373c this section was a source-text regex: it found `deliver("task"`
// in the raw file and was satisfied. A handler that sent past the door and
// returned before it (`for (…) void manager.sendTaskInvite(…); return;` in
// front of `await deliver("task", …)`) kept that wording and stayed green
// (measured 1352h).
//
// Now every door call with a literal kind is located through the TypeScript
// parser, the function it stands in is CUT out of its file and DRIVEN: every
// free name it reads is a permissive stand-in (`anything`, local to this test:
// truthy, one element when iterated, every property and call another
// stand-in, each call recorded), and the door itself is a recorder. What
// counts is what the handler really did: it must hand THIS kind to the door,
// and it must not reach `manager.send…` on its own (the door's callbacks are
// never run by the recorder, so any such call is a way past the door).
//
// THE NAME OF THE DOOR IS READ FROM THE FILE'S OWN IMPORT, NOT WRITTEN HERE
// (1575c): an alias or a rename through both files does not turn this red.
{
  const { ts, parse, findAll, calleeName, drive, lineOf, settle } = await import("./harness/source-reader.mjs");

  /** The local names under which THIS file takes values from the door module. */
  const tuerNamenIn = (sf) => sf.statements
    .filter((s) => ts.isImportDeclaration(s) && /(^|\/)delivery-pipeline$/.test(s.moduleSpecifier.text)
      && s.importClause && !s.importClause.isTypeOnly && s.importClause.namedBindings && ts.isNamedImports(s.importClause.namedBindings))
    .flatMap((s) => s.importClause.namedBindings.elements.filter((e) => !e.isTypeOnly).map((e) => e.name.text));

  /**
   * A stand-in for any value; its calls land in `log` as `{ name, args }`.
   * It also passes `Array.isArray` inside a drive (the scope hands in an
   * `Array` that knows the stand-ins), so a list guard lets the handler run on.
   */
  const standIns = new WeakSet();
  const anything = (label, log) => { const p = new Proxy(function () {}, {
    get(_t, k) {
      if (k === "then") return undefined;
      if (k === Symbol.iterator) return function* () { yield anything(`${label}[0]`, log); };
      if (k === Symbol.asyncIterator) return async function* () { yield anything(`${label}[0]`, log); };
      if (k === Symbol.toPrimitive) return () => 1;
      if (typeof k === "symbol") return undefined;
      if (k === "length" || k === "size") return 1;
      return anything(`${label}.${k}`, log);
    },
    apply(_t, _this, args) { log.push({ name: label, args }); return anything(`${label}()`, log); },
    construct() { return anything(`new ${label}`, log); },
  }); standIns.add(p); return p; };
  const ArrayInDrive = new Proxy(Array, { get: (t, k) => (k === "isArray" ? (v) => standIns.has(v) || Array.isArray(v) : t[k]) });

  /**
   * Drive the function `fn` (cut from `pfad`) once. Every free name that is not
   * a global is an `anything`; the door names are recorders.
   */
  const fahre = async (pfad, fn, namen, vorbedingungen = {}) => {
    const log = [];
    const tuer = [];
    const eigene = Object.fromEntries(namen.map((n) => [n, (kind, anfrage) => {
      tuer.push({ kind, anfrage });
      return anything("tuerErgebnis", log);
    }]));
    Object.assign(eigene, vorbedingungen);
    eigene.Array = ArrayInDrive;
    const scope = new Proxy(eigene, {
      has: (t, k) => typeof k === "string" && (k in t || !(k in globalThis)),
      get: (t, k) => (k in t ? t[k] : anything(String(k), log)),
    });
    const params = fn.parameters.map((_p, i) => anything(`arg${i}`, log));
    try {
      await drive(fn.getText(), scope, { name: pfad }).value(...params);
    } catch (err) {
      log.push({ name: "THROW", args: [String(err?.message ?? err)] });
    }
    await settle();
    return { tuer, vorbei: log.filter((e) => /^manager\.send/.test(e.name)).map((e) => e.name), log };
  };

  const STELLEN = [
    // 1661m: die zwei Rueckzuege stehen hier als EIGENE Sorten und nicht als
    // `revoke: true` an ihrer Einladung — sie weichen in der Haltbarkeit ab
    // (Beziehung gemessen in `delivery-pipeline.smoke.mjs`, Abschnitt 7).
    { pfad: "src/app/hooks/use-calendar-sync-outbox.ts", sorten: ["calendar", "calendar-revoke", "task", "task-list", "task-revoke", "task-list-revoke", "group-area", "group-moment"] },
    // 2816: a stand-in is truthy, so a guard that STOPS on true stops every
    // drive. `groupMembershipEnded` (2786e) is such a guard in front of the
    // circle text and file — the drive states the ordinary case (still in the
    // circle), and the counter-probe below measures that the guard is real.
    { pfad: "src/app/App.tsx", sorten: ["group-message", "group-file", "group-timeline"],
      vorbedingungen: { groupMembershipEnded: () => false } },
  ];

  const revokeGefahren = [];
  for (const stelle of STELLEN) {
    const sf = parse(stelle.pfad);
    const namen = tuerNamenIn(sf);
    ok(namen.length > 0, `Vorbedingung: ${stelle.pfad} holt Namen aus der Tuer (${namen.join(", ")})`);
    const tuerAufrufe = findAll(sf, (n) => ts.isCallExpression(n) && namen.includes(calleeName(n) ?? "")
      && n.arguments[0] && ts.isStringLiteralLike(n.arguments[0]));
    for (const kind of stelle.sorten) {
      const aufrufe = tuerAufrufe.filter((c) => c.arguments[0].text === kind);
      const gefahren = [];
      for (const c of aufrufe) {
        let fn = c.parent;
        while (fn && !(ts.isArrowFunction(fn) || ts.isFunctionExpression(fn) || ts.isFunctionDeclaration(fn))) fn = fn.parent;
        if (!fn) continue;
        const lauf = await fahre(stelle.pfad, fn, namen, stelle.vorbedingungen);
        gefahren.push({ zeile: lineOf(c), ...lauf });
        // Counter-probe for a precondition: turned around, the handler must
        // NOT reach the door — otherwise the precondition would say nothing.
        if (stelle.vorbedingungen?.groupMembershipEnded && /groupMembershipEnded\(/.test(fn.getText())) {
          const aus = await fahre(stelle.pfad, fn, namen, { ...stelle.vorbedingungen, groupMembershipEnded: () => true });
          ok(!aus.tuer.some((x) => x.kind === kind) && aus.vorbei.length === 0,
             `${stelle.pfad}: Gegenprobe — aus dem Kreis genommen geht '${kind}' nicht hinaus (line ${lineOf(c)})`);
        }
        if (kind === "group-moment") revokeGefahren.push(...lauf.tuer.filter((x) => x.kind === kind));
      }
      const nicht = gefahren.filter((g) => !g.tuer.some((x) => x.kind === kind));
      const wuerfe = nicht.flatMap((g) => g.log.filter((e) => e.name === "THROW").map((e) => e.args[0]));
      ok(aufrufe.length > 0 && gefahren.length === aufrufe.length && nicht.length === 0,
         `${stelle.pfad}: Sorte '${kind}' wird durch die Tuer geschickt (driven: ${gefahren.length} of ${aufrufe.length} site(s)`
         + `${nicht.length ? `; the handler around line ${nicht.map((g) => g.zeile).join(", ")} ran and never handed '${kind}' to the door` : ""}`
         + `${wuerfe.length ? ` — it threw: ${wuerfe.join(" | ")}` : ""})`);
      const vorbei = gefahren.filter((g) => g.vorbei.length > 0);
      ok(vorbei.length === 0,
         `${stelle.pfad}: '${kind}' sends nothing past the door`
         + `${vorbei.length ? ` — line ${vorbei.map((g) => `${g.zeile}: ${[...new Set(g.vorbei)].join(", ")}`).join("; ")}` : ""}`);
    }
    // Counter-probe for the check above: a handler of the same file that sends
    // WITHOUT the door (there are such, outside the door's rows) is driven the
    // same way, and its `manager.send…` must be seen — otherwise „nothing past
    // the door" would only say that the recorder sees nothing.
    const ohneTuer = findAll(sf, (n) => (ts.isArrowFunction(n) || ts.isFunctionExpression(n))
      && findAll(n, (c) => ts.isCallExpression(c) && /^manager\.send/.test(c.expression.getText())).length > 0
      && !findAll(n, (c) => ts.isCallExpression(c) && namen.includes(calleeName(c) ?? "")).length);
    let gesehen = null;
    for (const kandidat of ohneTuer) {
      const lauf = await fahre(stelle.pfad, kandidat, namen, stelle.vorbedingungen);
      if (lauf.vorbei.length) { gesehen = `line ${lineOf(kandidat)}: ${[...new Set(lauf.vorbei)].join(", ")}`; break; }
    }
    ok(!!gesehen, `${stelle.pfad}: counter-probe: a direct send is seen by the drive (${gesehen ?? `none of ${ohneTuer.length} door-less senders`})`);
    // Und die Gegenprobe, dass die Suche nicht auf ALLES passt: das Haus geht
    // ausdruecklich NICHT durch diese Tuer (1646) und darf hier nirgends
    // auftauchen — sonst hiesse das Gruen oben nur, dass die Suche immer etwas
    // findet.
    warnPoint(!tuerAufrufe.some((c) => c.arguments[0].text === "space"), `${stelle.pfad}: Gegenprobe — das Haus geht NICHT durch die Tuer`);
  }

  // A withdrawal that SHARES its invitation's row goes through it with
  // `revoke` — the SILENT wake kind hangs on that. Measured on what the driven
  // handlers really handed to the door, not on the wording `revoke: true`.
  // The example since 1645a is the moment withdrawal alone.
  ok(revokeGefahren.some((x) => x.anfrage?.revoke === true) && revokeGefahren.some((x) => !x.anfrage?.revoke),
     `die Momente-Ruecknahme geht als Rueckzug durch die Zeile ihrer Einladung (driven: ${revokeGefahren.filter((x) => x.anfrage?.revoke === true).length} withdrawal(s), ${revokeGefahren.filter((x) => !x.anfrage?.revoke).length} plain)`);
}

// ── Abschnitt 9: `person-devices` ueber schon aufgefaecherte Kennungen ───────
//
// DAS IST DIE EINE STELLE, AN DER SCHRITT D EINE ZIEL-MENGE VERSCHIEBEN
// KOENNTE. Die Kreis-Bereiche geben der Tuer keine Mitglieder-Kennungen,
// sondern SCHON AUFGEFAECHERTE Geraete-Kennungen (`recipientDevicesOf` hat je
// Mitglied bereits ueber die Empfaenger-Tuer aufgeloest). Die Zeile
// `group-area` faechert darueber noch einmal auf — das ist nur dann
// verhaltenserhaltend, wenn die Auffaecherung IDEMPOTENT ist: die Geschwister
// eines Geschwister-Geraets muessen dieselbe Person ergeben. Gemessen statt
// angenommen.
{
  const { buildDeliveryIndex } = await import("../src/app/lib/delivery-targets.ts");
  const index = buildDeliveryIndex();

  // So bauen die Kreis-Bereiche ihre Liste: je Mitglied einmal auffaechern.
  const wieDerKreis = [...new Set([beaHandy.deviceId, cemHandy.deviceId].flatMap((id) => index.devicesOf(id)))];
  ok(wieDerKreis.length === 4,
     `Vorbedingung: die Kreis-Liste traegt schon beide Geraete beider Menschen (${wieDerKreis.length})`);
  ok(wieDerKreis.includes(beaPc.deviceId) && wieDerKreis.includes(cemPc.deviceId),
     "Gegenprobe: die Zweitgeraete sind wirklich drin — sonst hiesse die Gleichheit unten nichts");

  // Und was die Tuer daraus macht: dieselbe Menge, ohne mein eigenes Geraet.
  const durchDieTuer = deliveryTargetsFor("group-area", { fromDeviceId: ich.deviceId, anchors: wieDerKreis })
    .map((t) => t.deviceId).sort();
  ok(JSON.stringify(durchDieTuer) === JSON.stringify([...wieDerKreis].sort()),
     `group-area: die Auffaecherung ueber schon aufgefaecherte Kennungen aendert nichts (${durchDieTuer.length})`);

  // Die Gegenprobe in die andere Richtung: aus den MITGLIEDS-Kennungen allein
  // waere es dieselbe Menge — daran haengt, dass der Kreis nichts verliert,
  // wenn er der Tuer nur die Mitglieder gaebe. Und aus einer `anchor-only`-Zeile
  // waeren es weniger; ohne diesen Halt hiesse „gleich" nur, dass der Vergleich
  // nichts sieht.
  const nurMitglieder = deliveryTargetsFor("group-area", { fromDeviceId: ich.deviceId, anchors: [beaHandy.deviceId, cemHandy.deviceId] })
    .map((t) => t.deviceId).sort();
  ok(JSON.stringify(nurMitglieder) === JSON.stringify(durchDieTuer),
     `dieselbe Menge auch aus den Mitglieds-Kennungen allein (${nurMitglieder.length})`);
  const eng = deliveryTargetsFor("group-message", { fromDeviceId: ich.deviceId, anchors: [beaHandy.deviceId, cemHandy.deviceId] })
    .map((t) => t.deviceId);
  ok(eng.length === 2 && eng.length < durchDieTuer.length,
     `Gegenprobe: die Kreis-NACHRICHT bleibt bei einem Geraet je Mensch (${eng.length} gegen ${durchDieTuer.length})`);
}

// ── Abschnitt 10: die zwei Ersetzungen, auf denen Schritt E steht ────────────
//
// Das Klingeln liess sich nur deshalb an die Sende-Marke haengen, weil es seine
// Paar-Raeume nicht mehr selbst ableitet. Zwei Griffe sind dabei WEGGEFALLEN,
// und beide waren eine Behauptung ueber die Tuer:
//
//   1. `new Set(ziele.map(t => t.deviceId))` — das Klingeln entdoppelte selbst.
//      Faellt nur weg, wenn die Tuer jede Geraete-Kennung ohnehin nur einmal
//      herausgibt.
//   2. `deriveRoomId(ich, zielKennung)` je Ziel — von Hand abgeleitet. Faellt
//      nur weg, wenn der Raum der Tuer DERSELBE ist.
//
// Waere eine der beiden falsch, haette Schritt E das Verhalten geaendert statt
// es umzuhaengen — und Schritt F wuerde es als verschobene Ziel-Menge finden,
// aber erst nach dem Veroeffentlichen. Darum hier, als Beziehung.
{
  const doppelt = [beaHandy.deviceId, beaHandy.deviceId, cemHandy.deviceId];
  const ziele = deliveryTargetsFor("group-call", { fromDeviceId: ich.deviceId, anchors: doppelt });
  ok(ziele.length > 0, `Vorbedingung: die Tuer antwortet auf den doppelten Anker ueberhaupt (${ziele.length})`);

  // (1) Entdopplung: so viele Eintraege wie verschiedene Kennungen.
  const verschieden = new Set(ziele.map((t) => t.deviceId));
  ok(verschieden.size === ziele.length,
     `die Tuer gibt jede Geraete-Kennung nur EINMAL heraus — das eigene \`Set\` war ueberfluessig (${ziele.length})`);
  // Gegenprobe, dass diese Zeile ueberhaupt etwas sehen kann: die rohe
  // Anker-Liste ist wirklich doppelt. Ohne sie hiesse „eindeutig" auch dann
  // alles gut, wenn nie ein Doppel drin war.
  ok(new Set(doppelt).size < doppelt.length,
     "Gegenprobe: die Anker-Liste ist wirklich doppelt (sonst misst (1) nichts)");

  // (2) Derselbe Raum: Feld gegen Feld, nicht Vorkommen.
  const abweichend = ziele.filter((t) => t.roomId !== deriveRoomId(ich.deviceId, t.deviceId));
  ok(abweichend.length === 0,
     `der Raum der Tuer IST der von Hand abgeleitete${abweichend.length ? " — NEU: " + abweichend.map((t) => t.deviceId).join(", ") : ""}`);
  // Und die Gegenprobe dazu: mit der FALSCHEN Kennung kommt ein anderer Raum
  // heraus. Sonst hiesse die Gleichheit oben vielleicht nur, dass `deriveRoomId`
  // seine Eingabe gar nicht liest.
  ok(ziele.every((t) => t.roomId !== deriveRoomId(ich.deviceId, t.deviceId + "x")),
     "Gegenprobe: eine andere Ziel-Kennung ergibt einen anderen Raum");
}

console.log(failed ? `\n${failed} Fehler` : "\nAlle Pruefungen gruen");
process.exit(failed ? 1 : 0);
