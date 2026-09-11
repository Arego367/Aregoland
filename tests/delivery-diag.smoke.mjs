// Die Sonde an der Zustell-Tuer (Deckblatt 1825, Card 0.68).
//
// WAS SIE IST. Jede Sendung an einen anderen Menschen geht durch `deliver()`.
// Die Sonde `delivery` schreibt dort mit, was eine Zustellung wirklich getan
// hat — freiwillig (Standard aus) und nur auf dem Geraet: je Ziel angenommen
// oder nicht, vorgemerkt, Quittung erwartet, der WEG (direkt oder Notweg), je
// Weckruf die Antwort des Servers, am Ende Zahl der Ziele und Netzart, und je
// Quittung die Zeit bis dahin.
//
// WAS DIESER LAUF ZUSICHERT, in zehn Abschnitten:
//
//   1  aus heisst aus: keine Zeile, keine Leitung gefragt — mit Gegenprobe,
//      dass dieselbe Zustellung mit Sonde schreibt und fragt.
//   2  jede Sorte der Tuer meldet dieselben Felder (**P5**). Die Sorten kommen
//      aus `DELIVERY_RULES`, eine neue ist also von selbst dabei; die
//      Quittungs-Erwartung und wer geweckt wird, folgen der ZEILE.
//   3  „Notweg: JA" NUR aus dem GEWAEHLTEN Kandidatenpaar (Bedingung 1 des
//      Deckblatts, **P16**). In jeder Stats-Liste steht ein gesammelter,
//      nominierter, erfolgreicher Relay-Kandidat — gezaehlt wird er nur, wenn
//      der transport (bzw. Firefox' `selected`) auf ihn zeigt. Kein Paar ->
//      „unbekannt". Und: keine Adresse, kein Port, kein Relay-Server im Text.
//   4  die Antwort auf einen Weckruf steht bei dem Ziel, dem er galt; ein
//      liegengebliebenes Ergebnis (Weckruf ohne Tuer) wird niemandem zugeordnet.
//   5  die Quittung zaehlt an der Kennung, auf die die Gegenseite wirklich
//      quittiert (Text: msgId, sonst die der Tuer), im richtigen Raum, einmal.
//   6  „Quittung fehlt" nur fuer live Angenommenes; eine spaete steht als spaet.
//   7  die Netzart sagt „unbekannt", wenn das Geraet es nicht verraet.
//   8  der Support-Ausgang traegt weder Geraete- noch Raum-Kennung (Bedingung 2).
//   9  die Tuer tut mit Sonde dieselben Griffe in derselben Reihenfolge und
//      liefert dasselbe Ergebnis.
//  10  sie wartet auf nichts von der Sonde (Weg und Weckruf haengen -> fertig).
//
// GEFRAGT WIRD NACH DEN WENDUNGEN, NICHT NACH EINEM WORTLAUT (1575c, 1789k).
// Die festen Wendungen stehen in `PROBE_TEXT` (delivery-diag.ts), und dieser
// Lauf holt sie von dort. Wer eine umformuliert, macht nichts rot — solange
// sie verschieden bleiben; das pruefen die Vorbedingungen in 3 und 7.
// WOERTLICH steht nur, was ein Vertrag ist: `device=` (daran haengt die
// Redigierung), HTTP-Codes und ICE-Rohzustaende (Werte, keine Prosa).
//
// WAS ER NICHT DECKT — benannt: keinen echten Relay. Die Stats-Listen sind
// nachgebaut, und zwar nach der Form, die echtes Chromium liefert (gegen eine
// echte datachannel-Verbindung gelesen: `transport.selectedCandidatePairId`,
// `networkType: "unknown"`). Die Relay-Richtung an echten Geraeten misst der
// Pruefer (1825b). Auch nicht: das Nachsenden aus der Warteschlange — es geht
// nicht durch die Tuer, die Sonde sieht es nicht (Card 0.68).
//
// WIE VERLAESSLICH — gemessen gegen `0ffb62b2` (origin/main) plus diesen Umbau:
//
//   hier, Node v22.22.1:                  heil 3 von 3 GRUEN (165 Pruefungen)
//   Gate-Maschine, Node v22.23.2
//   (einzeln, eigene Buehne):             heil 3 von 3 GRUEN (165)  ·  M2a 3 von 3 ROT
//
// JEDER MUTANT MIT DEM HALT, AN DEM ER STIRBT (je 3 Laeufe, jeder vorher im
// Baum nachgewiesen — der Harness bricht ab, wenn sein Muster nicht greift):
//
//   M1   Schalter ignoriert (Sonde oeffnet immer)   3/3 rot  „Sonde aus: keine Leitung wird gefragt"
//   M22  logDiag ohne eigenen Schalter              0/3 rot  — s.u.
//   M22+M1 beide Schalter weg                       3/3 rot  „Sonde aus: kein einziger Eintrag"
//   M24  „Versuch" fehlt in der Ziel-Zeile          3/3 rot  „message: Ziel A — angenommen, Versuch, Geraet, Weg"
//   M25  keine Leitung als direkt gemeldet          3/3 rot  „message: A hat eine direkte Leitung, B gar keine"
//   M18  Quittung immer erwartet                    3/3 rot  „call: Quittung — diese Sorte quittiert nicht"
//   M20  Schluss zaehlt falsch                      3/3 rot  „message: Schluss-Zeile mit Zielen, Weckruf und Netzart"
//   M26  Weckruf-Zeile am falschen Ziel             3/3 rot  „message: Ziel B (nicht erreicht) hat eine Weckruf-Zeile"
//   M27  Tuer weckt alle                            3/3 rot  „message: Ziel A wird nicht geweckt"
//   M6   Abholen VOR dem Weck-Aufruf                3/3 rot  „message: die 403 steht bei B"
//   M21  delivery-push bietet kein Ergebnis an      3/3 rot  „message: die 403 steht bei B"
//   M23  Anruf-Push daneben nicht benannt           3/3 rot  „group-call: der Anruf-Push daneben ist als ungemessen benannt"
//   M28  2xx ohne Code                              3/3 rot  „group-call: die 200 steht bei A"
//   M2a  erstes nominiertes Paar statt transport    3/3 rot  „gewaehlt ist das Relay-Paar -> Notweg JA"
//   M2b  ohne Wahl: letztes erfolgreiches Paar      3/3 rot  „kein gewaehltes Paar gemeldet -> unbekannt …"
//   M3   Firefox-`selected` weg                     3/3 rot  „Firefox-Form (`selected`) in beide Richtungen"
//   M29  Netz der Leitung weg                       3/3 rot  „die Netzart der Leitung steht dabei …"
//   M30  `unknown` nicht gefiltert                  3/3 rot  „`networkType: unknown` wird nicht als Netz ausgegeben"
//   M31  ICE ohne Rohzustand                        3/3 rot  „durch die Tuer: kein gewaehltes Paar -> unbekannt, mit ICE-Zustand"
//   M4   Adresse im Protokoll-Feld                  3/3 rot  „keine Adresse, kein Port, kein Relay-Server im Mitschnitt"
//   M5   Zaehlmarke weg                             3/3 rot  „ein Weckruf ohne Ergebnis sagt das — statt eines fremden"
//   M15  Quittung ohne Raum                         3/3 rot  „Gegenprobe: fremde Kennung und fremder Raum ergeben keine Quittung"
//   M7   `receiptId` ignoriert                      3/3 rot  „Text: Quittung von A mit Zeit"
//   M8   live-Merker bleibt                         3/3 rot  „B war nicht erreicht: seine Quittung kann nur nachgeliefert sein"
//   M16  Quittung nicht verbraucht                  3/3 rot  „eine Quittung wird einmal gezaehlt"
//   M17  Tuer-Kennung nicht erwartet               3/3 rot  „Termin: Quittung auf die Kennung der Tuer"
//   M19  ohne Gegenseiten-Nein                      3/3 rot  „Datei an eine aeltere Fassung: das steht so da"
//   M10  „fehlt"-Uhr nie gestellt                   3/3 rot  „A hat angenommen und nicht quittiert -> Quittung fehlt"
//   M9   Uhr auch fuer nicht Erreichte              3/3 rot  „B war nicht erreicht -> keine fehlt-Zeile"
//   M33  „spaet" nicht gemerkt                      3/3 rot  „kommt sie danach doch, steht sie da — als spaet"
//   M34  Netzart immer unbekannt                    3/3 rot  „Mobilfunk wird als Mobilfunk gemeldet"
//   M11  ohne Angabe -> WLAN                        3/3 rot  „ohne Angabe: unbekannt …"
//   M35  ohne Schnittstelle -> WLAN                 3/3 rot  „ohne Netz-Schnittstelle: unbekannt"
//   M12  zweites Kennungs-Feld (`ziel=`)            3/3 rot  „der Support-Block traegt keine Geraete-Kennung"
//   M12b Redigierung ohne `device`                  3/3 rot  „der Support-Block traegt keine Geraete-Kennung"
//   M36  Raum im Text (`raum=`)                     3/3 rot  „und keinen Raum"
//   M13  Tuer greift mit Sonde zusaetzlich          3/3 rot  „mit Sonde: dieselben Griffe in derselben Reihenfolge"
//   M37  Sonde veraendert das Ergebnis              3/3 rot  „mit Sonde: dasselbe Ergebnis"
//   M14  Tuer wartet 1,5 s auf die Sonde            3/3 rot  „die Zustellung ist fertig, obwohl Weg und Weckruf haengen"
//   G1   alle Wendungen in PROBE_TEXT und die drei
//        Netz-Woerter umformuliert                  0/3 rot  GRUEN GEBLIEBEN, wie es sein muss
//   G2   sieben innere Namen durchgaengig umbenannt 0/3 rot  GRUEN GEBLIEBEN
//
// M13, M14 und M37 sind kuenstlich — keine Zeile der Sonde fasst den Draht an.
// Sie stehen da, weil die Halte 9 und 10 sonst nie rot gesehen worden waeren.
//
// M22 BLEIBT GRUEN, UND DAS IST KEIN LOCH: „kein einziger Eintrag" haengt an
// ZWEI Schaltern — die Sonde oeffnet sich gar nicht erst (`openDeliveryProbe`),
// und `logDiag` schreibt ohnehin nichts, solange die Sonde aus ist. Faellt
// einer, haelt der andere; darum stirbt nur der Doppel-Mutant dort. Das ist
// eine UND-Bedingung, kein Mutant, der zwei Zusicherungen zugleich verletzt.
//
// M14 STARB IM ERSTEN ANLAUF AM FALSCHEN HALT — an „Text: Quittung von A mit
// Zeit", weil die Zeit dort als `\d+ ms` festgenagelt war und die 1,5 s
// Verzoegerung „3,4 s" daraus machten. Das war ein Befund am LAUF, nicht am
// Mutanten: auf einer belasteten Maschine haette derselbe Halt ohne jede
// Aenderung „1,2 s" gesehen und waere falsch rot geworden. Seitdem wird nur
// gefragt, DASS eine Zeit dasteht; M14 stirbt jetzt an Abschnitt 10.
//
// Laeuft als:  npx tsx tests/delivery-diag.smoke.mjs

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
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
// Die Netzart liest `navigator.connection` — in Node nur per defineProperty setzbar.
const netz = { connection: undefined };
Object.defineProperty(globalThis, "navigator", {
  value: { userAgent: "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36", onLine: true, get connection() { return netz.connection; } },
  configurable: true,
});

