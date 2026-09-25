// Der Kreis haelt jetzt so lange wie das 1:1 (Deckblatt 1758, Schritte B–D).
//
// DER BEFUND, DEN DIESER LAUF FESTNAGELT — zwei Haelften derselben Ursache:
//
//   1758b (vom Pruefer gefahren, 1758a). Die fuenf Kreis-Zeilen der Zustell-Tuer
//   trugen `parkAt: "after-failed-send"` / `clearedBy: "own-send-ok"`. Gemessen:
//     Kreis-Text, send()=true    -> Warteschlange 0   Sende-Historie 0
//     1:1-Text,   send()=true    -> Warteschlange 1   Sende-Historie 1
//     Kreis-Text, send()=false   -> Warteschlange 1   Sende-Historie 0
//   `send()` gibt `true` zurueck, sobald der Datenkanal die Bytes genommen hat —
//   nicht, wenn die Gegenseite sie hat. Zuckte die Leitung danach, war die
//   Nachricht weg, der Absender sah „zugestellt", und kein Nachlieferer suchte
//   nach ihr (**P16**: ein Ja der App muss wahr sein).
//
//   1846 (ebenfalls gefahren). Dieselbe Spalte, anderer Fall: bricht eine
//   Kreis-Sendung mitten im Auffaechern ab (App zu, Android beendet sie), war
//   fuer die noch nicht erreichten Mitglieder nichts vorgemerkt. Mit 16
//   Mitgliedern und einem 1-MB-Foto (6,5 s je Mitglied auf schwachem Geraet):
//   Abbruch nach 3 / 6 / 9 s -> 14 / 11 / 9 bekamen es nie, die Warteschlange
//   war leer.
//
// WAS DIESER LAUF PRUEFT, in fuenf Haelften:
//
//  A) DIE ZEILEN (Abschnitt 1). Behoben ist beides als GEAENDERTE TABELLE, nicht
//     als Riegel an fuenf Sende-Stellen (**A20**). Gemessen wird darum zuerst
//     die Zeile — und als BEZIEHUNG zum 1:1 daneben, nicht als Vorkommen
//     einzelner Werte (1575f).
//
//  B) DASS „VOR DEM SENDEN" DEN GANZEN FANOUT MEINT (Abschnitt 2). Das ist der
//     1846-Kern und der einzige Halt, den eine reine Spalten-Pruefung NICHT
//     leistet: `park` unmittelbar vor DESSEN `send` waere spaltenrichtig und
//     verloere trotzdem jedes Mitglied hinter dem Abbruch.
//
//  C) DASS DIE WARTESCHLANGE TROTZDEM WIEDER LEER WIRD (Abschnitt 3). Die
//     andere Richtung, und der Grund, warum „park einfach nach vorn ziehen"
//     allein falsch waere: eine Sorte ohne Empfangs-Quittung braucht jemanden,
//     der den Eintrag nach gelungenem Senden wieder wegnimmt. Das tut seit 1758
//     die Tuer selbst (`unpark`).
//
//  D) THAT THE RECEIPT REALLY EXISTS (section 4). Setting the circle row to
//     `clearedBy: "ack"` would, without a receive branch that echoes
//     something back, be a queue that never empties — measured 1758a:
//     `group_msg` echoed nothing at all. Since 2373c the receive branches are
//     cut out of `p2p-manager.ts` and driven with a recording manager; no wire.
//
//  E) DASS DER HAKEN DAS EIGENE GERAET MEINT (Abschnitt 5). Ein Kreis-Text an
//     fuenf Mitglieder hat fuenf Eintraege. Der Haken springt erst um, wenn
//     KEINER mehr liegt — nicht bei der ersten Quittung. Sonst waere er eine
//     Aussage ueber ein fremdes Geraet (**P9**).
//
// WAS DIESER LAUF NICHT DECKT — benannt statt verschwiegen:
//
//  * NO WIRE. Everything here is store and module level. That something really
//    arrives at the second device is not driven here; that the receiver echoes
//    the receipt is driven per receive branch (sections 4 and 6), not as a
//    round over a wire.
//  * ER SAGT NICHTS UEBER DIE SECHS KREIS-BEREICHE EINZELN. Sie teilen sich die
//    Zeile `group-area`; dass jeder von ihnen sein `unpark` verdrahtet hat,
//    misst Abschnitt 3 am Quelltext, nicht je Bereich gefahren.
//  * ER SAGT NICHTS UEBER DEN KREIS-LEBENSLAUF ALS GEFAHRENE RUNDE. Der geht
//    nicht durch `deliver` (`openDirectFanout` + `settleGroupFanout`); hier
//    steht nur ein Quelltext-Halt (Abschnitt 2). GEFAHREN wird er woanders, und
//    das gehoert dazu, damit niemand diesen Lauf fuer die ganze Zusage haelt:
//    `group-move.smoke.mjs` faehrt den echten Versand-Mantel aus `App.tsx` mit
//    einem Abbruch mitten im Auffaechern (danach muss fuer JEDEN Empfaenger ein
//    Eintrag liegen), und `group-leave-fanout-wire.spec.ts` faehrt ihn ueber die
//    echte, verschluesselte Leitung samt Reconnect-Flush (3 von 3 gruen, 40,9 s,
//    mit dem Vormerken vorab).
//
// WIE VERLAESSLICH — gemessen, nicht geschaetzt. Hier, Node v22.22.1, gegen
// origin/main `75a1f3e4` plus diesem Umbau: heil GRUEN. Auf der Gate-Maschine
// NICHT einzeln nachgefahren — das ist der benannte Rest dieses Laufs (andere
// Node-Nebenfassung, Card 0.54).
//
// UND JEDER MUTANT MIT DEM HALT, AN DEM ER STIRBT — zwei Mutanten am selben
// Halt sagen nichts ueber die Halte dahinter (1562at). Mitgefahren wurden
// `delivery-pipeline.smoke.mjs` (tuer) und `termin-haltbarkeit.smoke.mjs`
// (termin), weil dieser Lauf ihre Gegenproben geerbt hat:
//
//   M1  `park` wieder je Ziel unmittelbar vor DESSEN Senden
//                        -> hier 1 ROT (Abschnitt 2, „auch die 13, die nie an
//                           die Reihe kamen"), tuer 1 ROT, termin gruen
//   M2  die Tuer nimmt den Eintrag nicht mehr weg (`unpark` tot)
//                        -> hier 2 ROT (Abschnitt 3), termin 2 ROT, tuer gruen
//   M3  der `group_msg`-Zweig echot nichts mehr zurueck
//                        -> hier 1 ROT (Abschnitt 4), sonst gruen
//   M4  die Kreis-Chat-Zeile wieder auf `own-send-ok`
//                        -> hier 3 ROT (Abschnitt 1), termin 1 ROT
//   M5  „liegt noch bei mir" ignoriert die Gruppe
//                        -> hier 1 ROT (Abschnitt 5, die Gegenprobe mit der
//                           zweiten Gruppe), sonst gruen
//   M7  `after-failed-send` wieder in eine Zeile geschrieben
//                        -> tsc ROT (genau 1 Fehler, auf genau der Zeile),
//                           dieser Lauf startet gar nicht
//
//   1758h — was raeumt, je Ziel (`clearedBy: "ack-if-acknowledged"`), gemessen
//   gegen origin/main `e323dbc2` plus diesem Umbau, mitgefahren `tuer`,
//   `delivery-pipeline-wired` (wired) und `delivery-queue` (queue):
//   H1  gegenueber einer Gegenseite ohne Quittung wieder nicht vorab vorgemerkt
//                        -> hier 2 ROT (Abschnitt 2, „alte Gegenseite, Abbruch"),
//                           tuer 5 ROT, wired 2 ROT, queue gruen
//   H2  die Tuer traegt nur bei einer ganzen `own-send-ok`-Zeile aus
//                        -> hier 3 ROT, tuer 1 ROT, wired 1 ROT, queue gruen
//   H3  das Reise-Tor fragt das Ziel nicht mehr
//                        -> queue 2 ROT (17f, 17g), sonst gruen
//   H4  `clearedByFor` sagt fuer die Zeile immer `ack`
//                        -> hier 3 ROT, tuer 1, wired 1, queue 2 ROT
//   H5  `App.tsx` gibt dem Kreis-Text kein `unpark` mehr mit
//                        -> hier 1 ROT (Abschnitt 3, die Aufrufer-Griffe)
//
//   1758l — Bereiche und Moment auf der Quittung (Abschnitt 6):
//   L1  der Pinnwand-Zweig echot die Kennung nicht mehr
//                        -> hier 1 ROT („zehn Zweige … echoen", nennt pinboard_post)
//   L2  der Kreis-Lauf raeumt auch das quittierende Ziel auf den Sende-Erfolg
//                        -> hier 6 ROT (Abschnitt 6, (2)–(4))
//   L3  `pkt_ack` erreicht die Kreis-Warteschlangen nicht
//                        -> hier 1 ROT (Abschnitt 6, (9))
//
//   1758m — der Lebenslauf durch die Tuer, auf der Quittung:
//   T1  der `group_event`-Zweig echot die Kennung nicht mehr
//                        -> hier 1 ROT („zehn Zweige … echoen", nennt group_event)
//   T2  der Versand-Mantel in `App.tsx` merkt nicht mehr vor (`park: () => false`)
//                        -> hier 1 ROT, group-move 4 ROT, group-invite-delivery 5 ROT
//
//   2373c — the echo checks of sections 4 and 6 driven instead of read, 2 of 2
//   runs each (all were GREEN under the old raw-text regex):
//   `// ` or `if (false)` before the `group_msg` echo, or its verdict
//   `handledGroup` -> `true`
//                        -> hier 1 ROT (Abschnitt 4, „`group_msg` echot …")
//   `// ` before the pinboard echo, `if (false)` before the `group_event` echo
//                        -> hier 1 ROT („zehn Zweige … echoen", names the branch)
//   `// ` before the echo after the last moment chunk
//                        -> hier 1 ROT (Abschnitt 6, „Moment-Post …")
//   `// ` before `removeCirclePendingByAckIds` in `onPacketAck`
//                        -> hier 1 ROT (Abschnitt 6, „`pkt_ack` raeumt …")
//
//   M6  REINE UMBENENNUNG: `markiereKreisWegVonMir` heisst ueberall anders
//                        -> GRUEN GEBLIEBEN, wie es sein muss. Ein Lauf, der auf
//                           einen NAMEN zeigt statt auf eine Zusicherung, haelt
//                           jeden fremden Umbau auf, ohne dass etwas kaputt ist
//                           (1575c).
//
// DASS M4 DEN TUER-LAUF GRUEN LAESST, IST KEIN LOCH, SONDERN DIE ARBEITSTEILUNG:
// seine Gegenprobe steht seit 1758 auf `group-area` (die Zeile, die WIRKLICH auf
// den eigenen Sende-Erfolg hoert). Wer den Kreis-Chat zurueckdreht, wird hier
// rot, und zwar in Abschnitt 1 — genau dafuer steht dort die Zeile „der
// Kreis-Chat eben nicht".
//
// Laeuft als:  npx tsx tests/kreis-haltbarkeit.smoke.mjs

