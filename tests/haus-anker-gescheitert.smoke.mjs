// Aufgabe 1525 Schritt B — Der Gründer-Anker scheitert, und der Gründer erfährt es.
//
// DER BEFUND (aus 1273, gemessen in 1267: 20 fremde Kennungen in 64 ms besetzt,
// keine abgelehnt): Das Anlegen eines Hauses rief
// `initSpaceSubscription(...).catch(() => {})`. Der Anker ist der EINE Aufruf,
// mit dem der Server festhält, wem ein Haus gehört — auch ein Haus, das nie im
// Verzeichnis steht. Scheiterte er, war der Fehlschlag geschluckt: das Haus
// stand fertig auf dem Schirm, während es auf dem Server keinem oder jemand
// anderem gehörte. Der Bestohlene merkte nichts.
//
// Das ist ein **P16**-Fall (was nicht wirklich abgelegt wurde, gilt als nicht
// geschehen — es bleibt liegen und wird weiter versucht) und ein **P14**-Fall
// (ein „geht nicht" ohne Grund ist keine Antwort; der Grund sagt dazu, wer ihn
// auflösen kann — der Mensch oder wir).
//
// Was hier festgenagelt wird, in drei Blöcken:
//
//   1) JEDER Ausgang wird unterschieden und abgelegt. Vorher war jeder
//      Fehlschlag `null` — „Netz weg", „gehört einem anderen" und „zu jung"
//      fielen auf denselben Wert, und beide Aufrufstellen lasen ihn als „nichts
//      Neues vom Server". Ohne diese Trennung kann **P14** nicht erfüllt sein:
//      wer nicht weiß, WARUM es nicht ging, kann auch nicht sagen, wer es
//      auflöst.
//   2) Der Hinweis ist ein ZUSTAND, kein Ereignis. `firstAt` bleibt stehen,
//      `attempts` zählt weiter (der Beleg, dass wirklich weiter versucht wird),
//      der Grund wird überschrieben, wenn sich die Lage ändert, und ein
//      gelungener Anker räumt ihn weg — aber auch nur dann.
//   3) Der Hinweis überlebt das Haus nicht. Er lässt sich mit Absicht nicht
//      wegtippen; für ein geräumtes Haus geht der Anker aber nie mehr durch.
//      Ohne das Aufräumen im Räum-Weg stünde ein Haus für immer in der Liste,
//      das es nicht mehr gibt, ohne jeden Weg, es loszuwerden.
//
// Der Sonderfall, der dieselbe Bruchart ein zweites Mal enthält (Block 1,
// letzter Punkt): Auf einem VOLLEN Gerät nimmt der Speicher den Eintrag nicht
// an — `writeLocal` legt ihn aufs Nachhol-Brett und meldet `false`. Wer den Topf
// direkt am `localStorage` läse statt über `readLocal`, bekäme genau dann
// „nichts offen" zurück: der Hinweis, der sagen soll, dass etwas nicht
// durchging, verschwände still, weil etwas nicht durchging. Genau der Bruch,
// den dieses Deckblatt schließt — darum steht er als eigener Punkt drin.
//
// GEMESSEN vor dem Eintragen ins Deploy-Gate (nicht geschätzt):
//   * 30 Läufe gegen den heilen Stand -> 30x grün (30 Prüfpunkte), 0x
//     falsch-rot. Laufzeit 4,1 s im Leerlauf, bis 9,9 s unter Last (parallel
//     lief der Rest der Gate-Phase) — fast alles davon ist der `tsx`-Start und
//     das Laden von `spaces-api.ts`, nicht die Messung selbst. Kein Browser,
//     kein Netz, kein Server: ein localStorage-Ersatz mit echtem Kontingent und
//     ein programmierbares `fetch`. Der Schlüssel wird mit `crypto.subtle` echt
//     erzeugt und echt unterschrieben — `signData` liegt im Weg des Aufrufs, und
//     ein Wurf dort fiele in denselben `catch` wie ein Netzfehler und zöge JEDEN
//     Grund auf `nicht_erreichbar`. Dann stünde die Grund-Trennung scheinbar
//     grün da, ohne je geprüft worden zu sein; darum steht die Vorbedingung als
//     eigener Prüfpunkt oben. Eigenbau statt Fremd-Abhängigkeit (**P2**).
//   * Gegen kaputte Stände: 14 Mutanten, jeder einzeln zurückgedreht, jeder mit
//     Beleg dass er wirklich im Baum stand, jeder 3 von 3 Läufen rot mit
//     gleicher Zahl, danach wieder hergestellt und die Datei byte-gleich:
//       - `catch` gibt wieder stumm auf (kein `noteSpaceAnchorFailure`)  2 rot
//       - `!res.ok` legt nichts ab, gibt nur zurück                      9 rot
//       - Erfolg prüft den genannten Gründer nicht                       1 rot
//       - 403-Rest wieder auf `fremd` statt `abgelehnt`                  2 rot
//       - 403 `fsk_zu_niedrig` nicht mehr erkannt                        1 rot
//       - `anchorReason` wirft alle 401 auf `abgelehnt`                  1 rot
//       - Erfolg räumt den Hinweis nicht weg                             1 rot
//       - nicht-Objekt-Antwort gilt wieder als Erfolg                    1 rot
//       - `firstAt` wird bei jedem Versuch neu gesetzt                   1 rot
//       - `attempts` zählt nicht hoch                                    2 rot
//       - der Topf hält nur EINEN Eintrag                                5 rot
//       - `read()` liest wieder direkt am `localStorage`                 1 rot
//       - `clearSpaceAnchorFailure` aus `space-purge.ts` entfernt        1 rot
//       - `melden()` schweigt (die Anzeige erfährt nichts)               2 rot
//     Kein toter Mutant: jeder der vierzehn hat mindestens einen Punkt bewegt.
//   * Und grün geblieben, wo es soll: ein Erfolg auf ein Haus, das nie einen
//     Fehlschlag hatte, meldet keinen Eintrag; ein Aufräumen ohne Eintrag meldet
//     nichts; und ein 200 ohne `gruender_id` (Alt-Server) gilt weiter als
//     Erfolg — kein falsch-rot durch die neue Prüfung.
//
// WAS DIESER LAUF NICHT MISST — ausdrücklich, damit niemand mehr hineinliest,
// als dasteht: Er lädt `space-anchor-failure.ts`, `spaces-api.ts`,
// `local-store.ts` und `space-purge.ts`. Die ANZEIGE-Hälfte fasst er nicht an.
// Nicht gemessen sind darum: die Karte im Haus und das Zeichen in der Liste,
// die Gründer-Schranke an beiden, `RETRY_HELPS` (welcher Grund einen Knopf
// bekommt), die fünf Wiederhol-Anlässe in `SpacesScreen` (Anlegen, Mount,
// Öffnen, Takt, Knopf) und die Klinke gegen Gleichlauf. Wer eine davon
// entfernt, bleibt hier grün. Was dieser Lauf festnagelt, ist der TOPF und der
// EINE Aufruf: dass ein Fehlschlag entsteht, mit dem richtigen Grund, liegen
// bleibt und nur bei echtem Erfolg oder beim Räumen verschwindet.
//
// Lauf:  npx tsx tests/haus-anker-gescheitert.smoke.mjs

