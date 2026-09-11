// Der Sende-Raum: was der Uebersetzer NICHT haelt (Deckblatt 1661, Schritt E).
//
// DIESER LAUF IST NICHT DER RIEGEL. Der Riegel ist tsc: die Sende-Wege des
// P2PManager, die zu einer Zeile in DELIVERY_RULES gehoeren, nehmen keinen
// `string` mehr, sondern `SendRoom` — und den gibt es nur aus der Zustell-Tuer.
// Das ist gemessen und steht im Kopf von `src/app/lib/send-room.ts`; ein Lauf
// kann es nicht besser belegen als der Uebersetzer selbst.
//
// WAS ER STATTDESSEN TUT: er bewacht die EINE Stelle, die der Uebersetzer
// bewusst offen laesst. Es gibt zwei Quellen fuer die Marke — die Tuer, und
// `sendRoomForReplay` fuers Nachliefern. Die zweite ist ein NAME, kein Riegel:
// wer sie auf einen frisch abgeleiteten Raum anwendet, kommt durch und hat dabei
// behauptet, es sei eine Wiederholung. Genau dafuer ist dieser Lauf da.
//
//  1. `sendRoomForReplay` steht nur in NACHLIEFER-Dateien — seit 1825d genau
//     EINER: der Nachsende-Tuer (`delivery-resend.ts`), die jede Wiederholung
//     an die Diagnose meldet. Kommt eine zweite Datei dazu, wird das hier rot —
//     nicht weil zwei falsch waere, sondern weil dann jemand hinsehen soll, OB
//     es wirklich eine Wiederholung ist, und warum sie an der Meldung vorbei
//     will. Gemessen (1825d, Mutant R1 im Kopf von `delivery-diag.smoke.mjs`):
//     der Termin-Flush mintet seinen Raum wieder selbst -> hier 3/3 ROT.
//     Das ist eine Ausnahme-Liste, keine Vollstaendigkeits-Liste: sie muss nicht
//     alles nennen, um richtig zu sein, sie soll nur nicht wachsen.
//  2. Die Marke kostet zur Laufzeit nichts. Waere sie ein Wert statt eines Typs,
//     muesste sie durch jede Warteschlange und jeden Neustart mitreisen — dann
//     waere sie kein Riegel mehr, sondern eine Datenstruktur, die verlorengehen
//     kann. Gemessen, nicht behauptet: derselbe String, gleiche Identitaet.
//  3. Ein roher `as SendRoom`-Cast ist die andere Umgehung. Erlaubt sind genau
//     zwei: die Tuer selbst und der Nachliefer-Erzeuger.
//
// WAS ER NICHT KANN: er sagt nichts darueber, ob ein Aufruf INNERHALB einer
// erlaubten Datei wirklich eine Wiederholung ist. Das koennte nur eine
// Bauform belegen, in der die Warteschlangen-Module der einzige Erzeuger sind
// — sie haben heute keinen Beweis, dass ihr Eintrag aus einem `park` stammt.
//
// WIE VERLAESSLICH — gemessen, nicht geschaetzt.
//
//   hier, Node v22.22.1:       heil 3 von 3 GRUEN  ·  S1 3 von 3 ROT
//   auf der Gate-Maschine,
//   Node v22.23.2 (einzeln):   heil 3 von 3 GRUEN  ·  S1 3 von 3 ROT
//
// JEDER MUTANT MIT DEM HALT, AN DEM ER STIRBT (1562at):
//
//   S1 ein Feature ausserhalb der Nachliefer-Wege mintet sich einen Raum
//                -> ROT 3/3, „sendRoomForReplay steht nur in Nachliefer-Dateien"
//   S2 ein roher `as SendRoom` in einem fremden Modul
//                -> ROT 3/3, „kein roher `as SendRoom` ausserhalb der Tuer"
//   S3 der Nachliefer-Erzeuger baut den Raum um
//                -> ROT 3/3, „der markierte Raum IST der rohe String"
//   S4 ein toter Eintrag kommt in die Ausnahme-Liste (zusaetzlich, nicht statt)
//                -> ROT 3/3, „Gegenprobe: kein toter Eintrag in der Ausnahme-Liste"
//   S5 der Erzeuger wird DURCHGEHEND umbenannt (Quelle und Lauf)
//                -> GRUEN GEBLIEBEN 3/3
//
// S4 MUSSTE ZWEIMAL GEBAUT WERDEN, und das gehoert dazu: der erste Anlauf
// ERSETZTE einen lebenden Eintrag durch einen toten. Er wurde rot — aber am
// falschen Halt, naemlich am Ausnahme-Halt darueber, weil die echte Datei dadurch
// fremd wurde. Zwei Mutanten am selben Halt sagen nichts ueber den dahinter
// (1562at), also HINZUGEFUEGT statt ersetzt.
//
// S5 WIRD GESETZT, UM ZU SEHEN, DASS ER NICHT ROT WIRD: dieser Lauf haengt an
// einem NAMEN (`sendRoomForReplay`) — das ist unvermeidlich, denn der Name IST
// hier die Zusicherung. Er darf aber nicht an der SCHREIBWEISE haengen: wer den
// Erzeuger durchgehend umbenennt, aendert nichts an der Sache und soll den Lauf
// nicht rot machen (1575c).
//
// Die drei „Vorbedingung"-Halte haben keinen eigenen Mutanten. Sie sind die
// ANKER der Abwesenheits-Pruefungen darunter — ohne sie hiesse jedes „0 Treffer"
// auch dann alles gut, wenn nur nichts durchsucht wurde (1375). Rot zu bekommen
// waeren sie nur, indem man den Baum leert oder die Marke ganz ausbaut; das
// Zweite ist als tsc-Mutant T3 gemessen und steht im Kopf von `send-room.ts`.
//
// Laeuft als:  npx tsx tests/send-room-riegel.smoke.mjs

