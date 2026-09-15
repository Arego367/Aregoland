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
//  D) DASS DIE QUITTUNG WIRKLICH EXISTIERT (Abschnitt 4). Die Kreis-Zeile auf
//     `clearedBy: "ack"` zu stellen, waere ohne einen Empfangs-Zweig, der etwas
//     zurueckechot, eine Warteschlange, die nie leer wird — gemessen 1758a:
//     `group_msg` echote gar nichts. Quelltext-Halt, kein Draht.
//
//  E) DASS DER HAKEN DAS EIGENE GERAET MEINT (Abschnitt 5). Ein Kreis-Text an
//     fuenf Mitglieder hat fuenf Eintraege. Der Haken springt erst um, wenn
//     KEINER mehr liegt — nicht bei der ersten Quittung. Sonst waere er eine
//     Aussage ueber ein fremdes Geraet (**P9**).
//
// WAS DIESER LAUF NICHT DECKT — benannt statt verschwiegen:
//
//  * KEIN DRAHT. Alles hier ist Speicher- und Modul-Ebene. Dass wirklich etwas
//    beim zweiten Geraet ankommt, ist hier nicht gefahren; dass der Empfaenger
//    die Quittung zurueckechot, steht als Quelltext-Halt in Abschnitt 4 und
//    nicht als gefahrene Runde.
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