let failed = 0;
const ok = (label, cond) => {
  console.log((cond ? "✓ " : "✗ ") + label);
  if (!cond) failed++;
};

// ── Browser-Ersatz ──────────────────────────────────────────────────────────
// localStorage mit echtem Kontingent, wie im 1445er-Test: `setItem` wirft,
// sobald der Gesamt-Inhalt die Grenze reißt. Ein ÜBERSCHREIBEN gibt den alten
// Wert frei (`others` lässt den geschriebenen Schlüssel aus) — ohne das träfe
// der Voller-Speicher-Punkt unten ins Leere.
let quotaLimit = Infinity;
function makeLocalStorage() {
  const t = {};
  return new Proxy(t, {
    get(_, k) {
      if (k === "getItem") return (key) => (key in t ? t[key] : null);
      if (k === "setItem") return (key, v) => {
        const others = Object.keys(t).reduce((s, kk) => (kk === key ? s : s + kk.length + t[kk].length), 0);
        if (others + key.length + String(v).length > quotaLimit) {
          const err = new Error("quota");
          err.name = "QuotaExceededError";
          err.code = 22;
          throw err;
        }
        t[key] = String(v);
      };
      if (k === "removeItem") return (key) => { delete t[key]; };
      if (k === "clear") return () => { for (const kk of Object.keys(t)) delete t[kk]; };
      if (k === "key") return (i) => Object.keys(t)[i] ?? null;
      if (k === "length") return Object.keys(t).length;
      // Anything else goes red, not empty — a missing method answered
      // `undefined` once and hid a whole sweep (2118).
      throw new Error(`localStorage stand-in has no ${String(k)}`);
    },
  });
}
globalThis.localStorage = makeLocalStorage();