// Weckrufe gehen ueber den ECHTEN Weg (`sendDeliveryWake` -> `sendWakeup` ->
// fetch). Nur die Leitung zum Server ist ersetzt: sie antwortet je Ziel mit dem
// Status aus dieser Tabelle, damit sich pruefen laesst, dass die Antwort beim
// richtigen Ziel landet.
const serverAntwort = new Map(); // Ziel-Geraet -> HTTP-Status
let fetchAufrufe = 0;
globalThis.fetch = async (url, init) => {
  fetchAufrufe++;
  let ziel = "";
  try { ziel = JSON.parse(init?.body ?? "{}").target_device_id ?? ""; } catch { /* egal */ }
  const status = serverAntwort.get(ziel) ?? 200;
  return { ok: status >= 200 && status < 300, status, json: async () => ({}) , url: String(url) };
};

const { generateIdentityKeyPair, exportKeyPairAsJWK } = await import("../src/app/auth/crypto.ts");
const tuer = await import("../src/app/lib/delivery-pipeline.ts");
const { DELIVERY_RULES, deliveryTargetsFor, deliver } = tuer;
const { sendDeliveryWake } = await import("../src/app/lib/delivery-push.ts");
const sonde = await import("../src/app/lib/delivery-diag.ts");
const { registerDeliveryLineLookup, noteDeliveryReceipts, offerWakeResult, selectedPairFromStats, routeText, PROBE_TEXT: T } = sonde;
const { NETWORK_UNKNOWN, connectionTypeLabel } = await import("../src/app/lib/network-type.ts");
const diag = await import("../src/app/lib/diagnostics.ts");
const { setProbeEnabled, clearProbe, buildSupportDiagnostics, shortId } = diag;