import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

let failed = 0;
const ok = (cond, msg) => { if (!cond) { console.error("FAIL:", msg); failed++; } else console.log("ok:", msg); };

// ── Alle Quelldateien einsammeln ────────────────────────────────────────────
//
// MIT `readFileSync`, NICHT mit einer baumweiten Suche. Ein einziges NUL-Byte
// macht eine `.ts`-Datei fuer ripgrep zur Binaerdatei — sie faellt dann ganz aus
// der Trefferliste oder wird nur halb durchsucht, ohne dass es auffaellt
// (Card 0.56, gemessen an `spaces-domain.ts`). Ein Riegel, der genau die Datei
// uebersieht, in der jemand vorbeigeht, waere schlimmer als keiner.
function alleQuellen(dir, out = []) {
  for (const e of readdirSync(dir)) {
    const p = join(dir, e);
    if (statSync(p).isDirectory()) { if (e !== "node_modules") alleQuellen(p, out); }
    else if (/\.(ts|tsx)$/.test(e)) out.push(p);
  }
  return out;
}
const quellen = alleQuellen("src");
ok(quellen.length > 500, `Vorbedingung: der Baum wird wirklich durchgegangen (${quellen.length} Dateien)`);
// Gegenprobe, dass das Einsammeln auch findet, was es finden soll — sonst hiesse
// jedes "0 Treffer" unten nur, dass gar nichts durchsucht wurde.
ok(quellen.some((p) => p.endsWith("lib/send-room.ts")), "Gegenprobe: die gesuchte Datei ist in der Menge");

const inhalt = new Map(quellen.map((p) => [p, readFileSync(p, "utf8")]));

// ── 1. Die Ausnahme-Liste ───────────────────────────────────────────────────
//
// Nachliefern heisst: der Raum kommt aus einer Warteschlange oder aus der
// Anfrage eines Peers, die Ziel-Entscheidung ist also schon gefallen.
const NACHLIEFERER = new Set([
  // SEIT 1825d NUR NOCH EINE: die Nachsende-Tuer. Warteschlangen-Flush
  // (`use-p2p-handlers.ts`, `task-invitations.ts`, `calendar-invitations.ts`)
  // und die Delta-Rebuilder bekommen den markierten Raum dort im Rueckruf, und
  // sie meldet jedes Nachsenden an die Diagnose. Bis dahin standen hier jene
  // drei Dateien selbst — und ihr Nachsenden ging an der Diagnose vorbei.
  // DAS IST DER HALT AUS 1825d: ein Nachsende-Weg, der den Raum wieder selbst
  // mintet, statt durch die Nachsende-Tuer zu gehen, wird hier rot.
  "src/app/lib/delivery-resend.ts",
]);

const rufer = quellen.filter((p) => /\bsendRoomForReplay\s*\(/.test(inhalt.get(p)) && !p.endsWith("lib/send-room.ts"));
ok(rufer.length > 0, `Vorbedingung: der Nachliefer-Erzeuger wird ueberhaupt gerufen (${rufer.length} Dateien)`);
const fremd = rufer.filter((p) => !NACHLIEFERER.has(p));
ok(fremd.length === 0,
   `sendRoomForReplay steht nur in Nachliefer-Dateien${fremd.length ? " — NEU: " + fremd.join(", ") : ""}`);
// Und die Gegenprobe zur Liste selbst: sie darf nicht Namen enthalten, die es
// nicht mehr gibt — sonst waechst sie still zu und deckt irgendwann alles ab.
const tot = [...NACHLIEFERER].filter((p) => !inhalt.has(p));
ok(tot.length === 0, `Gegenprobe: kein toter Eintrag in der Ausnahme-Liste${tot.length ? " — " + tot.join(", ") : ""}`);

// ── 3. Rohe Casts ───────────────────────────────────────────────────────────
const casts = quellen.filter((p) => /\bas SendRoom\b/.test(inhalt.get(p)));
const ERLAUBTE_CASTS = new Set([
  "src/app/lib/delivery-pipeline.ts",  // die Tuer setzt die Marke
  "src/app/lib/send-room.ts",          // der Nachliefer-Erzeuger
]);
const fremdeCasts = casts.filter((p) => !ERLAUBTE_CASTS.has(p));
ok(casts.length > 0, `Vorbedingung: das Cast-Muster findet ueberhaupt etwas (${casts.length})`);
ok(fremdeCasts.length === 0,
   `kein roher \`as SendRoom\` ausserhalb der Tuer${fremdeCasts.length ? " — NEU: " + fremdeCasts.join(", ") : ""}`);

// ── 2. Die Marke kostet zur Laufzeit nichts ─────────────────────────────────
const { sendRoomForReplay } = await import("../src/app/lib/send-room.ts");
const roh = "geraet-a:geraet-b";
const markiert = sendRoomForReplay(roh);
ok(markiert === roh, "der markierte Raum IST der rohe String (kein Wert, kein Umbau)");
ok(typeof markiert === "string", "…und bleibt ein String");
// Die Gegenprobe: haette der Erzeuger etwas UMGEBAUT, waere die Identitaet weg.
// Ohne sie hiesse die Gleichheit oben vielleicht nur, dass beide leer sind.
ok(roh.length > 0 && markiert.length === roh.length, "Gegenprobe: es wird wirklich etwas verglichen");

console.log(failed ? `\n${failed} Fehler` : "\nAlle Pruefungen gruen");
process.exit(failed ? 1 : 0);