// Ein `window`, das Ereignisse WIRKLICH ausliefert — die Anzeige hängt am Abo
// (`subscribeSpaceAnchorFailures`). Ein Stummel würde den Melde-Punkt unten
// still grün lassen.
const hoerer = {};
globalThis.window = {
  addEventListener(typ, fn) { (hoerer[typ] ??= []).push(fn); },
  removeEventListener(typ, fn) { hoerer[typ] = (hoerer[typ] ?? []).filter(f => f !== fn); },
  dispatchEvent(ev) { for (const fn of hoerer[ev.type] ?? []) fn(ev); return true; },
  location: { origin: "http://test.invalid", hostname: "test.invalid" },
};
globalThis.Event = class { constructor(type) { this.type = type; } };
globalThis.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init?.detail; } };

// Programmierbares `fetch`: der nächste Aufruf liefert, was hier hinterlegt ist.
let naechsteAntwort = null;
let fetchWirft = false;
let fetchAufrufe = 0;
globalThis.fetch = async () => {
  fetchAufrufe++;
  if (fetchWirft) throw new Error("network down");
  const { status, body } = naechsteAntwort;
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => {
      if (body === "__unlesbar__") throw new Error("invalid json");
      return body;
    },
  };
};
const antwortet = (status, body) => { naechsteAntwort = { status, body }; fetchWirft = false; };
const netzWeg = () => { fetchWirft = true; };

const anchor = await import("../src/app/lib/space-anchor-failure.ts");
const api = await import("../src/app/lib/spaces-api.ts");
const store = await import("../src/app/lib/local-store.ts");

// Ein echter Schlüssel: `signData` liegt im Weg und wirft bei einem kaputten
// Schlüssel — der Wurf fiele in denselben `catch` wie ein Netzfehler und zöge
// JEDEN Grund auf `nicht_erreichbar`. Dann wäre die Grund-Trennung unten
// scheinbar grün, ohne je geprüft worden zu sein.
const paar = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
const AUTH = {
  signingKey: { privateKeyJwk: await crypto.subtle.exportKey("jwk", paar.privateKey) },
  publicKeyJwk: await crypto.subtle.exportKey("jwk", paar.publicKey),
};
const GRUENDER = "device-gruender";

const zuruecksetzen = () => {
  localStorage.clear();
  quotaLimit = Infinity;
  store.resetLocalWriteState();
};

// Gegenprobe auf den Aufbau selbst: Geht der Schlüssel-Weg überhaupt? Ein
// stiller Wurf in `signData` würde alles unten auf `nicht_erreichbar` ziehen und
// die halbe Messung wertlos machen, ohne dass ein Punkt rot wird.
zuruecksetzen();
antwortet(200, { paid_until: null, auto_renew: false, pay_status: "trial" });
{
  const vorher = fetchAufrufe;
  const r = await api.initSpaceSubscription("space-probe", GRUENDER, AUTH);
  ok("Aufbau: der Aufruf kommt bis zum `fetch` (Unterschrift trägt)", r.ok === true && fetchAufrufe === vorher + 1);
}

// ── Block 1: Jeder Ausgang wird unterschieden und abgelegt ───────────────────
console.log("\n── 1. Der Fehlschlag wird abgelegt statt geschluckt (P16/P14) ──");