let failed = 0;
function ok(cond, msg) { if (!cond) { console.error("FAIL:", msg); failed++; } else console.log("ok:", msg); }

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ICH = "ich-geraet-0000000000000000";

const kp = await exportKeyPairAsJWK(await generateIdentityKeyPair());
const waker = { deviceId: ICH, publicKeyJwk: kp.publicKeyJwk, signingKey: { keyType: "jwk", privateKeyJwk: kp.privateKeyJwk } };

/** Die Eintraege der Sonde, so wie sie im Speicher des Geraets liegen. */
async function eintraege() {
  await sleep(320); // der Mitschnitt schreibt gebuendelt (250 ms)
  const raw = localStorage.getItem("aregoland_diag_delivery");
  return raw ? JSON.parse(raw) : [];
}
const zeile = (e) => `${e.ev}  ${e.d ?? ""}`;
/**
 * Welche Art Zeile — am Ereignis-Namen abgelesen, nicht an einem Wortlaut im
 * Detail: das Ereignis endet mit dem Ziel (`→ 1/2`), mit `fertig`, mit dem
 * Weck-Kanal oder mit `Quittung`/`Quittung fehlt`.
 */
function art(e) {
  if (/→ \d+\/\d+$/.test(e.ev)) return "ziel";
  if (/ fertig$/.test(e.ev)) return "schluss";
  if (/ (Weckruf|Anruf-Push)$/.test(e.ev)) return "weck";
  if (/ Quittung fehlt$/.test(e.ev)) return "fehlt";
  if (/ Quittung$/.test(e.ev)) return "quittung";
  return "?";
}
/** Die Zeile einer Art fuer Ziel `i` von `n` (bzw. die Schluss-Zeile). */
const finde = (liste, a, i, n) =>
  liste.find((e) => art(e) === a && (i === undefined || e.ev.includes(`→ ${i}/${n}`)));
const text = (e) => (e ? zeile(e) : "");

// ── Leitungen: je Paar-Raum eine nachgebaute Peer-Verbindung ────────────────
//
// Die Sonde fragt `getStats()`. Die Stats-Liste hier ist so aufgebaut wie die
// von Chrome: ein `transport`, der auf das GEWAEHLTE Paar zeigt, daneben
// weitere Paare und Kandidaten — darunter immer auch ein Relay-Kandidat, der
// NICHT benutzt wird. Genau der ist die Falle aus Bedingung 1: gesammelt heisst
// nicht benutzt.
const leitungen = new Map(); // roomId -> Fake-Peer-Verbindung
let lookupAufrufe = 0;
registerDeliveryLineLookup((roomId) => { lookupAufrufe++; return leitungen.get(roomId) ?? null; });