const { deliver, DELIVERY_RULES } = await import("../src/app/lib/delivery-pipeline.ts");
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
function kreisDraht(msgId, text, { abbruchNach = Infinity, sendResult = true } = {}) {
  const spur = [];
  let gesendet = 0;
  return {
    spur,
    get gesendet() { return gesendet; },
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
  //     jeder, die quittiert.
  for (const k of KREIS) {
    const d = DELIVERY_RULES[k].durability;
    ok(d.parkAt === "before-send" || d.parkAt === "before-send-if-acked",
       `${k}: vorgemerkt vor dem Senden (${d.parkAt})`);
  }

  // (3) DIE BEZIEHUNG: der Kreis-Chat traegt Feld fuer Feld die Haltbarkeits-Form
  //     des 1:1-Chats. Nicht „dieselbe Zeile" — Weckruf und Toepfe duerfen
  //     abweichen —, sondern dieselbe Antwort auf „wann vorgemerkt" und „was
  //     raeumt".
  const paare = [["message", "group-message"], ["file", "group-file"]];
  for (const [eins, kreis] of paare) {
    const a = DELIVERY_RULES[eins].durability;
    const b = DELIVERY_RULES[kreis].durability;
    ok(a.parkAt === b.parkAt && a.clearedBy === b.clearedBy,
       `${kreis} traegt die Haltbarkeits-Form von ${eins} (${b.parkAt}/${b.clearedBy})`);
  }

  // (4) UND DIE GEGENPROBE, dass dieser Vergleich Unterschiede ueberhaupt sieht:
  //     die drei uebrigen Kreis-Zeilen sind NICHT mitgekommen, was `clearedBy`
  //     angeht — fuer sie gibt es keine Empfangs-Quittung (Restflaeche in Card
  //     0.57). Ohne diesen Halt hiesse die Gleichheit oben vielleicht nur, dass
  //     inzwischen alle Zeilen dasselbe sagen.
  for (const k of ["group-timeline", "group-area", "group-moment"]) {
    ok(DELIVERY_RULES[k].durability.clearedBy === "own-send-ok",
       `Gegenprobe: ${k} raeumt weiter auf den eigenen Sende-Erfolg hin`);
  }
  ok(DELIVERY_RULES["group-message"].durability.clearedBy === "ack",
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

  // Und der Kreis-Lebenslauf faehrt nicht durch die Tuer — sein Vormerken vorab
  // steht darum als Quelltext-Halt da. Geschnitten am naechsten Aufruf, nicht
  // auf feste Zeichenzahl (M13-Lehre aus `termin-haltbarkeit.smoke.mjs`).
  const app = quelle("../src/app/App.tsx");
  const fanout = app.slice(app.indexOf('openDirectFanout("group-timeline"'));
  const bisSenden = fanout.slice(0, fanout.indexOf("manager.sendGroupEvent"));
  ok(/addGroupEventPending\(/.test(bisSenden),
     "Kreis-Lebenslauf: vorgemerkt, BEVOR `sendGroupEvent` auffaechert");
  ok(!/addGroupEventPending\(/.test(app.slice(app.indexOf('openDirectFanout("group-call"'))),
     "Gegenprobe: das Klingeln merkt nichts vor — das Muster passt nicht auf jeden Fanout");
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

  // Und die Zeile, die auf die Quittung wartet, bekommt KEIN `unpark` — dort
  // waere „gesendet" genau der Halb-Erfolg, den die Warteschlange abfangen soll.
  const e3 = new Set();
  await deliver("group-message", { fromDeviceId: ICH, anchors: MITGLIEDER.slice(0, 4) }, {
    send: async () => true,
    park: () => {},
    unpark: (t) => { e3.add(t.deviceId); },
    wake: () => {},
  });
  ok(e3.size === 0,
     `Gegenprobe: der Kreis-CHAT raeumt nichts auf den eigenen Sende-Erfolg hin (${e3.size})`);

  // Dass JEDER der sechs Bereiche und die vier Momente-Wege ihr `unpark`
  // verdrahtet haben, steht am Quelltext: eine Zeile mit `park` und ohne
  // `unpark` waere spaltenrichtig und liesse ihre Warteschlange volllaufen.
  const hook = quelle("../src/app/hooks/use-calendar-sync-outbox.ts");
  const parks = (hook.match(/^\s*park: \(t\) => \{ add\w+Pending\(/gm) ?? []).length;
  const unparks = (hook.match(/^\s*unpark: \(t\) => \{ remove\w+Pending\(/gm) ?? []).length;
  ok(parks > 0 && parks === unparks,
     `jede Kreis-Warteschlange im Hook hat ihr Gegenstueck (${parks} park, ${unparks} unpark)`);
}

// ── Abschnitt 4: die Quittung, die es bis 1758 gar nicht gab ────────────────
//
// Quelltext-Halt. Am Fenster bis zum NAECHSTEN Zweig geschnitten, nicht auf eine
// feste Zeichenzahl: ein zu weites Fenster reicht in den Nachbar-Zweig hinein
// und haelt sich an dessen Echo gruen (M13-Lehre).
{
  const mgr = quelle("../src/app/lib/p2p-manager.ts");
  const zweig = (start) => {
    const i = mgr.indexOf(start);
    if (i < 0) return "";
    const rest = mgr.slice(i + start.length);
    const j = rest.indexOf("} else if (parsed._t ===");
    return j < 0 ? rest : rest.slice(0, j);
  };
  // 1844: Die Quittung steht nicht mehr als nackter Rahmen im Zweig, sondern
  // hinter der EINEN Tuer `ackWhenFiled(… , 'message-ack')` — sie geht nur
  // hinaus, wenn der Empfangs-Handler das Paket wirklich abgelegt hat. Der Halt
  // fragt darum nach der Tuer: ein Zweig, der wieder blind quittierte (roher
  // `sendDeliveryAck`-Aufruf), faellt hier durch.
  const quittiert = (fenster) => /ackWhenFiled\([^)]*'message-ack'\)/.test(fenster);
  ok(quittiert(zweig("parsed._t === 'group_msg'")),
     "der Empfangs-Zweig von `group_msg` echot seine Quittung zurueck");
  // Mit der oeffnenden Klammer gesucht: `parsed._t === 'group_file_chunk'` steht
  // weiter oben schon einmal in der Strom-Weiche (`file_chunk || group_file_chunk`),
  // und ein Fenster ab DORT enthielte nie ein Echo — der Halt waere fuer immer rot
  // und zeigte auf die falsche Stelle.
  ok(quittiert(zweig("parsed._t === 'group_file_chunk') {")),
     "…und der gepufferte Kreis-Datei-Zweig ebenfalls");

  // Der Strom-Weg der Kreis-Datei liegt in einer eigenen Funktion.
  const strom = mgr.slice(mgr.indexOf("private async completeStreamingFile"));
  const gruppenAst = strom.slice(strom.indexOf("if (entry.groupId)"), strom.indexOf("const handled = this.messageCb"));
  ok(quittiert(gruppenAst),
     "…und der Strom-Weg der Kreis-Datei auch (der heute gefahrene)");

  // GEGENPROBE, dass dieses Muster nicht auf alles passt: ein Steuerpaket ohne
  // Quittung schlaegt nicht an, und eine erfundene Sorte wird gar nicht gefunden.
  ok(!quittiert(zweig("parsed._t === 'file'")),
     "Gegenprobe: eine Sorte ohne eigene Quittung schlaegt NICHT an");
  ok(zweig("parsed._t === 'group_erfunden'") === "",
     "Gegenprobe: eine erfundene Sorte wird gar nicht erst gefunden");

  // Und der Flush glaubt nicht mehr dem eigenen Sende-Erfolg. Der Satz, den der
  // Code selbst trug („Gruppen-Fanout behaelt ‚gesendet = raus'"), ist weg —
  // gemessen wird aber nicht sein Fehlen, sondern die Zeile, die ihn ersetzt.
  const flush = quelle("../src/app/hooks/use-p2p-handlers.ts");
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

console.log(failed ? `\n${failed} Fehler` : "\nAlle Pruefungen gruen");
process.exit(failed ? 1 : 0);
