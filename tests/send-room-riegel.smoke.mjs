// Riegel: WOHER ein Sende-Ausweis kommt (Deckblatt 1661 Schritt E, als Wert
// seit Deckblatt 1825 Schritt P, Card 0.57 und 0.68).
//
// DIE ZUSICHERUNG. Die Sende-Wege des P2PManager, die zu einer Zeile der
// Zustell-Tabelle gehoeren, senden nur mit einem Ausweis aus dem Register von
// `send-room.ts` — was der Manager damit tut, haelt
// `send-room-ausweis.smoke.mjs` am echten Manager. Dieser Lauf haelt die andere
// Haelfte: wer einen Ausweis bekommt und wie lange er gilt.
//
//  1. DREI HERKUENFTE, JEDE GENAU EINMAL — zur Laufzeit, nicht per Suchmuster.
//     Die Tuer holt `door`, die Nachsende-Tuer `resend` beim Laden; ein zweites
//     Holen wirft. `before-door` (erstes Senden eines Aufgaben-Kommentars, bis
//     1851) haelt `use-calendar-sync-outbox.ts`; hier, wo die Datei nicht
//     geladen ist, wird an ihr gemessen, dass auch sie nur einmal zu haben ist.
//  2. DER AUSWEIS IST EIN WERT. Ein String, eine Kopie, ein gespeicherter und
//     zurueckgelesener Eintrag, ein Objekt, das genauso aussieht, oder eine
//     Behauptung ueber einen generischen Helfer sind keiner.
//  3. ER GILT, SO LANGE SEINE HERKUNFT ES SAGT: die Nachsende-Tuer zieht ihn nach
//     dem Rueckruf ein, `deliver` am Ende der Zustellung, `before-door` nach
//     einem Senden, der Live-Fanout bei `close()`.
//  3b. DIE REINE FRAGE GIBT KEINEN AUSWEIS. `deliveryTargetsFor` beantwortet
//     „wer bekommt das" — bis 1825y stellte sie dabei Ausweise aus, die nie
//     eingezogen wurden, und ein Nachsende-Weg konnte sich im Moment des
//     Nachsendens einen holen und ohne Meldung senden (Befund des Pruefers,
//     1825y). Ausgestellt wird seitdem in `deliver` und im Live-Fanout, und
//     der nimmt nur die zwei Sorten an, die ohne die Tuer fanout-en.
//  4. STATISCH, als Fruehwarnung und Anker: `claimSendRoomIssuer` steht in genau
//     den drei Dateien, jede mit ihrer Herkunft; kein Namensraum-Import von
//     `send-room`; ein Cast auf den Typ nur in `send-room.ts`.
//
// GEMESSEN gegen 50866bcb plus Umbau (A…) und gegen dd17198c plus Umbau (Y…),
// je 3 Laeufe. Hier heil GRUEN; Gate-Maschine (Node 22.23.2, eigene Buehne)
// heil 3/3 GRUEN, A4 3/3 ROT und Y1 3/3 ROT.
//
//   A4  das Register nimmt jedes Objekt mit roomId    3/3 rot  „kein Ausweis: eine Kopie …"
//   A4b das Register nimmt Strings                    3/3 rot  „kein Ausweis: der Raum-String"
//   A5  die Nachsende-Tuer zieht nicht ein            3/3 rot  „nach dem Rueckruf ist er eingezogen …"
//   A6  deliver zieht nicht ein                       3/3 rot  „nach deliver ist er eingezogen …"
//   A7  eine Herkunft ist mehrfach holbar             3/3 rot  „„door" ist nach dem Laden der Tuer vergeben …"
//   A8  before-door gilt mehrfach                     3/3 rot  „…und fuer kein zweites"
//   A9  ein vierter Holer, umbenannt importiert       3/3 rot  „einen Aussteller holen nur …"
//   A10 ein Namensraum-Import von send-room           3/3 rot  „kein Namensraum-Import …"
//   Y1  die reine Frage stellt wieder Ausweise aus    3/3 rot  „…gibt keinen Ausweis heraus"
//   Y2  der Live-Fanout zieht bei close() nicht ein   3/3 rot  „nach `close()` ist er eingezogen"
//   Y3  der Live-Fanout nimmt jede Sorte an           3/3 rot  „eine Sorte mit Warteschlange hat keinen …"
//   K2  die Tuer stellt alles als „message" aus       3/3 rot  „sein Ausweis wird angenommen …"
//   K1/K5 die Sorte wird nicht geprueft               3/3 rot  „…und traegt keinen Kreis-Bereich hinaus"
//   G1  Pruefung, Aussteller, Parameter umbenannt     0/3 rot  GRUEN GEBLIEBEN, wie es sein muss
//   G2  Griff, Melder, Vorlage-Frage umbenannt        0/3 rot  ebenso (1825y/z)
//
// A4 und A4b stehen am selben Pruef-Satz, aber an VERSCHIEDENEN Formen (Kopie
// gegen String) — je ein Mutant verletzt je eine Haelfte der Pruefung.
//
// Laeuft als:  npx tsx tests/send-room-riegel.smoke.mjs