function kandidat(id, typ, extra = {}) {
  return { id, type: "local-candidate", candidateType: typ, protocol: "udp", address: "203.0.113.7", port: 50000, url: "turn:relay.example:3478", ...extra };
}
function gegen(id, typ) {
  return { id, type: "remote-candidate", candidateType: typ, protocol: "udp", address: "198.51.100.9", port: 40000 };
}
/**
 * Stats einer Leitung. `gewaehlt` = welches Paar der transport nennt
 * (`"direkt"`, `"relay"`, oder `null` fuer „keines gemeldet"). Beide Paare
 * stehen IMMER da, und das Relay-Paar ist dabei nominiert und erfolgreich —
 * nur gewaehlt ist es nicht in jedem Fall.
 */
function stats({ gewaehlt, firefox = false, netzArt = null }) {
  const eintraege = [
    kandidat("L-host", "host", netzArt ? { networkType: netzArt } : {}),
    kandidat("L-relay", "relay", { relayProtocol: "udp" }),
    gegen("R-srflx", "srflx"),
    { id: "P-direkt", type: "candidate-pair", localCandidateId: "L-host", remoteCandidateId: "R-srflx", state: "succeeded", nominated: true, currentRoundTripTime: 0.012,
      ...(firefox && gewaehlt === "direkt" ? { selected: true } : {}) },
    { id: "P-relay", type: "candidate-pair", localCandidateId: "L-relay", remoteCandidateId: "R-srflx", state: "succeeded", nominated: true, currentRoundTripTime: 0.18,
      ...(firefox && gewaehlt === "relay" ? { selected: true } : {}) },
  ];
  if (!firefox && gewaehlt) {
    eintraege.push({ id: "T", type: "transport", selectedCandidatePairId: gewaehlt === "direkt" ? "P-direkt" : "P-relay" });
  }
  return new Map(eintraege.map((e) => [e.id, e]));
}
function leitung(opts, ice = "connected") {
  return { iceConnectionState: ice, getStats: async () => stats(opts) };
}

/** Eine Zustellung durch die Tuer; `erreicht` = welche Ziele live annehmen. */
function draht({ erreicht, protokoll = [], acks = new Map(), weck = "echt" }) {
  return {
    ensure: (t) => protokoll.push(`ensure ${t.deviceId}`),
    park: (t, ack) => { protokoll.push(`park ${t.deviceId} ${ack === null ? "ohne" : "mit"}-Kennung`); return true; },
    note: (t, phase) => protokoll.push(`note ${t.deviceId} ${phase}`),
    acknowledges: () => true,
    send: async (t, ack) => { protokoll.push(`send ${t.deviceId}`); acks.set(t.deviceId, ack); return erreicht.has(t.deviceId); },
    wake: (t, how) => {
      protokoll.push(`wake ${t.deviceId} ${how.via}`);
      if (weck === "echt") sendDeliveryWake(waker, t, how, { callType: "audio" });
    },
    mirror: () => { protokoll.push("mirror"); },
  };
}

// ── Abschnitt 1: aus heisst aus ─────────────────────────────────────────────
//
// Die eiserne Regel der Sonden: standardmaessig AUS. An der Tuer heisst das
// mehr als „schreibt nichts": sie fragt auch keine Leitung, legt keine
// Quittungs-Erwartung an und keine Uhr. Mit Gegenprobe — dieselbe Zustellung
// mit eingeschalteter Sonde schreibt und fragt; sonst hiesse die Null nur,
// dass das Messinstrument nichts sieht.
{
  const anker = ["aus-a-0000000000000000", "aus-b-0000000000000000"];
  for (const t of deliveryTargetsFor("message", { fromDeviceId: ICH, anchors: anker })) leitungen.set(t.roomId, leitung({ gewaehlt: "direkt" }));
  setProbeEnabled("delivery", false);
  clearProbe("delivery");
  lookupAufrufe = 0;
  await deliver("message", { fromDeviceId: ICH, anchors: anker, receiptId: "m-aus" }, draht({ erreicht: new Set([anker[0]]) }));
  ok((await eintraege()).length === 0, "Sonde aus: kein einziger Eintrag");
  ok(lookupAufrufe === 0, `Sonde aus: keine Leitung wird gefragt (${lookupAufrufe})`);

  setProbeEnabled("delivery", true);
  await deliver("message", { fromDeviceId: ICH, anchors: anker, receiptId: "m-an" }, draht({ erreicht: new Set([anker[0]]) }));
  const an = await eintraege();
  ok(an.length > 0, `Gegenprobe: dieselbe Zustellung mit Sonde schreibt (${an.length} Eintraege)`);
  ok(lookupAufrufe > 0, `Gegenprobe: mit Sonde wird die Leitung gefragt (${lookupAufrufe})`);
}