const faelle = [
  // [Beschriftung, Status, Body, erwarteter Grund]
  ["403 `nicht der Gründer` → `fremd` (der Server sagt es ausdrücklich)", 403, { error: "nicht der Gründer" }, "fremd"],
  // Die Gegenrichtung, und sie ist die wichtigere: `fremd` ist der einzige
  // Grund OHNE Knopf und der einzige, der einen Diebstahl behauptet. Er darf
  // nur stehen, wo der Server ihn sagt — nicht als Rest-Topf für jedes 403
  // (Zwischenserver, künftiger Riegel, Antwort ohne lesbaren Körper).
  ["403 ohne Kürzel → `abgelehnt`, NICHT `fremd` (nichts geraten, **A17**)", 403, {}, "abgelehnt"],
  ["403 mit fremdem Kürzel → `abgelehnt`, NICHT `fremd`", 403, { error: "irgendwas_neues" }, "abgelehnt"],
  ["403 `fsk_zu_niedrig` → `zu_jung` (der Mensch holt seine Stufe)", 403, { error: "fsk_zu_niedrig" }, "zu_jung"],
  ["401 `timestamp_skew` → `uhr_falsch` (der Mensch stellt die Uhr)", 401, { error: "timestamp_skew" }, "uhr_falsch"],
  ["401 sonst → `abgelehnt` (nichts, was der Mensch stellen könnte)", 401, { error: "bad_signature" }, "abgelehnt"],
  ["400 → `abgelehnt`", 400, { error: "malformed" }, "abgelehnt"],
  ["500 → `nicht_erreichbar` (geht von selbst vorbei)", 500, {}, "nicht_erreichbar"],
];

for (const [label, status, body, erwartet] of faelle) {
  zuruecksetzen();
  antwortet(status, body);
  const r = await api.initSpaceSubscription("space-a", GRUENDER, AUTH, "Mein Haus");
  const abgelegt = anchor.loadSpaceAnchorFailure("space-a");
  // BEIDES messen: was zurückkommt UND was liegen bleibt. Der Rückgabewert
  // allein wäre ein Ergebnis-Test — die Anzeige hängt am abgelegten Eintrag,
  // und der könnte fehlen, während die Rückgabe stimmt.
  ok(label, r.ok === false && r.reason === erwartet && abgelegt?.reason === erwartet);
}

// 2942bb: on a renewal (the house already carries its AL-H id) a „too young"
// is never „deine Altersstufe reicht nicht" — that text tells the founder his
// registered house was never registered. The server renews his own house at
// any level; an older server's 403 is a plain refusal.
zuruecksetzen();
antwortet(403, { error: "fsk_zu_niedrig" });
{
  const r = await api.initSpaceSubscription("space-a", GRUENDER, AUTH, "Mein Haus", { anchoredBefore: true });
  ok("403 `fsk_zu_niedrig` bei der ERNEUERUNG → `abgelehnt`, nie `zu_jung` (2942bb)",
    r.ok === false && r.reason === "abgelehnt" && anchor.loadSpaceAnchorFailure("space-a")?.reason === "abgelehnt");
}

zuruecksetzen();
netzWeg();
{
  const r = await api.initSpaceSubscription("space-a", GRUENDER, AUTH, "Mein Haus");
  ok("Netz weg → `nicht_erreichbar`, und der Fehlschlag liegt (kein stummes `catch`)",
    r.ok === false && r.reason === "nicht_erreichbar" && anchor.loadSpaceAnchorFailure("space-a")?.reason === "nicht_erreichbar");
}

zuruecksetzen();
antwortet(200, { paid_until: null, auto_renew: true, pay_status: "trial" });
{
  const r = await api.initSpaceSubscription("space-a", GRUENDER, AUTH, "Mein Haus");
  ok("Erfolg → `ok:true` mit Server-Stand, kein Eintrag",
    r.ok === true && r.state?.pay_status === "trial" && anchor.loadSpaceAnchorFailure("space-a") === null);
}

// Der zweite Weg zur selben Aussage: die Antwort NENNT den Gründer. Ohne diese
// Prüfung hinge alles am 403 des Servers — fällt der zurück, käme ein `ok:true`
// und der Hinweis verschwände, während das Haus einem anderen gehört.
zuruecksetzen();
antwortet(200, { gruender_id: "jemand-anderes", paid_until: null, auto_renew: false, pay_status: "trial" });
{
  const r = await api.initSpaceSubscription("space-a", GRUENDER, AUTH, "Mein Haus");
  ok("200, das einen ANDEREN Gründer nennt → `fremd` (kein Verlass auf den 403 allein)",
    r.ok === false && r.reason === "fremd" && anchor.loadSpaceAnchorFailure("space-a")?.reason === "fremd");
}