import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { warnPoint } from "./gate-warn-point.mjs";
// 2457f: points that read source text or this machine report through warnPoint — they warn, they do not stop the gate (A28).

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

let failed = 0;
const ok = (cond, msg) => { if (!cond) { console.error("FAIL:", msg); failed++; } else console.log("ok:", msg); };
const wirft = (fn) => { try { fn(); return false; } catch { return true; } };

// ── 4. Statisch: wer holt einen Aussteller ──────────────────────────────────
//
// MIT `readFileSync`, NICHT mit einer baumweiten Suche: ein NUL-Byte macht eine
// `.ts`-Datei fuer ripgrep zur Binaerdatei (Card 0.56).
function alleQuellen(dir, out = []) {
  for (const e of readdirSync(dir)) {
    const p = join(dir, e);
    if (statSync(p).isDirectory()) { if (e !== "node_modules") alleQuellen(p, out); }
    else if (/\.(ts|tsx)$/.test(e)) out.push(p);
  }
  return out;
}
const quellen = alleQuellen("src");
warnPoint(quellen.length > 500, `Vorbedingung: der Baum wird wirklich durchgegangen (${quellen.length} Dateien)`);
warnPoint(quellen.some((p) => p.endsWith("lib/send-room.ts")), "Gegenprobe: die gesuchte Datei ist in der Menge");
const inhalt = new Map(quellen.map((p) => [p, readFileSync(p, "utf8")]));
// Kommentare zeilenweise weg (Developer.md: ein Block-Muster frisst Globs in
// Zeichenketten) — die Begruendungen nennen die Namen, um die es geht.
const code = (p) => inhalt.get(p).split("\n").filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join("\n");