// ── Abschnitt 2: jede Sorte meldet dasselbe ─────────────────────────────────
//
// **P5**: alle Sorten, die durch die Tuer gehen, melden dieselben Felder. Die
// Sorten kommen aus DERSELBEN Tabelle, aus der die Tuer liest — eine neue Sorte
// ist hier also von selbst dabei. Ausgenommen ist nur, was die Tuer ablehnt
// (`server-relay`, das Haus — es wirft).
//
// Je Sorte zwei Ziele: A nimmt live an, B nicht. Der Server antwortet auf einen
// Weckruf an A mit 200, an B mit 403 — so laesst sich pruefen, dass jede
// Antwort beim richtigen Ziel steht.
{
  const SORTEN = Object.keys(DELIVERY_RULES).filter((k) => DELIVERY_RULES[k].targets.how !== "server-relay");
  ok(SORTEN.length >= 15, `Vorbedingung: die Tabelle traegt ihre Sorten (${SORTEN.length})`);
  let geprueft = 0;
  for (const kind of SORTEN) {
    const rule = DELIVERY_RULES[kind];
    const a = `${kind}-a-00000000000000`;
    const b = `${kind}-b-00000000000000`;
    serverAntwort.set(a, 200);
    serverAntwort.set(b, 403);
    const ziele = deliveryTargetsFor(kind, { fromDeviceId: ICH, anchors: [a, b] });
    leitungen.set(ziele[0].roomId, leitung({ gewaehlt: "direkt" }));
    clearProbe("delivery");
    await deliver(kind, { fromDeviceId: ICH, anchors: [a, b] }, draht({ erreicht: new Set([a]) }));
    await sleep(60); // Weckruf-Antworten
    const z = await eintraege();

    const zielA = text(finde(z, "ziel", 1, 2));
    const zielB = text(finde(z, "ziel", 2, 2));
    const schluss = text(finde(z, "schluss"));
    // `device=` ist keine Wendung, sondern der Vertrag mit der Redigierung
    // (`PUBLIC_REDACT_RE` in diagnostics.ts) — darum steht es hier woertlich.
    const pflicht = [T.attempt, "device=", T.route];
    const hatAlle = (l) => !!l && pflicht.every((p) => l.includes(p));
    ok(hatAlle(zielA) && zielA.includes(T.accepted) && !zielA.includes(T.notReached), `${kind}: Ziel A — angenommen, Versuch, Geraet, Weg`);
    ok(hatAlle(zielB) && zielB.includes(T.notReached) && !zielB.includes(T.accepted), `${kind}: Ziel B — nicht erreicht, Versuch, Geraet, Weg`);
    ok(zielA.includes(T.relayNo) && zielB.includes(T.noLine), `${kind}: A hat eine direkte Leitung, B gar keine`);

    // Die Quittungs-Erwartung folgt der ZEILE, nicht einer Liste hier.
    const erwartet = rule.durability.parkAt !== "none" && rule.durability.clearedBy === "ack"
      ? T.receiptExpected : T.receiptSortNo;
    ok(zielA.includes(erwartet) && zielB.includes(erwartet), `${kind}: Quittung — „${erwartet}" (aus der Zeile)`);

    ok(schluss.includes(`2 ${T.targets}`) && schluss.includes(`1 ${T.accepted}`) && schluss.includes(`1 ${T.notReached}`)
       && schluss.includes(T.wake) && schluss.includes(T.deviceNet),
       `${kind}: Schluss-Zeile mit Zielen, Weckruf und Netzart`);

    // Weckrufe: wen die Zeile weckt, und was der Server dem jeweiligen Ziel sagte.
    const weckA = text(finde(z, "weck", 1, 2));
    const weckB = text(finde(z, "weck", 2, 2));
    const alle = rule.wake.via !== "none" && rule.wake.audience === "all";
    ok(!!weckB, `${kind}: Ziel B (nicht erreicht) hat eine Weckruf-Zeile`);
    ok(alle ? !!weckA : !weckA, `${kind}: Ziel A wird ${alle ? "auch" : "nicht"} geweckt (audience ${rule.wake.audience ?? "—"})`);
    if (rule.wake.via === "call-push") {
      ok(weckB.includes(T.wakeUnmeasured), `${kind}: Anruf-Push — kein Ergebnis behauptet`);
    } else {
      // Beim Doppel (Anruf-Push + Weckruf) ist nur der Weckruf gemessen — und
      // die Zeile sagt, dass der Anruf-Push daneben NICHT gemessen ist.
      if (rule.wake.via === "call-push+wakeup") ok(weckB.includes(T.wakeUnmeasured), `${kind}: der Anruf-Push daneben ist als ungemessen benannt`);
      ok(weckB.includes("(403)") && !weckB.includes("(200)"), `${kind}: die 403 steht bei B`);
      if (alle) ok(weckA.includes("(200)") && !weckA.includes("(403)"), `${kind}: die 200 steht bei A`);
    }
    geprueft++;
  }
  ok(geprueft >= 15, `alle Sorten der Tuer gefahren (${geprueft})`);
}