zuruecksetzen();
antwortet(200, { gruender_id: GRUENDER, paid_until: null, auto_renew: false, pay_status: "trial" });
{
  const r = await api.initSpaceSubscription("space-a", GRUENDER, AUTH, "Mein Haus");
  ok("200 mit dem EIGENEN Gründer → Erfolg (kein falsch-rot durch die neue Prüfung)", r.ok === true);
}

zuruecksetzen();
antwortet(200, { paid_until: null, auto_renew: false, pay_status: "trial" });
{
  // Alt-Server ohne das Feld: es bleibt beim bisherigen Verhalten, statt in
  // einen erfundenen `fremd`-Alarm zu laufen (**A17**).
  const r = await api.initSpaceSubscription("space-a", GRUENDER, AUTH, "Mein Haus");
  ok("200 ganz OHNE `gruender_id` → Erfolg, kein geratener Alarm", r.ok === true);
}

// Der sichere Zustand bleibt stehen, nicht der freiere (**P16**). Ein `null` vom
// Server hatte vorher denselben Ausgang wie ein gelungener Anker.
for (const [label, body] of [["`null`", null], ["eine Zahl", 7], ["unlesbar", "__unlesbar__"]]) {
  zuruecksetzen();
  antwortet(200, body);
  const r = await api.initSpaceSubscription("space-a", GRUENDER, AUTH, "Mein Haus");
  ok(`200 mit ${label} ist kein Anker → Fehlschlag statt Erfolg`,
    r.ok === false && anchor.loadSpaceAnchorFailure("space-a") !== null);
}

// Voller Speicher: derselbe Bruch ein zweites Mal, eine Ebene tiefer.
zuruecksetzen();
antwortet(403, { error: "nicht der Gründer" });
{
  // Erst etwas Ballast, dann die Grenze knapp darüber ziehen — der Eintrag
  // passt nicht mehr hinein und landet auf dem Nachhol-Brett.
  localStorage.setItem("ballast", "x".repeat(400));
  quotaLimit = 460;
  const r = await api.initSpaceSubscription("space-voll", GRUENDER, AUTH, "Volles Haus");
  const abgelegt = anchor.loadSpaceAnchorFailure("space-voll");
  const roh = localStorage.getItem(anchor.SPACE_ANCHOR_FAILURE_KEY);
  // Der Punkt trägt nur, wenn der Speicher WIRKLICH abgelehnt hat: läge der
  // Wert roh da, prüfte die Zeile nichts (dann wäre auch ein direkter
  // `localStorage`-Leser grün).
  ok("Voller Speicher: der Eintrag ist wirklich abgelehnt worden (Vorbedingung)", roh === null);
  ok("Voller Speicher: der Hinweis ist trotzdem da (`readLocal`, nicht `localStorage`)",
    r.ok === false && abgelegt?.reason === "fremd");
}

// ── Block 2: Der Hinweis ist ein Zustand ────────────────────────────────────
console.log("\n── 2. Ein Zustand, kein Ereignis ──");

zuruecksetzen();
{
  anchor.noteSpaceAnchorFailure("space-b", "Haus B", "nicht_erreichbar", 500);
  const erst = anchor.loadSpaceAnchorFailure("space-b");
  await new Promise(r => setTimeout(r, 5));
  anchor.noteSpaceAnchorFailure("space-b", "Haus B", "nicht_erreichbar", 500);
  anchor.noteSpaceAnchorFailure("space-b", "Haus B", "nicht_erreichbar", 500);
  const spaet = anchor.loadSpaceAnchorFailure("space-b");
  ok("`firstAt` bleibt beim ERSTEN Fehlschlag stehen (wie lange geht es schon nicht?)",
    spaet.firstAt === erst.firstAt);
  ok("`attempts` zählt weiter (der Beleg, dass wirklich weiter versucht wird)",
    erst.attempts === 1 && spaet.attempts === 3);
  ok("`lastAt` zieht mit", spaet.lastAt >= erst.lastAt);
}