import { readFileSync } from "node:fs";

// ── localStorage-Ersatz + Browser-Globals (vor dem Import setzen) ────────────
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
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
if (typeof globalThis.CustomEvent !== "function") {
  globalThis.CustomEvent = class CustomEvent { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
}
globalThis.dispatchEvent = () => true;

const { deliver, DELIVERY_RULES, clearedByFor } = await import("../src/app/lib/delivery-pipeline.ts");
const { savePendingMessage, loadPendingMessages, removePendingMessages, isGroupMessageQueued } =
  await import("../src/app/lib/chats.ts");
const { deriveRoomId } = await import("../src/app/auth/share.ts");

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`ok: ${msg}`);
  else { failed++; console.log(`FAIL: ${msg}`); }
}

const ICH = "aaaaaaaaaaaaaaaaaaaaaaaa";
// 1817: Die Text-Warteschlange liegt im reisenden Topf und wird je ZIEL-GERAET
// gefuehrt — dafuer muss dieses Geraet wissen, wer es ist. Vorher lag sie unter
// dem rohen Raum-Namen und kam ohne Identitaet aus. Darum raeumt kein Fall mehr
// blank, sondern ueber `frischerSpeicher()`.
function frischerSpeicher() {
  store.clear();
  localStorage.setItem("aregoland_identity", JSON.stringify({ deviceId: ICH, keyType: "jwk" }));
}
frischerSpeicher();
/** 16 Mitglieder — dieselbe Zahl, mit der 1846 den Abbruch gefahren hat. */
const MITGLIEDER = Array.from({ length: 16 }, (_, i) => `b${String(i).padStart(23, "0")}`);
const GRUPPE = "group-kreis-1";

const quelle = (pfad) => readFileSync(new URL(pfad, import.meta.url), "utf8");

/**
 * Der Draht, wie ihn `App.tsx` fuer den Kreis-Text baut — Bytes und Speicher,
 * sonst nichts. Die Reihenfolge macht die Tuer, nicht er; genau das wird hier
 * gemessen. `abbruchNach` stellt den Fall aus 1846 nach: Android beendet die
 * App mitten im Auffaechern, der Sende-Aufruf kehrt nie zurueck.
 */
function kreisDraht(msgId, text, { abbruchNach = Infinity, sendResult = true, quittiert = true } = {}) {
  const spur = [];
  let gesendet = 0;
  return {
    spur,
    get gesendet() { return gesendet; },
    // 1758h: wie `App.tsx` — ob ein Mitglied Kreis-Inhalte quittiert, sagt seine
    // Leitung (`peerSupportsGroupAck`); `quittiert: false` stellt eine
    // Gegenseite vor 1758 nach.
    acknowledges: () => quittiert,
    send: async (t) => {
      if (gesendet >= abbruchNach) {
        // Kein `false`, sondern gar keine Rueckkehr: die App ist weg. Genau das
        // unterscheidet den 1846-Fall vom gewoehnlichen Fehlschlag — ein `false`
        // haette die alte Form ja noch vormerken lassen.
        throw Object.assign(new Error("app beendet"), { abbruch: true });
      }
      gesendet++;
      spur.push(`send:${t.deviceId}`);
      return typeof sendResult === "function" ? sendResult(t) : sendResult;
    },
    park: (t) => { spur.push(`park:${t.deviceId}`); savePendingMessage(t.roomId, msgId, text, GRUPPE); },
    unpark: (t) => { spur.push(`unpark:${t.deviceId}`); removePendingMessages(t.roomId, [msgId]); },
    wake: () => {},
  };
}