// ── Abschnitt 3: der Notweg nur aus dem GEWAEHLTEN Paar ──────────────────────
//
// Bedingung 1 des Deckblatts, und die P16-Zusage der Sonde: „Notweg: JA" darf
// nur dastehen, wenn die Leitung ueber den Relay LAEUFT. In jeder Stats-Liste
// hier steht ein Relay-Kandidat — gesammelt, nominiert, erfolgreich. Gezaehlt
// wird er nur, wenn der transport (bzw. Firefox' `selected`) auf ihn zeigt.
{
  const direkt = selectedPairFromStats(stats({ gewaehlt: "direkt" }));
  const relay = selectedPairFromStats(stats({ gewaehlt: "relay" }));
  const keins = selectedPairFromStats(stats({ gewaehlt: null }));
  const ffRelay = selectedPairFromStats(stats({ gewaehlt: "relay", firefox: true }));
  const ffDirekt = selectedPairFromStats(stats({ gewaehlt: "direkt", firefox: true }));
  const txt = (pair) => routeText({ measurable: true, line: true, ice: "connected", pair, error: null });

  // Die drei Wendungen muessen verschieden sein — sonst hiesse jedes `includes`
  // unten nichts, und eine Umformulierung koennte sie still zusammenlegen.
  ok(new Set([T.relayYes, T.relayNo, T.relayUnknown]).size === 3
     && !T.relayYes.includes(T.relayNo) && !T.relayNo.includes(T.relayYes),
     "Vorbedingung: JA, nein und unbekannt sind drei verschiedene Wendungen");
  ok(txt(direkt).includes(T.relayNo), "gewaehlt ist das direkte Paar -> Notweg nein, obwohl ein Relay-Kandidat daneben steht");
  ok(txt(relay).includes(T.relayYes), "gewaehlt ist das Relay-Paar -> Notweg JA");
  ok(keins === null && txt(keins).includes(T.relayUnknown),
     "kein gewaehltes Paar gemeldet -> unbekannt, auch wenn ein nominiertes Relay-Paar erfolgreich war");
  ok(txt(ffRelay).includes(T.relayYes) && txt(ffDirekt).includes(T.relayNo), "Firefox-Form (`selected`) in beide Richtungen");

  // Und durch die Tuer, in beide Richtungen in EINER Zustellung.
  const x = "weg-x-000000000000000", y = "weg-y-000000000000000", w = "weg-w-000000000000000";
  const ziele = deliveryTargetsFor("task", { fromDeviceId: ICH, anchors: [x, y, w] });
  leitungen.set(ziele[0].roomId, leitung({ gewaehlt: "relay" }));
  leitungen.set(ziele[1].roomId, leitung({ gewaehlt: "direkt", netzArt: "wifi" }));
  leitungen.set(ziele[2].roomId, leitung({ gewaehlt: null }, "checking"));
  clearProbe("delivery");
  await deliver("task", { fromDeviceId: ICH, anchors: [x, y, w] }, draht({ erreicht: new Set([x, y]) }));
  const roh = await eintraege();
  const z = roh.map(zeile);
  const l1 = text(finde(roh, "ziel", 1, 3));
  const l2 = text(finde(roh, "ziel", 2, 3));
  const l3 = text(finde(roh, "ziel", 3, 3));
  ok(l1.includes(T.relayYes), "durch die Tuer: Ziel ueber den Relay -> JA");
  ok(l2.includes(T.relayNo), "durch die Tuer: direktes Ziel -> nein");
  ok(l2.includes(`${T.lineNet} ${connectionTypeLabel("wifi")}`), "die Netzart der Leitung steht dabei, wenn die Plattform sie meldet");
  // Chrome meldet dort meist `unknown` (gemessen an echten Stats) — das ist keine
  // Auskunft und steht darum nicht da.
  ok(!routeText({ measurable: true, line: true, ice: "connected", pair: selectedPairFromStats(stats({ gewaehlt: "direkt", netzArt: "unknown" })), error: null }).includes(T.lineNet),
     "`networkType: unknown` wird nicht als Netz ausgegeben");
  ok(l3.includes(T.relayUnknown) && l3.includes("(checking)"), "durch die Tuer: kein gewaehltes Paar -> unbekannt, mit ICE-Zustand");

  // Adressen, Ports und Server stehen in den Stats — im Mitschnitt nie.
  const alles = z.join("\n");
  ok(!alles.includes("203.0.113.7") && !alles.includes("198.51.100.9") && !alles.includes("turn:") && !alles.includes("50000"),
     "keine Adresse, kein Port, kein Relay-Server im Mitschnitt");
  ok(alles.includes("host/udp") && alles.includes("relay/udp"), "Gegenprobe: die Kandidaten-ARTEN stehen drin — die Suche oben sieht den Text");
}

// ── Abschnitt 4: die Antwort auf den Weckruf gehoert ihrem Ziel ─────────────
//
// Das Ergebnis liegt in einem Fach, das der Weckruf fuellt und die Tuer im
// selben Zug leert. Ein Ergebnis, das von einem Weckruf OHNE Tuer liegt (etwa
// beim Anruf), darf nie einem Ziel zugeordnet werden, dem es nicht galt.
{
  const p = "fach-p-000000000000000";
  clearProbe("delivery");
  offerWakeResult(Promise.resolve("999")); // liegengeblieben, gehoert niemandem hier
  await deliver("message", { fromDeviceId: ICH, anchors: [p], receiptId: "m-fach" }, draht({ erreicht: new Set(), weck: "ohne-ergebnis" }));
  await sleep(40);
  const roh = await eintraege();
  const weck = text(finde(roh, "weck", 1, 1));
  ok(weck.includes(T.wakeUnmeasured), "ein Weckruf ohne Ergebnis sagt das — statt eines fremden");
  ok(!roh.map(zeile).join("\n").includes("999"), "das liegengebliebene Ergebnis steht nirgends");
}