zuruecksetzen();
{
  anchor.noteSpaceAnchorFailure("space-b", "Haus B", "nicht_erreichbar", 500);
  anchor.noteSpaceAnchorFailure("space-b", "Haus B", "fremd", 403);
  const e = anchor.loadSpaceAnchorFailure("space-b");
  // Der GRUND wird überschrieben: hat sich die Lage geändert, wäre der alte
  // eine Auskunft, die nicht mehr stimmt (**P14**).
  ok("Der Grund wird überschrieben, wenn sich die Lage ändert", e.reason === "fremd" && e.attempts === 2);
}

zuruecksetzen();
{
  anchor.noteSpaceAnchorFailure("space-b", "Haus B", "fremd", 403);
  anchor.noteSpaceAnchorFailure("space-c", "Haus C", "uhr_falsch", 401);
  ok("Je Haus ein Eintrag — eins überschreibt das andere nicht",
    anchor.loadSpaceAnchorFailure("space-b")?.reason === "fremd"
    && anchor.loadSpaceAnchorFailure("space-c")?.reason === "uhr_falsch"
    && anchor.loadSpaceAnchorFailures().length === 2);
}

zuruecksetzen();
{
  anchor.noteSpaceAnchorFailure("space-b", "Haus B", "fremd", 403);
  anchor.noteSpaceAnchorFailure("space-c", "Haus C", "uhr_falsch", 401);
  antwortet(200, { paid_until: null, auto_renew: false, pay_status: "trial" });
  await api.initSpaceSubscription("space-b", GRUENDER, AUTH, "Haus B");
  ok("Ein gelungener Anker räumt NUR sein Haus weg",
    anchor.loadSpaceAnchorFailure("space-b") === null
    && anchor.loadSpaceAnchorFailure("space-c")?.reason === "uhr_falsch");
}

zuruecksetzen();
{
  // Das Abo ist der Weg, auf dem die Karte von einem Fehlschlag im Hintergrund
  // erfährt. Ohne Meldung stünde sie erst nach einem Neuaufbau da.
  let gerufen = 0;
  const ab = anchor.subscribeSpaceAnchorFailures(() => { gerufen++; });
  anchor.noteSpaceAnchorFailure("space-b", "Haus B", "fremd", 403);
  const nachFehlschlag = gerufen;
  anchor.clearSpaceAnchorFailure("space-b");
  const nachAufraeumen = gerufen;
  anchor.clearSpaceAnchorFailure("space-b");
  ab();
  ok("Jede Änderung meldet sich (die Anzeige hängt daran)",
    nachFehlschlag === 1 && nachAufraeumen === 2);
  ok("Ein Aufräumen ohne Eintrag meldet nichts (kein Melde-Sturm)", gerufen === 2);
}

// ── Block 3: Der Hinweis überlebt das Haus nicht ────────────────────────────
console.log("\n── 3. Geräumtes Haus, geräumter Hinweis ──");

const purge = await import("../src/app/lib/space-purge.ts");
zuruecksetzen();
{
  anchor.noteSpaceAnchorFailure("space-weg", "Haus weg", "fremd", 403);
  anchor.noteSpaceAnchorFailure("space-bleibt", "Haus bleibt", "fremd", 403);
  // Vorbedingung: der Eintrag liegt wirklich, sonst prüfte die Zeile nichts.
  ok("Vorbedingung: der Hinweis liegt vor dem Räumen", anchor.loadSpaceAnchorFailure("space-weg")?.reason === "fremd");
  await purge.purgeSpaceData("space-weg");
  ok("Das Räumen nimmt den Hinweis mit (sonst bliebe er für immer, unwegtippbar)",
    anchor.loadSpaceAnchorFailure("space-weg") === null);
  ok("… und lässt die anderen Häuser in Ruhe",
    anchor.loadSpaceAnchorFailure("space-bleibt")?.reason === "fremd");
}

console.log(failed === 0 ? "\nAlles grün." : `\n${failed} Prüfpunkt(e) rot.`);
process.exit(failed === 0 ? 0 : 1);