/** Wie viele Mitglieder haben diese Nachricht wirklich in ihrer Warteschlange? */
function wartenAuf(msgId) {
  let n = 0;
  for (const m of MITGLIEDER) {
    if (loadPendingMessages(deriveRoomId(ICH, m)).some((p) => p.msgId === msgId)) n++;
  }
  return n;
}

const anfrage = { fromDeviceId: ICH, anchors: MITGLIEDER, receiptId: "m-1" };

// ── Abschnitt 1: die fuenf Zeilen ───────────────────────────────────────────
//
// Gemessen als BEZIEHUNG zum 1:1 daneben — „alle fuenf sagen dasselbe" waere
// auch dann wahr, wenn alle fuenf dasselbe FALSCHE saegten.
{
  const KREIS = ["group-message", "group-file", "group-timeline", "group-area", "group-moment"];

  // (1) Der Spalten-Wert, der den Befund traegt, ist nicht mehr waehlbar. Das
  //     ist die schaerfste Form der Zusage: nicht „keine Zeile sagt es", sondern
  //     „es laesst sich nicht mehr sagen" (**S12**). Gemessen am Quelltext der
  //     Tuer, weil ein geloeschter Typ-Wert zur Laufzeit nichts hinterlaesst.
  const tuer = quelle("../src/app/lib/delivery-pipeline.ts");
  const zeilenTeil = tuer.slice(tuer.indexOf("export const DELIVERY_RULES"));
  ok(!/parkAt:\s*"after-failed-send"/.test(zeilenTeil),
     "keine Zeile merkt mehr erst nach einem Fehlschlag vor");
  ok(!/parkAt:\s*"before-send"\s*\|\s*"after-failed-send"/.test(tuer),
     "…und der Spalten-Wert steht gar nicht mehr zur Wahl (der Uebersetzer faengt ihn)");

  // (2) Jede der fuenf merkt vor dem Senden vor — entweder immer, oder (wo eine
  //     Gegenseite ohne Quittung das Foto sonst achtmal neu bekaeme) gegenueber
  //     jeder, die quittiert. 1758h: das „entweder" ist weg — vorab vorgemerkt
  //     wird gegenueber JEDER Gegenseite; verschieden ist nur, was raeumt.
  for (const k of KREIS) {
    const d = DELIVERY_RULES[k].durability;
    ok(d.parkAt === "before-send",
       `${k}: vorgemerkt vor dem Senden, fuer jedes Ziel (${d.parkAt})`);
  }
  ok(!/"before-send-if-acked"/.test(tuer.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "")),
     "…und die Form, die gegenueber einer Gegenseite ohne Quittung erst nach einem Fehlschlag vormerkte, gibt es nicht mehr (1846d)");

  // (3) DIE BEZIEHUNG: der Kreis-Chat traegt Feld fuer Feld die Haltbarkeits-Form
  //     des 1:1-Chats. Nicht „dieselbe Zeile" — Weckruf und Toepfe duerfen
  //     abweichen —, sondern dieselbe Antwort auf „wann vorgemerkt" und „was
  //     raeumt". 1758h: „was raeumt" je Ziel gelesen — gegenueber einer
  //     QUITTIERENDEN Gegenseite ist es fuer beide die Quittung.
  const paare = [["message", "group-message"], ["file", "group-file"]];
  for (const [eins, kreis] of paare) {
    const a = DELIVERY_RULES[eins].durability;
    const b = DELIVERY_RULES[kreis].durability;
    ok(a.parkAt === b.parkAt && clearedByFor(eins, true) === "ack" && clearedByFor(kreis, true) === "ack",
       `${kreis} traegt gegenueber einer quittierenden Gegenseite die Haltbarkeits-Form von ${eins} (${b.parkAt}/${clearedByFor(kreis, true)})`);
  }
  ok(clearedByFor("group-file", false) === clearedByFor("file", false),
     `…und gegenueber einer Gegenseite OHNE Quittung raeumt die Kreis-Datei wie die 1:1-Datei (${clearedByFor("group-file", false)})`);

  // (4) UND DIE GEGENPROBE, dass dieser Vergleich Unterschiede ueberhaupt sieht:
  //     die drei uebrigen Kreis-Zeilen sind NICHT mitgekommen, was `clearedBy`
  //     angeht — fuer sie gibt es keine Empfangs-Quittung (Restflaeche in Card
  //     0.57). Ohne diesen Halt hiesse die Gleichheit oben vielleicht nur, dass
  //     inzwischen alle Zeilen dasselbe sagen.
  // 1758l: Bereiche und Moment sind mitgekommen — gegenueber einem
  // quittierenden Mitglied raeumt die Quittung. Uebrig ist der Lebenslauf.
  for (const k of ["group-area", "group-moment"]) {
    ok(clearedByFor(k, true) === "ack" && clearedByFor(k, false) === "own-send-ok",
       `${k}: je Ziel — Quittung, wo das Mitglied quittiert, sonst der eigene Sende-Erfolg`);
  }
  // 1758m: der Lebenslauf ist mitgekommen. Die Gegenprobe steht jetzt auf dem
  // Familien-Punkt — die Tabelle sagt weiter nicht ueberall dasselbe.
  ok(clearedByFor("group-timeline", true) === "ack" && clearedByFor("group-timeline", false) === "own-send-ok",
     "group-timeline: je Ziel — Quittung, wo das Mitglied quittiert, sonst der eigene Sende-Erfolg");
  // 1975: der Familien-Punkt ist mitgekommen — er entscheidet jetzt je Ziel wie
  // die Kreis-Zeilen daneben. Die Gegenprobe steht damit auf dem 1:1-Text: er
  // wartet auf JEDE Gegenseite (`clearedBy: "ack"`), quittierend oder nicht.
  // Ohne sie hiesse das Gruen oben nur, dass inzwischen alle Zeilen dasselbe
  // sagen.
  ok(clearedByFor("family-reward", true) === "ack" && clearedByFor("family-reward", false) === "own-send-ok",
     "family-reward: seit 1975 ebenfalls je Ziel");
  ok(clearedByFor("message", true) === "ack" && clearedByFor("message", false) === "ack",
     "Gegenprobe: der 1:1-Text wartet auf JEDE Gegenseite — die Tabelle sagt nicht ueberall dasselbe");
  ok(clearedByFor("group-message", true) === "ack",
     "…und der Kreis-Chat eben nicht — die Tabelle sagt nicht ueberall dasselbe");
}