// ── Abschnitt 5: die Quittung ────────────────────────────────────────────────
//
// Zeit bis zur Quittung — gemessen an der Kennung, auf die die Gegenseite
// wirklich quittiert: bei Text die msgId (`receiptId`), bei den uebrigen die
// Kennung der Tuer. Mit Gegenprobe, dass eine fremde Kennung oder ein fremder
// Raum KEINE Quittung ergibt.
{
  const a = "qu-a-00000000000000000", b = "qu-b-00000000000000000";
  const [za, zb] = deliveryTargetsFor("message", { fromDeviceId: ICH, anchors: [a, b] });
  leitungen.set(za.roomId, leitung({ gewaehlt: "direkt" }));
  clearProbe("delivery");
  await deliver("message", { fromDeviceId: ICH, anchors: [a, b], receiptId: "m-qu" }, draht({ erreicht: new Set([a]) }));
  await sleep(30);
  noteDeliveryReceipts(za.roomId, ["fremde-kennung"]);
  noteDeliveryReceipts("anderer-raum", ["m-qu"]);
  let z = await eintraege();
  ok(!z.some((e) => art(e) === "quittung"), "Gegenprobe: fremde Kennung und fremder Raum ergeben keine Quittung");
  noteDeliveryReceipts(za.roomId, ["m-qu"]);
  noteDeliveryReceipts(zb.roomId, ["m-qu"]);
  z = await eintraege();
  const qa = text(finde(z, "quittung", 1, 2));
  const qb = text(finde(z, "quittung", 2, 2));
  // Die Zeit selbst ist gemessen und haengt an der Last der Maschine — gefragt
  // wird nur, DASS eine dasteht (ms, s oder min), nicht wie gross sie ist.
  ok(/\d+(,\d+)? (ms|s|min|h)\b/.test(qa) && !qa.includes(T.redelivered), `Text: Quittung von A mit Zeit (${qa.split("  ").pop()})`);
  ok(qb.includes(T.redelivered), "B war nicht erreicht: seine Quittung kann nur nachgeliefert sein");
  noteDeliveryReceipts(za.roomId, ["m-qu"]);
  ok((await eintraege()).filter((e) => art(e) === "quittung" && e.ev.includes("→ 1/2")).length === 1, "eine Quittung wird einmal gezaehlt");

  // Die Sorten mit der Kennung der Tuer.
  const acks = new Map();
  const t = "qu-t-00000000000000000";
  const [zt] = deliveryTargetsFor("calendar", { fromDeviceId: ICH, anchors: [t] });
  leitungen.set(zt.roomId, leitung({ gewaehlt: "direkt" }));
  clearProbe("delivery");
  await deliver("calendar", { fromDeviceId: ICH, anchors: [t] }, draht({ erreicht: new Set([t]), acks }));
  ok(typeof acks.get(t) === "string", "Vorbedingung: die Tuer hat dem Termin eine Kennung gegeben");
  noteDeliveryReceipts(zt.roomId, [acks.get(t)]);
  ok((await eintraege()).some((e) => art(e) === "quittung" && e.ev.includes("Termin (calendar)")), "Termin: Quittung auf die Kennung der Tuer");

  // Eine Sorte ohne Quittung legt keine Erwartung an.
  const g = "qu-g-00000000000000000";
  const gAcks = new Map();
  const [zg] = deliveryTargetsFor("group-message", { fromDeviceId: ICH, anchors: [g] });
  clearProbe("delivery");
  await deliver("group-message", { fromDeviceId: ICH, anchors: [g] }, draht({ erreicht: new Set([g]), acks: gAcks }));
  noteDeliveryReceipts(zg.roomId, ["irgendwas", String(gAcks.get(g))]);
  ok(!(await eintraege()).some((e) => art(e) === "quittung"), "Kreis-Nachricht: keine Quittung behauptet");

  // Eine Datei an eine Gegenseite, die Dateien nicht quittiert.
  const f = "qu-f-00000000000000000";
  const fDraht = { ...draht({ erreicht: new Set([f]) }), acknowledges: () => false };
  clearProbe("delivery");
  await deliver("file", { fromDeviceId: ICH, anchors: [f], receiptId: "m-f" }, fDraht);
  ok((await eintraege()).some((e) => zeile(e).includes(T.receiptPeerNo)), "Datei an eine aeltere Fassung: das steht so da");
}

// ── Abschnitt 6: „noch keine Quittung" — nur fuer live Angenommenes ─────────
//
// Die Uhr steht bei 60 s; hier wird sie verkuerzt, indem `setTimeout` fuer
// lange Fristen kurz gemacht wird — der Code der Sonde bleibt unberuehrt.
{
  const echt = globalThis.setTimeout;
  globalThis.setTimeout = (fn, ms, ...rest) => echt(fn, ms >= 60_000 ? 30 : ms, ...rest);
  try {
    const a = "fe-a-00000000000000000", b = "fe-b-00000000000000000";
    const [za] = deliveryTargetsFor("message", { fromDeviceId: ICH, anchors: [a, b] });
    clearProbe("delivery");
    await deliver("message", { fromDeviceId: ICH, anchors: [a, b], receiptId: "m-fe" }, draht({ erreicht: new Set([a]) }));
    await sleep(120);
    let z = await eintraege();
    ok(!!finde(z, "fehlt", 1, 2), "A hat angenommen und nicht quittiert -> „Quittung fehlt\"");
    ok(!finde(z, "fehlt", 2, 2), "B war nicht erreicht -> keine „fehlt\"-Zeile (wartet in der Warteschlange)");
    noteDeliveryReceipts(za.roomId, ["m-fe"]);
    z = await eintraege();
    ok(text(finde(z, "quittung", 1, 2)).includes(T.late), "kommt sie danach doch, steht sie da — als spaet");
  } finally {
    globalThis.setTimeout = echt;
  }
}