const HOLER = new Map([
  ["src/app/lib/delivery-pipeline.ts", "door"],
  ["src/app/lib/delivery-resend.ts", "resend"],
  ["src/app/hooks/use-calendar-sync-outbox.ts", "before-door"],
]);
const nennen = quellen.filter((p) => !p.endsWith("lib/send-room.ts") && /\bclaimSendRoomIssuer\b/.test(code(p)));
warnPoint(nennen.length >= 3, `Vorbedingung: das Muster findet die Holer ueberhaupt (${nennen.length})`);
const fremdeHoler = nennen.filter((p) => !HOLER.has(p));
warnPoint(fremdeHoler.length === 0, `einen Aussteller holen nur Tuer, Nachsende-Tuer und das erste Kommentar-Senden${fremdeHoler.length ? " — NEU: " + fremdeHoler.join(", ") : ""}`);
for (const [p, herkunft] of HOLER) {
  const rufe = [...code(p).matchAll(/claimSendRoomIssuer\(\s*(["'])([\w-]+)\1\s*\)/g)].map((m) => m[2]);
  warnPoint(rufe.length === 1 && rufe[0] === herkunft, `${p.split("/").pop()} holt genau „${herkunft}" (${rufe.join(", ") || "nichts"})`);
}
const namensraum = quellen.filter((p) => /import\s*\*\s*as\s+\w+\s+from\s+["'][^"']*send-room["']/.test(code(p)));
warnPoint(namensraum.length === 0, `kein Namensraum-Import von send-room — dort waere ein Aufruf nicht mehr zu sehen${namensraum.length ? " — " + namensraum.join(", ") : ""}`);
const casts = quellen.filter((p) => !p.endsWith("lib/send-room.ts") && /\bas (unknown as )?SendRoom\b|<SendRoom>\s*\w/.test(code(p)));
warnPoint(casts.length === 0, `kein Cast auf den Ausweis-Typ ausserhalb von send-room.ts — er waere zur Laufzeit ohnehin keiner${casts.length ? " — " + casts.join(", ") : ""}`);

// ── 1. Jede Herkunft genau einmal ───────────────────────────────────────────
const sr = await import("../src/app/lib/send-room.ts");
const tuer = await import("../src/app/lib/delivery-pipeline.ts");
const { resendFromQueue } = await import("../src/app/lib/delivery-resend.ts");
const { deriveRoomId } = await import("../src/app/auth/share.ts");
const { admitSendRoom, claimSendRoomIssuer, sendRoomRejections } = sr;

ok(wirft(() => claimSendRoomIssuer("door")), "„door“ ist nach dem Laden der Tuer vergeben — ein zweites Holen wirft");
ok(wirft(() => claimSendRoomIssuer("resend")), "„resend“ ist nach dem Laden der Nachsende-Tuer vergeben");
ok(wirft(() => claimSendRoomIssuer("hintertuer")), "eine erfundene Herkunft gibt es nicht");
const vorDerTuer = claimSendRoomIssuer("before-door");
ok(wirft(() => claimSendRoomIssuer("before-door")), "„before-door“ ebenso nur einmal (hier geholt, weil die Hook-Datei nicht geladen ist)");

// ── 2./3. Der Ausweis ist ein Wert, und er gilt, solange seine Herkunft es sagt
const ICH = "geraet-ich-00000000000000";
const PEER = "geraet-peer-0000000000000";
const RAUM = deriveRoomId(ICH, PEER);
// Die reine Frage: Auskunft ohne Erlaubnis (1825y).
const [auskunft] = tuer.deliveryTargetsFor("group-timeline", { fromDeviceId: ICH, anchors: [PEER] });
ok(!!auskunft && auskunft.roomId === RAUM, `Vorbedingung: die Frage liefert ein Ziel mit dem Paar-Raum (${auskunft?.roomId})`);
ok(!("room" in auskunft), "die reine Frage `deliveryTargetsFor` gibt keinen Ausweis heraus");
ok(admitSendRoom(auskunft.room, "probe", ["group-timeline"]) === null, "…und was sie liefert, oeffnet keinen Sende-Weg");

// Der Live-Fanout: stellt aus, gilt bis `close()`.
// 1758m: nur noch das Klingeln hat einen Live-Fanout; der Lebenslauf geht durch die Tuer.
ok((() => { try { tuer.openDirectFanout("group-timeline", { fromDeviceId: ICH, anchors: [PEER] }); return false; } catch { return true; } })(),
   "der Lebenslauf bekommt keinen Live-Fanout mehr — er geht durch die Tuer");
const fanout = tuer.openDirectFanout("group-call", { fromDeviceId: ICH, anchors: [PEER] });
const ziel = fanout.targets[0];
ok(!!ziel && ziel.roomId === RAUM, "der Live-Fanout liefert dasselbe Ziel — mit Ausweis");
ok(admitSendRoom(ziel.room, "probe", ["group-call"]) === RAUM, "sein Ausweis wird angenommen und nennt seinen Raum");
ok(admitSendRoom(ziel.room, "probe", ["group-call"]) === RAUM, "…und gilt weiter, solange der Fanout offen ist (das Klingeln wiederholt sich)");
const zweiter = tuer.openDirectFanout("group-call", { fromDeviceId: ICH, anchors: [PEER] });
const zielZwei = zweiter.targets[0];
ok(!!zielZwei && admitSendRoom(zielZwei.room, "probe", ["group-call"]) === RAUM, "Vorbedingung: auch der zweite Fanout stellt einen gueltigen aus");
zweiter.close();
ok(admitSendRoom(zielZwei.room, "probe", ["group-call"]) === null, "nach `close()` ist er eingezogen");
ok(admitSendRoom(ziel.room, "probe", ["group-call"]) === RAUM, "…und der andere Fanout bleibt davon unberuehrt");
// DIE SORTE GEHOERT ZUM AUSWEIS (1825ai): ein Klingel-Ausweis traegt keinen
// Poll hinaus. Gemessen hat der Pruefer genau das: ein Nachsende-Weg machte
// einen Live-Fanout der erlaubten Sorte `group-call` auf und benutzte dessen
// Ausweise fuer etwas anderes — es ging hinaus, und die Karte nannte die
// falsche Zeile (1825ag).
const klingel = tuer.openDirectFanout("group-call", { fromDeviceId: ICH, anchors: [PEER] });
ok(admitSendRoom(klingel.targets[0].room, "probe", ["group-call"]) === RAUM, "Vorbedingung: der Klingel-Ausweis gilt fuer sein Klingeln");
ok(admitSendRoom(klingel.targets[0].room, "probe", ["group-area"]) === null, "…und traegt keinen Kreis-Bereich hinaus");
ok(admitSendRoom(klingel.targets[0].room, "probe", ["message", "file"]) === null, "…und keine Nachricht und keine Datei");
ok(sr.sendRoomKind(klingel.targets[0].room) === "group-call", "die Sorte steht auf dem Ausweis");
ok(sr.sendRoomKind("nur ein String") === null, "Gegenprobe: was kein Ausweis ist, hat auch keine Sorte");
klingel.close();

ok(wirft(() => tuer.openDirectFanout("message", { fromDeviceId: ICH, anchors: [PEER] })),
   "eine Sorte mit Warteschlange hat keinen Live-Fanout — der Ausgang wirft");
ok(wirft(() => tuer.openDirectFanout("task", { fromDeviceId: ICH, anchors: [PEER] })), "…dasselbe fuer die Aufgabe");

const vorher = sendRoomRejections();
const lade = (x) => x; // der generische Helfer `<T>(x: unknown) => x as T` — zur Laufzeit ist er nur das
const formen = [
  ["der Raum-String", RAUM],
  ["der String ueber einen generischen Helfer (M6)", lade(RAUM)],
  ["eine Kopie (`{ ...ausweis }`)", { ...ziel.room }],
  ["ein Objekt, das genauso aussieht", Object.freeze({ roomId: RAUM })],
  ["der gespeicherte und zurueckgelesene Ausweis (M7)", JSON.parse(JSON.stringify({ roomId: ziel.room })).roomId],
  ["undefined", undefined],
];
for (const [name, wert] of formen) ok(admitSendRoom(wert, "probe", ["group-timeline"]) === null, `kein Ausweis: ${name}`);
ok(sendRoomRejections() - vorher === formen.length, `jede Abweisung ist gezaehlt (${sendRoomRejections() - vorher} von ${formen.length})`);

// Die Nachsende-Tuer: gueltig WAEHREND des Rueckrufs, eingezogen danach.
let aufgehoben = null;
let drinnen = null;
await resendFromQueue({ kind: "message", roomId: RAUM, receipt: "m-1", unackedBefore: 0, via: "queue" }, async (raum) => {
  aufgehoben = raum;
  drinnen = admitSendRoom(raum, "probe", ["message"]);
  return true;
});
ok(drinnen === RAUM, "im Rueckruf der Nachsende-Tuer ist der Ausweis gueltig");
ok(admitSendRoom(aufgehoben, "probe", ["message"]) === null, "nach dem Rueckruf ist er eingezogen — aufgehoben taugt er nicht fuer ein spaeteres Nachsenden");
// Auch wenn der Rueckruf wirft: eingezogen wird trotzdem.
let wurfRaum = null;
try {
  await resendFromQueue({ kind: "message", roomId: RAUM, receipt: "m-2", unackedBefore: 0, via: "queue" }, async (raum) => { wurfRaum = raum; throw new Error("kaputt"); });
} catch { /* gewollt */ }
ok(wurfRaum !== null && admitSendRoom(wurfRaum, "probe", ["message"]) === null, "wirft der Rueckruf, ist der Ausweis trotzdem eingezogen");

// `deliver`: gueltig WAEHREND der Zustellung, eingezogen danach.
let ausDeliver = null;
let imSenden = null;
await tuer.deliver("group-timeline", { fromDeviceId: ICH, anchors: [PEER] }, {
  send: async (t) => { ausDeliver = t.room; imSenden = admitSendRoom(t.room, "probe", ["group-timeline"]); return true; },
});
ok(imSenden === RAUM, "waehrend deliver sendet, ist der Ausweis gueltig");
ok(admitSendRoom(ausDeliver, "probe", ["group-timeline"]) === null, "nach deliver ist er eingezogen — ein aufgehobenes Ziel sendet nichts mehr");

// `before-door`: genau ein Senden.
const einmal = vorDerTuer.issue(RAUM, "message");
ok(admitSendRoom(einmal, "probe", ["message"]) === RAUM, "der Einmal-Ausweis gilt fuer das erste Senden");
ok(admitSendRoom(einmal, "probe", ["message"]) === null, "…und fuer kein zweites");

// Ein Aussteller zieht nur eigene Ausweise ein.
const fremderEinzug = claimSendRoomIssuer; // nur fuer die Lesbarkeit der Zeile darunter
void fremderEinzug;
vorDerTuer.revoke(ziel.room);
ok(admitSendRoom(ziel.room, "probe", ["group-call"]) === RAUM, "ein Aussteller kann keinen fremden Ausweis einziehen");

// Zurueckgeben macht die Herkunft wieder holbar, laesst Ausgestelltes aber gelten
// (Entwicklungs-Server: ein neu geladenes Modul holt sie wieder).
const nochEiner = vorDerTuer.issue(RAUM, "message");
vorDerTuer.release();
ok(wirft(() => vorDerTuer.issue(RAUM, "message")), "ein zurueckgegebener Aussteller stellt nichts mehr aus");
ok(admitSendRoom(nochEiner, "probe", ["message"]) === RAUM, "was er vorher ausgestellt hat, gilt weiter");
const wieder = claimSendRoomIssuer("before-door");
ok(!!wieder && wirft(() => claimSendRoomIssuer("before-door")), "danach ist die Herkunft einmal holbar — und wieder nur einmal");

console.log(failed ? `\n${failed} Fehler` : "\nAlle Pruefungen gruen");
process.exit(failed ? 1 : 0);