// ── Abschnitt 2: „vor dem Senden" meint den GANZEN Fanout (1846) ────────────
{
  frischerSpeicher();
  const draht = kreisDraht("m-1", "Hallo Kreis", { abbruchNach: 3 });
  let geworfen = false;
  try { await deliver("group-message", anfrage, draht); } catch { geworfen = true; }

  ok(geworfen && draht.gesendet === 3,
     `Vorbedingung: die Sendung bricht nach dem 3. Mitglied ab (${draht.gesendet} gesendet)`);
  ok(wartenAuf("m-1") === 16,
     `JEDES der 16 Mitglieder hat seinen Eintrag — auch die 13, die nie an die Reihe kamen (${wartenAuf("m-1")})`);

  // DIE GEGENPROBE, dass dieser Aufbau den Verlust ueberhaupt zeigen KOENNTE.
  // Ohne sie hiesse die 16 vielleicht nur, dass `park` immer laeuft. Gefahren
  // wird dieselbe Runde mit der ALTEN Reihenfolge, von Hand nachgestellt:
  // vormerken unmittelbar vor DEM EIGENEN Senden. Sie ist spaltenrichtig
  // („before-send") und verliert trotzdem 13 Mitglieder.
  frischerSpeicher();
  let n = 0;
  try {
    for (const m of MITGLIEDER) {
      savePendingMessage(deriveRoomId(ICH, m), "m-alt", "Hallo Kreis", GRUPPE);
      if (n >= 3) throw new Error("app beendet");
      n++;
    }
  } catch { /* Abbruch */ }
  ok(wartenAuf("m-alt") === 4,
     `Gegenprobe: je Ziel unmittelbar vor DESSEN Senden vorgemerkt verliert 12 von 16 (${wartenAuf("m-alt")} liegen)`);

  // DIE ANDERE HAELFTE DERSELBEN PROBE (1846): OHNE Abbruch bekommt jedes
  // Mitglied die Sendung GENAU EINMAL. Ohne diesen Halt liesse sich der Halt
  // darueber trivial erfuellen, indem man einfach mehrfach sendet — und bei
  // einem 1-MB-Foto ist ein zweiter Durchgang je Mitglied genau der Preis, den
  // die Warteschlange nicht kosten darf.
  frischerSpeicher();
  const heil = kreisDraht("m-3", "Hallo Kreis");
  await deliver("group-message", { ...anfrage, receiptId: "m-3" }, heil);
  const gesendetAn = heil.spur.filter((s) => s.startsWith("send:"));
  ok(gesendetAn.length === 16 && new Set(gesendetAn).size === 16,
     `ohne Abbruch bekommt jedes der 16 Mitglieder die Sendung genau einmal (${gesendetAn.length} Sendungen an ${new Set(gesendetAn).size} Mitglieder)`);
  ok(wartenAuf("m-3") === 16,
     `…und liegt trotzdem bei allen 16 — geraeumt wird von der Quittung, nicht vom Sende-Erfolg (${wartenAuf("m-3")})`);

  // 1758h: DIESELBE PROBE GEGENUEBER MITGLIEDERN OHNE KREIS-QUITTUNG (Fassung
  // vor 1758). Bis hierher merkte die Tuer sie erst nach einem Fehlschlag vor,
  // und der Abbruch verlor sie — gefahren in 1846d: 16 Mitglieder, Abschuss
  // nach 6 s, Warteschlange 0, verloren 12 bzw. 11. Jetzt: vorab vorgemerkt wie
  // alle, und die Tuer traegt den Eintrag nach gelungenem Senden selbst wieder
  // aus.
  frischerSpeicher();
  const altAbbruch = kreisDraht("m-4", "Hallo Kreis", { abbruchNach: 3, quittiert: false });
  let altGeworfen = false;
  try { await deliver("group-message", { ...anfrage, receiptId: "m-4" }, altAbbruch); } catch { altGeworfen = true; }
  ok(altGeworfen && altAbbruch.gesendet === 3,
     `Vorbedingung: auch gegenueber der alten Gegenseite bricht die Sendung nach dem 3. Mitglied ab (${altAbbruch.gesendet})`);
  ok(wartenAuf("m-4") === 13,
     `alte Gegenseite, Abbruch: die 13, die nie an die Reihe kamen, liegen ALLE — nur die 3 erreichten sind ausgetragen (${wartenAuf("m-4")})`);
  frischerSpeicher();
  const altHeil = kreisDraht("m-5", "Hallo Kreis", { quittiert: false });
  await deliver("group-message", { ...anfrage, receiptId: "m-5" }, altHeil);
  ok(altHeil.spur.filter((s) => s.startsWith("send:")).length === 16 && wartenAuf("m-5") === 0,
     `alte Gegenseite, ohne Abbruch: 16 Sendungen, und die Warteschlange ist danach LEER — sonst ginge alles beim naechsten Verbinden noch einmal hinaus (${wartenAuf("m-5")} liegen)`);

  // 1758m: DER KREIS-LEBENSLAUF FAEHRT DURCH DIE TUER. Bis hierher stand hier
  // ein Quelltext-Halt, weil er live auffaecherte und daneben abrechnete — seine
  // Zeile war beschrieben, nicht ausgefuehrt. Jetzt wird dieselbe Abbruch-Probe
  // an ihm GEFAHREN, mit der echten Warteschlange.
  const app = quelle("../src/app/App.tsx");
  const mantel = app.slice(app.indexOf("const dispatchGroupEvent = useCallback("), app.indexOf("const sendGroupEventToMembers = useCallback("));
  ok(/deliver\("group-timeline"/.test(mantel) && !/openDirectFanout\("group-timeline"/.test(app),
     "Kreis-Lebenslauf: der Versand-Mantel geht durch die Tuer, kein Live-Fanout mehr");
  ok(/park: \(t, ack\) => addGroupEventPending\(/.test(mantel) && /unpark: \(t\) => removeGroupEventPending\(/.test(mantel)
     && /acknowledges: \(t\) => manager\.peerSupportsGroupTimelineAck\(/.test(mantel),
     "…mit allen drei Griffen: vormerken, austragen, und die Auskunft, wer quittiert");
  {
    const gep = await import("../src/app/lib/group-event-pending.ts");
    frischerSpeicher();
    const evt = { _t: "group_event", groupId: GRUPPE, action: "left", memberDeviceId: ICH, senderDeviceId: ICH, senderName: "Ich", ts: "x" };
    let gesendet = 0;
    let lebenslaufAbbruch = false;
    try {
      await deliver("group-timeline", { fromDeviceId: ICH, anchors: MITGLIEDER }, {
        acknowledges: () => true,
        park: (t, ack) => gep.addGroupEventPending(t.roomId, t.deviceId, evt, ack),
        unpark: (t) => gep.removeGroupEventPending(t.roomId, gep.groupEventKey(evt)),
        send: async () => { if (gesendet >= 3) throw new Error("app beendet"); gesendet++; return true; },
        wake: () => {},
      });
    } catch { lebenslaufAbbruch = true; }
    const liegen = MITGLIEDER.filter((m) => gep.loadGroupEventPending(deriveRoomId(ICH, m)).some((q) => q.evt.action === "left")).length;
    ok(lebenslaufAbbruch && liegen === 16,
       `Kreis-Lebenslauf, Abbruch nach dem 3. Mitglied: das \`left\` liegt fuer ALLE 16 — auch die 3 erreichten warten auf ihre Quittung (${liegen})`);
    const mitKennung = gep.loadGroupEventPending(deriveRoomId(ICH, MITGLIEDER[0]))[0];
    ok(typeof mitKennung?._receipt?.ackId === "string" && !("_ob" in (mitKennung?.evt ?? {})),
       "…mit Kennung in den Marken — und das gespeicherte Ereignis selbst traegt keine");
  }
}

// ── Abschnitt 3: die Warteschlange wird trotzdem wieder leer ────────────────
//
// Die andere Richtung derselben Frage. Eine Sorte ohne Empfangs-Quittung
// braucht jemanden, der ihren Eintrag nach gelungenem Senden wieder wegnimmt —
// sonst ginge bei jedem Wiederverbinden alles noch einmal hinaus.
{
  frischerSpeicher();
  const geparkt = new Set();
  const entparkt = new Set();
  const bereichsDraht = {
    send: async () => true,
    park: (t) => { geparkt.add(t.deviceId); },
    unpark: (t) => { entparkt.add(t.deviceId); },
    wake: () => {},
  };
  await deliver("group-area", { fromDeviceId: ICH, anchors: MITGLIEDER.slice(0, 4) }, bereichsDraht);
  ok(geparkt.size === 4, `Kreis-Bereich: erst fuer alle 4 vorgemerkt (${geparkt.size})`);
  ok(entparkt.size === 4, `…und nach gelungenem Senden von der TUER wieder weggenommen (${entparkt.size})`);

  // Gegenprobe: bei einem Fehlschlag bleibt der Eintrag liegen — `unpark` ist
  // nicht einfach ein zweites `park`, das immer laeuft.
  const g2 = new Set(); const e2 = new Set();
  await deliver("group-area", { fromDeviceId: ICH, anchors: MITGLIEDER.slice(0, 4) }, {
    send: async (t) => t.deviceId !== MITGLIEDER[0],
    park: (t) => { g2.add(t.deviceId); },
    unpark: (t) => { e2.add(t.deviceId); },
    wake: () => {},
  });
  ok(g2.size === 4 && e2.size === 3 && !e2.has(MITGLIEDER[0]),
     `Gegenprobe: genau das nicht erreichte Mitglied behaelt seinen Eintrag (${e2.size} von ${g2.size} weggenommen)`);

  // Und das Ziel, das auf die Quittung wartet, bekommt KEIN `unpark` — dort
  // waere „gesendet" genau der Halb-Erfolg, den die Warteschlange abfangen soll.
  // 1758h: je Ziel. Zwei Mitglieder quittieren, zwei nicht (Fassung vor 1758) —
  // nur die zwei ohne Quittung traegt die Tuer nach dem Senden wieder aus.
  const e3 = new Set();
  const quittierend = new Set(MITGLIEDER.slice(0, 2));
  await deliver("group-message", { fromDeviceId: ICH, anchors: MITGLIEDER.slice(0, 4) }, {
    acknowledges: (t) => quittierend.has(t.deviceId),
    send: async () => true,
    park: () => {},
    unpark: (t) => { e3.add(t.deviceId); },
    wake: () => {},
  });
  ok(e3.size === 2 && [...e3].every((d) => !quittierend.has(d)),
     `Gegenprobe: der Kreis-CHAT raeumt auf den eigenen Sende-Erfolg hin NUR fuer die Mitglieder ohne Quittung (${e3.size} von 4, keines der quittierenden)`);

  // Dass JEDER der sechs Bereiche und die vier Momente-Wege ihr `unpark`
  // verdrahtet haben, steht am Quelltext: eine Zeile mit `park` und ohne
  // `unpark` waere spaltenrichtig und liesse ihre Warteschlange volllaufen.
  const hook = quelle("../src/app/hooks/use-calendar-sync-outbox.ts");
  const parks = (hook.match(/^\s*park: \(t(?:, ack)?\) => \{ add\w+Pending\(/gm) ?? []).length;
  const unparks = (hook.match(/^\s*unpark: \(t\) => \{ remove\w+Pending\(/gm) ?? []).length;
  ok(parks > 0 && parks === unparks,
     `jede Kreis-Warteschlange im Hook hat ihr Gegenstueck (${parks} park, ${unparks} unpark)`);

  // 1758h: DIE DREI AUFRUFER DER ZEILEN AUF `ack-if-acknowledged` geben beide
  // Griffe mit. Ohne `acknowledges` gilt jedes Ziel als „quittiert nicht" — dann
  // raeumte der eigene Sende-Erfolg auch gegenueber einem quittierenden Mitglied,
  // und der 1758b-Befund waere zurueck. Ohne `unpark` liefe die Warteschlange
  // gegenueber jeder alten Gegenseite voll. Der Uebersetzer faengt beides nicht:
  // beide Griffe sind optional. Geschnitten am Ende des Aufrufs, nicht auf feste
  // Zeichenzahl (M13-Lehre).
  const griffe = (datei, vonBis) => {
    const src = quelle(datei);
    const i = src.indexOf(vonBis[0]);
    if (i < 0) return "";
    const j = src.indexOf(vonBis[1], i);
    return j < 0 ? "" : src.slice(i, j);
  };
  const aufrufer = [
    ["App.tsx, Kreis-Text", "../src/app/App.tsx", ['deliver("group-message"', "\n      });"]],
    ["App.tsx, Kreis-Datei", "../src/app/App.tsx", ["const kreisQuittiert", "\n      });"]],
    ["message-fanout.ts, 1:1-Datei", "../src/app/lib/message-fanout.ts", ["export async function fanOutFile", 'deliver("file"']],
  ];
  for (const [name, datei, vonBis] of aufrufer) {
    const fenster = griffe(datei, vonBis);
    ok(/\backnowledges[:,]/.test(fenster) && /\bunpark:/.test(fenster),
       `${name}: gibt \`acknowledges\` UND \`unpark\` mit`);
  }
  ok(griffe("../src/app/App.tsx", ['deliver("group-erfunden"', "\n      });"]) === "",
     "Gegenprobe: ein Aufruf, den es nicht gibt, liefert kein Fenster — der Halt kann also rot werden");
}

// ── Abschnitt 4: die Quittung, die es bis 1758 gar nicht gab ────────────────
//
// Until 2373c this was a regex over the raw manager: it asked whether the text
// `ackWhenFiled(… 'message-ack')` stood in the branch. A `// ` in front of the
// echo kept that text and the section green, while no receipt went out any
// more and the sender's entries would never clear (measured 1352h).
//
// Now each receive branch is found through the TypeScript parser, its body is
// CUT out and DRIVEN with a recording `this`: every `this.<handler>Cb(…)` hands
// back a verdict token, and `this.ackWhenFiled(…)` is recorded. What is held
// is what the branch really does: it echoes the right id, on the handler's
// OWN verdict, over the right channel. A counter-probe per branch shows the
// drive reached the handler, and the `file` branch (no receipt of its own)
// shows the recorder does not see an echo everywhere.
const MGR = "src/app/lib/p2p-manager.ts";
const { ts: tsc, parse: parseSrc, findAll: alle, drive: fahreText, cut: schneide, code: ohneKommentare } =
  await import("./harness/source-reader.mjs");
const mgrSf = parseSrc(MGR);

/** The then-block of the receive branch whose condition reads exactly `cond` (spaces ignored). */
function zweigBlock(cond) {
  const norm = (s) => s.replace(/\s+/g, "");
  const hit = alle(mgrSf, (n) => tsc.isIfStatement(n) && norm(n.expression.getText()) === norm(cond) && tsc.isBlock(n.thenStatement))[0];
  return hit ? hit.thenStatement : null;
}

/**
 * Run `text` (a block, or a whole function) as a method of a recording
 * manager. `eigenes` pre-sets fields of `this` (buffers); every other
 * `this.x(…)` is recorded and returns a fresh verdict token.
 */
async function fahreAlsManager(text, scope, eigenes = {}, args = []) {
  const spur = [];
  const self = new Proxy(eigenes, {
    get(t, k) {
      if (k in t) return t[k];
      if (k === "ackWhenFiled") return (...a) => { spur.push({ ack: a }); };
      if (typeof k !== "string") return undefined;
      return (...a) => { const token = { urteilVon: k }; spur.push({ cb: k, args: a, token }); return token; };
    },
  });
  const fn = fahreText(text.startsWith("{") ? `async function () ${text}` : text, scope, { name: MGR }).value;
  await fn.apply(self, args);
  return spur;
}

/** The one echo of a run: `{ room, ids, onVerdict, via, handler }` — or null. */
function echoIn(spur) {
  const acks = spur.filter((e) => e.ack);
  if (acks.length !== 1) return null;
  const [room, ids, verdict, via] = acks[0].ack;
  const von = spur.find((e) => e.cb && e.token === verdict);
  return { room, ids: JSON.stringify(ids), onVerdict: !!von && /Cb$/.test(von.cb), via, handler: von?.cb };
}
{
  const R = "a:b";
  // group_msg — the circle text.
  {
    const block = zweigBlock("parsed._t === 'group_msg' && parsed.id && parsed.groupId");
    const spur = block ? await fahreAlsManager(block.getText(), { c: { roomId: R }, parsed: { _t: "group_msg", id: "m-1", groupId: "g-1", text: "hi" }, ts: "12:00" }) : [];
    ok(spur.some((e) => e.cb === "groupMessageCb"), "counter-probe: the driven `group_msg` branch hands the text to its handler");
    const e = echoIn(spur);
    ok(!!e && e.room === R && e.ids === JSON.stringify(["m-1"]) && e.onVerdict && e.via === "message-ack",
       `der Empfangs-Zweig von \`group_msg\` echot seine Quittung zurueck (${e ? `${e.ids} via ${e.via}, on ${e.handler ?? "no handler"}'s verdict` : "no single echo"})`);
  }
  // group_file_chunk — the buffered circle file, last chunk.
  {
    const block = zweigBlock("parsed._t === 'group_file_chunk'");
    const puffer = new Map([[`${R}|k-1`, { fileName: "a.jpg", fileMime: "image/jpeg", totalChunks: 1, chunks: [null], received: 0, roomId: R, groupId: "g-1" }]]);
    const spur = block ? await fahreAlsManager(block.getText(), { c: { roomId: R }, parsed: { _t: "group_file_chunk", chunkId: "k-1", idx: 0, data: "QQ==" } }, { groupFileBuffers: puffer }) : [];
    ok(spur.some((e) => e.cb === "groupMessageCb"), "counter-probe: the driven buffered circle-file branch hands the file to its handler");
    const e = echoIn(spur);
    ok(!!e && e.room === R && e.ids === JSON.stringify(["k-1"]) && e.onVerdict && e.via === "message-ack",
       `…und der gepufferte Kreis-Datei-Zweig ebenfalls (${e ? `${e.ids} via ${e.via}` : "no single echo"})`);
  }
  // The streaming way of the circle file lives in its own method.
  {
    const methode = schneide(MGR, "completeStreamingFile");
    const dateien = new Map([[`${R}|k-2`, { roomId: R, groupId: "g-1", fileName: "a.jpg", fileMime: "image/jpeg" }]]);
    const scope = { finishIncoming: async () => ({ size: 1 }), dropIncoming: async () => {} };
    const spur = methode.node ? await fahreAlsManager(methode.text, scope, { streamingFiles: dateien }, [{ roomId: R }, "k-2"]) : [];
    ok(spur.some((e) => e.cb === "groupMessageCb"), "counter-probe: the driven streaming way hands the circle file to its handler");
    const e = echoIn(spur);
    ok(!!e && e.room === R && e.ids === JSON.stringify(["k-2"]) && e.onVerdict && e.via === "message-ack",
       `…und der Strom-Weg der Kreis-Datei auch (der heute gefahrene) (${e ? `${e.ids} via ${e.via}` : "no single echo"})`);
  }

  // GEGENPROBE: a kind without a receipt of its own is driven the same way and
  // does NOT echo — and an invented kind has no branch at all.
  {
    const block = zweigBlock("parsed._t === 'file'");
    const spur = block ? await fahreAlsManager(block.getText(), { c: { roomId: R }, parsed: { _t: "file", fileName: "a.txt" }, ts: "12:00" }) : [];
    ok(spur.some((e) => e.cb === "messageCb") && !spur.some((e) => e.ack),
       "Gegenprobe: eine Sorte ohne eigene Quittung schlaegt NICHT an (driven, handler reached)");
  }
  ok(zweigBlock("parsed._t === 'group_erfunden'") === null,
     "Gegenprobe: eine erfundene Sorte wird gar nicht erst gefunden");

  // Und der Flush glaubt nicht mehr dem eigenen Sende-Erfolg. Der Satz, den der
  // Code selbst trug („Gruppen-Fanout behaelt ‚gesendet = raus'"), ist weg —
  // gemessen wird aber nicht sein Fehlen, sondern die Zeile, die ihn ersetzt.
  // (2373c: read without comments, so a line that is only commented in or out
  // does not count.)
  const flush = ohneKommentare("src/app/hooks/use-p2p-handlers.ts");
  ok(/deliveredGroup/.test(flush),
     "Vorbedingung: der Kreis-Zweig des Flushs ist unter diesem Namen auffindbar");
  ok(!/removePendingMessages\(roomId, deliveredGroup/.test(flush),
     "der Flush raeumt den Kreis-Eintrag NICHT mehr auf den eigenen Sende-Erfolg hin");
  const kreisFlush = flush.slice(flush.indexOf("const groupOk = await resendFromQueue"));
  ok(/if \(!groupOk\) \{ unmarkPacketSent/.test(kreisFlush.slice(0, 2000)),
     "…und drosselt statt zu raeumen, wie der 1:1-Zweig daneben");
}

// ── Abschnitt 5: der Haken sagt das EIGENE Geraet ───────────────────────────
//
// Ein Kreis-Text an fuenf Mitglieder hat fuenf Eintraege. „Von mir weg" heisst:
// keiner mehr. Nicht „einer hat sie" — das waere eine Aussage ueber ein fremdes
// Geraet (**P9**), und aus ihr liesse sich „drei von fuenf" ablesen.
{
  frischerSpeicher();
  const fuenf = MITGLIEDER.slice(0, 5);
  for (const m of fuenf) savePendingMessage(deriveRoomId(ICH, m), "m-2", "Hallo", GRUPPE);

  ok(isGroupMessageQueued(GRUPPE, "m-2"), "Vorbedingung: die Sendung liegt bei mir");
  for (let i = 0; i < 4; i++) {
    removePendingMessages(deriveRoomId(ICH, fuenf[i]), ["m-2"]);
    ok(isGroupMessageQueued(GRUPPE, "m-2"),
       `nach ${i + 1} von 5 Quittungen liegt sie immer noch bei mir`);
  }
  removePendingMessages(deriveRoomId(ICH, fuenf[4]), ["m-2"]);
  ok(!isGroupMessageQueued(GRUPPE, "m-2"), "erst nach der fuenften ist sie von mir weg");

  // Gegenprobe: eine andere Gruppe mit derselben msgId zaehlt nicht mit — sonst
  // haenge der Haken an einer Kennung statt an einer Sendung.
  savePendingMessage(deriveRoomId(ICH, fuenf[0]), "m-2", "Hallo", "group-andere");
  ok(!isGroupMessageQueued(GRUPPE, "m-2"),
     "Gegenprobe: ein Eintrag derselben msgId in einer ANDEREN Gruppe zaehlt nicht mit");
  ok(isGroupMessageQueued("group-andere", "m-2"),
     "…und wird unter seiner eigenen Gruppe sehr wohl gefunden");

  // Und der entfernte Eintrag bringt seine Gruppe mit — ohne ihn wuesste die
  // Quittung gar nicht, welchen Verlauf sie umstellen soll.
  const weg = removePendingMessages(deriveRoomId(ICH, fuenf[0]), ["m-2"]);
  ok(weg.length === 1 && weg[0].groupId === "group-andere",
     `der entfernte Eintrag sagt, wozu er gehoerte (${weg[0]?.groupId})`);
}

// ── Abschnitt 6: Bereiche und Moment warten auf die Quittung (1758l) ─────────
//
// Die sieben Warteschlangen fuehren je Eintrag Kennung, Zaehler und Frist
// (`circle-receipts.ts`), der gemeinsame Nachsende-Lauf entscheidet je Ziel.
{
  frischerSpeicher();
  const cr = await import("../src/app/lib/circle-receipts.ts");
  const pin = { ...(await import("../src/app/lib/pinboard.ts")), ...(await import("../src/app/lib/circle-receipt-queues.ts")) };
  const mom = await import("../src/app/lib/moments.ts");
  const R = deriveRoomId(ICH, MITGLIEDER[0]);
  const eintrag = (id, updatedAt = "2026-09-17T10:00:00.000Z") =>
    ({ id, groupId: GRUPPE, authorDeviceId: ICH, authorName: "Ich", text: "t", createdAt: updatedAt, updatedAt });

  // (1) Vorgemerkt mit der Kennung der Tuer — und ohne, wenn das Ziel nicht quittiert.
  pin.addPinboardPending(R, eintrag("p-1"), "ob-1");
  pin.addPinboardPending(R, eintrag("p-2"), null);
  const liegt = pin.loadPinboardPending(R);
  ok(cr.receiptOf(liegt.find((e) => e.id === "p-1")).ackId === "ob-1" && !cr.receiptOf(liegt.find((e) => e.id === "p-2")).ackId,
     "Bereich: die Warteschlange traegt die Kennung der Tuer — und keine, wo das Ziel nicht quittiert");
  ok(typeof cr.receiptOf(liegt[0]).triesUntil === "number", "…und eine Frist ab dem Vormerken");

  // (2) Der gemeinsame Lauf: quittierendes Mitglied -> nichts geraeumt, Paket traegt `_ob`, Zaehler +1.
  const gesendet = [];
  await cr.flushReceiptQueue({
    roomId: R, ops: pin.pinboardReceipts, peerAcknowledges: true, items: pin.loadPinboardPending(R),
    send: async (item, ob) => { gesendet.push({ id: item.id, ob, marks: "_receipt" in item }); return true; },
    clearOnSendOk: (item) => pin.removePinboardPending(R, item.id, item.updatedAt),
  });
  const nachLauf = pin.loadPinboardPending(R);
  ok(gesendet.find((g) => g.id === "p-1")?.ob === "ob-1" && nachLauf.some((e) => e.id === "p-1"),
     "Nachsenden an ein quittierendes Mitglied: mit Kennung hinaus, der Eintrag BLEIBT bis zur Quittung");
  ok(!nachLauf.some((e) => e.id === "p-2"),
     "…ein Eintrag ohne Kennung (altes Mitglied oder aus der Zeit vor 1758l) raeumt der Sende-Erfolg");
  ok(gesendet.every((g) => g.marks === false), "…und die Marken gehen nie mit aufs Kabel");
  ok(cr.receiptOf(nachLauf.find((e) => e.id === "p-1")).attempts === 1, "…der Zaehler unquittierter Durchlaeufe steht auf 1");

  // (3) Die Quittung raeumt — ueber die Kennung, nicht ueber den Eintrag.
  ok(pin.pinboardReceipts.removeByAckIds(R, ["ob-fremd"]) === 0 && pin.loadPinboardPending(R).length === 1,
     "Gegenprobe: eine fremde Kennung raeumt nichts");
  ok(pin.pinboardReceipts.removeByAckIds(R, ["ob-1"]) === 1 && pin.loadPinboardPending(R).length === 0,
     "die Quittung auf `ob-1` raeumt genau diesen Eintrag");

  // (4) Der Deckel beendet das Versuchen, er wirft nichts weg.
  pin.addPinboardPending(R, eintrag("p-3"), "ob-3");
  for (let i = 0; i < 8; i++) {
    await cr.flushReceiptQueue({
      roomId: R, ops: pin.pinboardReceipts, peerAcknowledges: true, items: pin.loadPinboardPending(R),
      send: async () => true, clearOnSendOk: () => {},
    });
  }
  const gedeckelt = pin.loadPinboardPending(R).find((e) => e.id === "p-3");
  ok(!!gedeckelt && cr.receiptOf(gedeckelt).triesUntil <= Date.now(),
     "nach acht unquittierten Durchlaeufen endet das Versuchen — der Eintrag bleibt liegen (P16)");
  let nochmalGesendet = 0;
  await cr.flushReceiptQueue({
    roomId: R, ops: pin.pinboardReceipts, peerAcknowledges: true, items: pin.loadPinboardPending(R),
    send: async () => { nochmalGesendet++; return true; }, clearOnSendOk: () => {},
  });
  ok(nochmalGesendet === 0, "…und danach geht er nicht mehr hinaus");

  // (5) Gegenueber einem NICHT quittierenden Mitglied raeumt der Sende-Erfolg auch
  //     einen Eintrag MIT Kennung (das Mitglied ist inzwischen auf alter Fassung).
  frischerSpeicher();
  pin.addPinboardPending(R, eintrag("p-4"), "ob-4");
  let obAlt = "unberuehrt";
  await cr.flushReceiptQueue({
    roomId: R, ops: pin.pinboardReceipts, peerAcknowledges: false, items: pin.loadPinboardPending(R),
    send: async (_i, ob) => { obAlt = ob; return true; },
    clearOnSendOk: (item) => pin.removePinboardPending(R, item.id, item.updatedAt),
  });
  ok(obAlt === null && pin.loadPinboardPending(R).length === 0,
     "altes Mitglied: ohne Kennung hinaus und vom Sende-Erfolg geraeumt");

  // (6) Ein Eintrag aus der Zeit vor 1758l bekommt seine Frist beim ersten Lauf (S15).
  frischerSpeicher();
  localStorage.setItem("aregoland_pinboard_pending_" + R, JSON.stringify([eintrag("p-alt")]));
  pin.pinboardReceipts.ensureDeadlines(R);
  ok(typeof cr.receiptOf(pin.loadPinboardPending(R)[0]).triesUntil === "number",
     "ein Bestands-Eintrag ohne Marken bekommt seine Frist, bevor der Lauf ihn ansieht");

  // (7) Moment-Rueckzug: der Post ist nur dann „nie hinausgegangen", wenn er keine Kennung traegt.
  frischerSpeicher();
  const post = { kind: "post", momentId: "mo-1", moment: { id: "mo-1" } };
  const rueckzug = { kind: "revoke", momentId: "mo-1", msg: { _t: "moment_revoke", momentId: "mo-1", authorDeviceId: ICH, deletedAt: "x" } };
  mom.addMomentPending(R, post, "ob-post");
  mom.addMomentPending(R, rueckzug, "ob-rev");
  const nachRueckzug = mom.loadMomentPending(R);
  ok(nachRueckzug.length === 1 && nachRueckzug[0].kind === "revoke",
     "Post mit Kennung (vielleicht schon angekommen): der Rueckzug BLEIBT und geht hinaus, der Post faellt");
  frischerSpeicher();
  mom.addMomentPending(R, post, null);
  mom.addMomentPending(R, rueckzug, "ob-rev");
  ok(mom.loadMomentPending(R).length === 0,
     "Gegenprobe: Post ohne Kennung lag, weil er nie hinausging — dann entfaellt der Rueckzug mit ihm");

  // (8) The echo in all ten receive branches. Until 2373c a regex over the raw
  //     text of each branch: a `// ` or an `if (false)` in front of the echo
  //     kept its wording and the check green (measured 1352h). Now each branch
  //     `if (msg.t === '<kind>') { … }` is cut out and DRIVEN with a real packet
  //     through the recording manager of section 4: it must echo the packet's
  //     `_ob` as 'door-ack', on its handler's own verdict.
  const tuerEcho = async (t, extra = {}, eigenes = {}) => {
    const block = zweigBlock(`msg.t === '${t}'`);
    if (!block) return { gefunden: false, handler: false, echo: false, spur: [] };
    const paket = { _t: t, _ob: `ob-${t}`, ...extra };
    const spur = await fahreAlsManager(block.getText(), { c: { roomId: R }, msg: { t }, text: JSON.stringify(paket) }, eigenes);
    const e = echoIn(spur);
    return {
      gefunden: true,
      handler: spur.some((x) => x.cb && /Cb$/.test(x.cb)),
      echo: !!e && e.room === R && e.ids === JSON.stringify([paket._ob]) && e.onVerdict && e.via === "door-ack",
      spur,
    };
  };
  const zweige = ["moment_revoke", "moment_react", "moment_comment", "pinboard_post", "bring_list_post", "poll_post",
    "timetable_plan", "cost_item", "budget_item", "group_event"]; // 1758m: der Lebenslauf
  const ohneEcho = [];
  const ohneHandler = [];
  for (const t of zweige) {
    const r = await tuerEcho(t, t === "group_event" ? { groupId: GRUPPE } : {});
    if (!r.handler) ohneHandler.push(t);
    if (!r.echo) ohneEcho.push(t);
  }
  ok(ohneHandler.length === 0, `counter-probe: each of the ten driven branches hands its packet to its handler (without: ${ohneHandler.join(", ") || "none"})`);
  ok(ohneEcho.length === 0, `zehn Zweige (Bereiche, Momente, Lebenslauf) echoen die Kennung der Tuer, erst auf das Urteil des Handlers (ohne: ${ohneEcho.join(", ") || "keiner"})`);
  // The moment post: without media at once; with media only after the last
  // chunk — the id travels in the buffer the start branch fills.
  const puffer = new Map();
  const sofort = await tuerEcho("moment_start", { momentId: "mo-0", moment: { id: "mo-0" }, totalChunks: 0 }, { momentBuffers: new Map() });
  const kopf = await tuerEcho("moment_start", { momentId: "mo-1", moment: { id: "mo-1" }, totalChunks: 1 }, { momentBuffers: puffer });
  const stueckBlock = zweigBlock("msg.t === 'moment_chunk'");
  const stueck = stueckBlock
    ? await fahreAlsManager(stueckBlock.getText(), { c: { roomId: R }, msg: { t: "moment_chunk" }, text: JSON.stringify({ _t: "moment_chunk", momentId: "mo-1", idx: 0, data: "QQ==" }) }, { momentBuffers: puffer })
    : [];
  const stueckEcho = echoIn(stueck);
  ok(sofort.echo && kopf.gefunden && !kopf.spur.some((x) => x.ack)
     && !!stueckEcho && stueckEcho.ids === JSON.stringify(["ob-moment_start"]) && stueckEcho.onVerdict && stueckEcho.via === "door-ack",
     "…und der Moment-Post quittiert ohne Medien sofort, mit Medien erst nach dem letzten Stueck (driven)");
  const einkauf = await tuerEcho("shopping_list_post");
  ok(einkauf.handler && !einkauf.spur.some((x) => x.ack),
     "Gegenprobe: die Einkaufsliste (andere Zeile) schlaegt nicht an (driven, handler reached)");

  // (9) The receipt reaches the circle queues. Until 2373c a regex over the
  //     raw hook text; now the `manager.onPacketAck` callback is cut out and
  //     DRIVEN with the file's own `removeCirclePendingByAckIds` over a real
  //     pinboard entry: the receipt for its id must clear it, a foreign id
  //     must not (counter-probe).
  frischerSpeicher();
  const HOOK = "src/app/hooks/use-p2p-handlers.ts";
  const { cut: schneideAus, importsFor } = await import("./harness/source-reader.mjs");
  const ackCb = schneideAus(HOOK, { callArg: "manager.onPacketAck" });
  const ackEcht = await importsFor(HOOK, ["removeCirclePendingByAckIds"]);
  pin.addPinboardPending(R, eintrag("p-ack"), "ob-ack");
  const onAck = ackCb.node ? fahreText(ackCb.text, ackEcht, { name: HOOK }).value : null;
  try { onAck?.(R, ["ob-fremd"]); } catch (err) { console.error(err); }
  const nachFremd = pin.loadPinboardPending(R).length;
  try { onAck?.(R, ["ob-ack"]); } catch (err) { console.error(err); }
  ok(!!onAck && nachFremd === 1, "counter-probe: the driven `pkt_ack` handler leaves the entry for a foreign id");
  ok(!!onAck && pin.loadPinboardPending(R).length === 0, "`pkt_ack` raeumt die Kreis-Warteschlangen (driven)");
  const sammel = await import("../src/app/lib/circle-receipt-queues.ts");
  ok(sammel.CIRCLE_RECEIPT_QUEUES.length === 8
     && sammel.CIRCLE_RECEIPT_QUEUES.filter((q) => q.kind === "group-area").length === 6
     && sammel.CIRCLE_RECEIPT_QUEUES.filter((q) => q.kind === "group-moment").length === 1
     && sammel.CIRCLE_RECEIPT_QUEUES.filter((q) => q.kind === "group-timeline").length === 1,
     `…ueber eine Sammelstelle mit allen acht (sechs Bereiche, Moment, Lebenslauf) (${sammel.CIRCLE_RECEIPT_QUEUES.length})`);
}

console.log(failed ? `\n${failed} Fehler` : "\nAlle Pruefungen gruen");
process.exit(failed ? 1 : 0);