// ── Abschnitt 7: die Netzart sagt „unbekannt", wenn sie es nicht weiss ──────
{
  const n = "netz-n-000000000000000";
  const lauf = async () => {
    clearProbe("delivery");
    await deliver("group-message", { fromDeviceId: ICH, anchors: [n] }, draht({ erreicht: new Set([n]), weck: "aus" }));
    return text(finde(await eintraege(), "schluss"));
  };
  const mobil = connectionTypeLabel("cellular"), wlan = connectionTypeLabel("wifi");
  ok(new Set([mobil, wlan, NETWORK_UNKNOWN]).size === 3, "Vorbedingung: Mobilfunk, WLAN und unbekannt sind drei verschiedene Woerter");
  netz.connection = { type: "cellular" };
  ok((await lauf()).includes(`${T.deviceNet} ${mobil}`), "Mobilfunk wird als Mobilfunk gemeldet");
  netz.connection = { type: "wifi" };
  ok((await lauf()).includes(`${T.deviceNet} ${wlan}`), "WLAN wird als WLAN gemeldet");
  netz.connection = { effectiveType: "4g" };
  ok((await lauf()).includes(`${T.deviceNet} ${NETWORK_UNKNOWN}`), "ohne Angabe: unbekannt — nicht „WLAN\" und nicht „kein Mobilfunk\"");
  netz.connection = undefined;
  ok((await lauf()).includes(`${T.deviceNet} ${NETWORK_UNKNOWN}`), "ohne Netz-Schnittstelle: unbekannt");
}

// ── Abschnitt 8: der Support-Ausgang nimmt die Kennungen heraus ─────────────
//
// Bedingung 2: die Redigierung im einzigen Ausgang deckt die neuen Felder mit.
// Gegenprobe in beide Richtungen: lokal STEHT die gekuerzte Kennung da (sonst
// hiesse ihr Fehlen im Support-Block nichts), und der Support-Block traegt die
// Zustellung (sonst hiesse er leer).
{
  const r = "red-r-1234567890abcdef";
  const [zr] = deliveryTargetsFor("message", { fromDeviceId: ICH, anchors: [r] });
  leitungen.set(zr.roomId, leitung({ gewaehlt: "relay" }));
  clearProbe("delivery");
  store.delete("aregoland_diag_delivery_sent_until");
  await deliver("message", { fromDeviceId: ICH, anchors: [r], receiptId: "m-red" }, draht({ erreicht: new Set([r]) }));
  await eintraege();
  const lokal = diag.getProbeText("delivery", "Zustellung");
  const kurz = shortId(r).replace("…", "");
  ok(lokal.includes(kurz), `Gegenprobe: lokal steht die gekuerzte Kennung (${kurz})`);
  const aus = buildSupportDiagnostics((id) => id).text ?? "";
  ok(aus.includes("(message)") && aus.includes(T.relayYes), "der Support-Block traegt die Zustellung");
  ok(!aus.includes(kurz) && !aus.includes(r.slice(0, 6)), "der Support-Block traegt keine Geraete-Kennung");
  ok(!aus.includes(zr.roomId.slice(0, 12)), "und keinen Raum");
}

// ── Abschnitt 9: die Tuer tut mit Sonde genau dasselbe ─────────────────────
//
// Dieselbe Zustellung zweimal, einmal ohne, einmal mit Sonde: dieselben
// Griffe in derselben Reihenfolge, dasselbe Ergebnis.
{
  const anker = ["gl-a-00000000000000000", "gl-b-00000000000000000"];
  const lauf = async (an) => {
    setProbeEnabled("delivery", an);
    const protokoll = [];
    const out = await deliver("task", { fromDeviceId: ICH, anchors: anker }, draht({ erreicht: new Set([anker[0]]), protokoll }));
    return { protokoll: protokoll.join("\n"), out: JSON.stringify({ ...out, targets: out.targets.map((t) => t.deviceId) }) };
  };
  const ohne = await lauf(false);
  const mit = await lauf(true);
  ok(ohne.protokoll.length > 0 && ohne.protokoll === mit.protokoll, "mit Sonde: dieselben Griffe in derselben Reihenfolge");
  ok(ohne.out === mit.out, "mit Sonde: dasselbe Ergebnis");
}

// ── Abschnitt 10: die Tuer wartet auf nichts von der Sonde ──────────────────
//
// Eine Leitung, deren Stats nie kommen, und ein Weckruf, dessen Antwort nie
// kommt: die Zustellung ist trotzdem sofort fertig. (Zuletzt, weil die Zeilen
// dieser Zustellung erst nach den Fristen erscheinen.)
{
  const h = "haengt-h-0000000000000";
  const [zh] = deliveryTargetsFor("message", { fromDeviceId: ICH, anchors: [h] });
  leitungen.set(zh.roomId, { iceConnectionState: "checking", getStats: () => new Promise(() => {}) });
  const haengend = { ...draht({ erreicht: new Set(), weck: "aus" }), wake: () => { offerWakeResult(new Promise(() => {})); } };
  const t0 = Date.now();
  const fertig = await Promise.race([
    deliver("message", { fromDeviceId: ICH, anchors: [h], receiptId: "m-h" }, haengend).then(() => true),
    sleep(1_000).then(() => false),
  ]);
  ok(fertig, `die Zustellung ist fertig, obwohl Weg und Weckruf haengen (${Date.now() - t0} ms)`);
}

console.log(failed ? `\n${failed} Fehler` : "\nAlle Pruefungen gruen");
process.exit(failed ? 1 : 0);
