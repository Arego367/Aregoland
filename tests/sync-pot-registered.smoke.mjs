// Riegel gegen den STILLEN No-op am Geräte-Verteiler (1662a).
//
// Der Befund (1641ae, echtes Modul, derselbe Aufruf zweimal):
//
//     Topf angemeldet       -> Historie-Eintraege: 1
//     Topf NICHT angemeldet -> Historie-Eintraege: 0   <- kein Fehler, kein Log
//
// `syncUpsert` begann mit `const spec = pots.get(pot); if (!spec) return;`. Wer
// die Anmeldung vergisst, sieht seine Funktion auf dem EIGENEN Gerät tadellos
// laufen; bemerkt wird es erst, wenn ein Mensch meldet, dass ihm auf seinem
// Zweitgerät etwas fehlt. Genau der Fall steht wörtlich im Kopf von
// `tests/group-device-sync.smoke.mjs` — dort kam der Topf NACH Aras' Meldung.
//
// Zur Laufzeit ist das jetzt laut (`missingPot` in `sync-engine.ts`), aber
// bewusst OHNE Wurf: alle Töpfe melden sich erst in `init*Sync()` an, und die
// Kette hängt in App.tsx hinter `startDeviceSync().then(…)` — ein Wurf träfe
// keinen vergessenen Topf, sondern einen Nutzer mitten in seiner Eingabe.
//
// DIESER Lauf ist darum die harte Hälfte, und er sitzt dort, wo niemand zu
// Schaden kommt: er liest die Quellen und wird ROT, sobald ein Topf BENUTZT
// (syncUpsert/syncRemove/syncResend/syncValueChanged), aber nirgends ANGEMELDET
// (registerSyncPot/registerJsonArrayPot/registerSyncedValue) wird.
//
// Er misst über UNSEREN Code, nicht über die Laufzeit — keine Node-Fassung,
// kein Browser, kein Netz geht in das Ergebnis ein.
//
// Was er NICHT kann (P14, ehrliche Restfläche):
//   • Eine Funktion, die den Verteiler gar nicht ruft und still in ihren
//     eigenen Speicher schreibt, kommt hier nie vor. Das ist die Restfläche
//     von Schritt B, nicht von diesem Lauf.
//   • Er liest Namen, nicht Bedeutung: ein Topf, der angemeldet ist, aber die
//     falschen Daten führt, ist hier grün.
//
// Read as code, not as text (2373b). Up to 2373 the registration side was a
// regex over the raw file, so a registration that was commented out, or stood
// behind `if (false)`, still counted as registered (measured 1352h on
// tasks-sync.ts, pot "task_list"). Now a registration counts only when it is
// CODE (comments blanked by `stripText`, tests/harness/source-reader.mjs) and
// LIVE in the function it stands in (`isLive`: not behind a constant-false
// condition, not after an unconditional return). Measured mutants, each red at
// 'Topf "task_list" wird benutzt, aber NIRGENDS angemeldet':
//   tasks-sync.ts  the registerSyncPot<TaskListSync>({ … }) block commented out
//   tasks-sync.ts  `if (false)` in front of it
//   tasks-sync.ts  `return;` in front of it, or `false &&` in front of the call
//
// Läuft als:  npx tsx tests/sync-pot-registered.smoke.mjs

import fs from "node:fs";
import path from "node:path";
import { ts, stripText, parseText, findAll, isLive, calleeName } from "./harness/source-reader.mjs";
import { warnPoint } from "./gate-warn-point.mjs";
// 2457f: points that read source text or this machine report through warnPoint — they warn, they do not stop the gate (A28).

const WURZEL = path.resolve(new URL("..", import.meta.url).pathname);
const SRC = path.join(WURZEL, "src");
// Der Verteiler selbst: dort sind `pot` und die Funktionsnamen Parameter, keine
// Anmeldung und keine Benutzung. Beide Seiten würden Unsinn einsammeln. Sein
// Pfad hängt bewusst NICHT an SRC — sonst nimmt ein verstellter Suchraum die
// Form-Prüfung unten mit ins Grab, und der Lauf stirbt, statt zu berichten.
const ENGINE = path.join(WURZEL, "src/app/lib/sync-engine.ts");
const AUSSEN_VOR = new Set([ENGINE]);

// Ausdrücke, die sich nicht auf einen festen Namen zurückführen lassen. Jeder
// braucht einen GRUND und eine strukturelle Bedingung: fällt die weg, wird
// dieser Lauf rot und der Eintrag gehört neu geprüft — statt still weiter zu
// gelten (S12: der Ausnahme wird der Boden entzogen, sie wird nicht verboten).
const DYNAMISCH_ERLAUBT = [
  {
    datei: "src/app/lib/cloud-index-sync.ts",
    ausdruck: "STORE[kind].pot",
    grund:
      "Tabellen-getrieben: Benutzung UND Anmeldung lesen dieselbe STORE-Tabelle. " +
      "Ein Auseinanderlaufen ist damit nicht möglich — es gibt nur eine Quelle für " +
      "beide Seiten. Geprüft wird deshalb hier die STRUKTUR statt der Namen.",
    verlangt: ["pot: meta.pot", "for (const kind of CLOUD_INDEX_KINDS)", "const meta = STORE[kind]"],
    // Die Namen, die diese Tabelle anmeldet — gelesen aus der Tabelle selbst,
    // nur solange die Bauform oben steht (jede Zeile wird in der Schleife
    // angemeldet). Ohne das stünde ein Speicher-Schlüssel, der sagt „der Topf
    // `cloudidx_file` trägt mich" (1685), falsch rot da: benutzt, aber scheinbar
    // nirgends angemeldet.
    tabelle: "const STORE: Record<CloudIndexKind, StoreMeta> = {",
  },
  {
    datei: "src/app/lib/sync-backfill.ts",
    ausdruck: "pot",
    grund:
      "Durchreiche-Helfer: `pot` ist der PARAMETER von `syncBackfillOnce`, kein Name — " +
      "der Helfer kann gar keinen Topf nennen. Benannt wird er beim Aufrufer, und der " +
      "meldet ihn in DERSELBEN Funktion an (`init*Sync`: erst `registerSyncPot`, dann " +
      "`syncBackfillOnce`). Geprüft wird deshalb die STRUKTUR: der Topf kommt als Marke " +
      "herein und geht unverändert weiter.",
    verlangt: ["export function syncBackfillOnce<T>(pot: SyncPot<T>", "for (const item of items().slice(0, cap)) syncUpsert(pot, item);"],
  },
  {
    datei: "src/app/lib/cloud-index-sync.ts",
    ausdruck: "meta.pot",
    grund:
      "Die Anmelde-Seite derselben Tabelle: `initCloudIndexSync` läuft über " +
      "CLOUD_INDEX_KINDS und meldet jeden Eintrag mit SEINEM `meta.pot` an. Benutzung " +
      "(STORE[kind].pot) und Anmeldung lesen damit dieselbe Zeile derselben Tabelle.",
    verlangt: ["pot: meta.pot", "for (const kind of CLOUD_INDEX_KINDS)", "const meta = STORE[kind]"],
  },
];

let pass = 0;
const fehler = [];
const ok = (cond, msg) => { if (cond) pass++; else fehler.push(msg); };

// ── Quellen einlesen ─────────────────────────────────────────────────────────
// Über `fs`, nicht über `rg`: mehrere Quelldateien tragen NUL-Bytes (ein
// zusammengesetzter Speicher-Schlüssel `${a}\0${b}` — regulär und richtig so),
// und ein baumweites `rg` schneidet dort an einer Blockgrenze ab. Node liest
// die Dateien vollständig.
const dateien = [];
(function lauf(d) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) lauf(p);
    else if (/\.tsx?$/.test(e.name) && !AUSSEN_VOR.has(p)) dateien.push(p);
  }
})(SRC);

const rel = (p) => path.relative(WURZEL, p);
const quelle = new Map(dateien.map((f) => [f, fs.readFileSync(f, "utf8")]));

warnPoint(dateien.length > 300, `Quellen gefunden: ${dateien.length} (erwartet: mehrere hundert)`);

// ── Namen auflösen: `const X = "literal"`, auch über Datei-Grenzen ───────────
// Typ-Stellen, keine Anmeldung: `pot: string` in einer Signatur, `pot: SyncPot<T>`
// im Datensatz einer Tabelle. Ein Topf heisst nie wie ein Typ.
const TS_TYPEN = new Set([
  "string", "number", "boolean", "unknown", "any", "never", "null", "undefined",
  "SyncPot", "SyncValuePot",
]);
const literalCache = new Map();

/**
 * Der Ausdruck, der an einem `const` steht — als ROHER Text, nicht schon als
 * fertiger Name: `"task"`, `definePot<T>("task")` oder `definePot<T>(GROUP_POT)`.
 * {@link aufloesen} geht ihm nach, notfalls über Datei-Grenzen.
 *
 * Seit 1662b steht am Bezeichner die Deklaration; davor stand dort der rohe
 * Text. Beide Formen werden gelesen — die alte, weil Töpfe ausserhalb des
 * Verteilers (Lösch-Notiz-Namen) sie behalten.
 *
 * Und das Argument darf selbst ein NAME sein. Ein Topf-Name, den sich zwei
 * Stellen teilen, gehört in EINE Konstante — bei der Gruppe der Verteiler-Topf
 * und die Lösch-Notiz desselben Topfes (`GROUP_POT`, Befund aus dem roten Gate
 * zu Fehler #115). Ohne diesen Griff wird dieser Lauf falsch rot: die Anmeldung
 * steht ordentlich da, nur nicht als Text. Ein falsches Rot ist hier nicht bloß
 * lästig — es hält den Deploy für ALLE an, und ein Eintrag, der ohne Schaden rot
 * wird, wird irgendwann weggeklickt statt gelesen.
 */
function lokalerAusdruck(datei, name) {
  const s = quelle.get(datei);
  if (!s) return null;
  // Ein Name, hinter dem kein `(`, `<` oder `.` steht: sonst fingen wir den
  // Namen einer FUNKTION ein (`const P = machPot("x")`) und lösten ihn
  // irgendwohin auf, statt zu melden, dass hier nichts Festes steht. Das
  // `(?![\w$])` davor verhindert, dass sich die Regex den Namen dafür kürzer
  // zurechtlegt („machPo" statt „machPot").
  const NAME_ODER_TEXT = `(["'][^"']+["']|[A-Za-z_$][\\w$]*(?![\\w$])(?!\\s*[(<.]))`;
  const re = new RegExp(
    `\\b(?:export\\s+)?const\\s+${name.replace(/[$]/g, "\\$$")}\\s*(?::[^=\\n]+)?=\\s*` +
      `(?:define(?:Value)?Pot\\s*(?:<[^>]*>)?\\s*\\(\\s*)?` + NAME_ODER_TEXT,
  );
  const m = s.match(re);
  return m ? m[1] : null;
}

/** `import { A, B } from "./x"` → Name → Datei, in der A/B stehen. */
function importQuelle(datei, name) {
  const s = quelle.get(datei);
  if (!s) return null;
  for (const m of s.matchAll(/import\s*(?:type\s*)?\{([^}]*)\}\s*from\s*["']([^"']+)["']/g)) {
    const namen = m[1].split(",").map((x) => x.trim().split(/\s+as\s+/).pop().trim());
    if (!namen.includes(name)) continue;
    let ziel = m[2];
    if (ziel.startsWith("@/")) ziel = path.join(SRC, ziel.slice(2));
    else if (ziel.startsWith(".")) ziel = path.resolve(path.dirname(datei), ziel);
    else return null; // Paket von außen — kein Topf-Name
    for (const endung of [".ts", ".tsx", "/index.ts", "/index.tsx"]) {
      if (quelle.has(ziel + endung)) return ziel + endung;
    }
    if (quelle.has(ziel)) return ziel;
    return null;
  }
  return null;
}

function aufloesen(datei, ausdruck, tiefe = 0) {
  const a = ausdruck.trim();
  const lit = a.match(/^(["'])([^"']+)\1$/);
  if (lit) return lit[2];
  if (!/^[A-Za-z_$][\w$]*$/.test(a)) return null; // z.B. STORE[kind].pot, meta.pot
  if (tiefe > 4) return null;
  const schluessel = `${datei}|${a}`;
  if (literalCache.has(schluessel)) return literalCache.get(schluessel);
  literalCache.set(schluessel, null); // Zyklus-Bremse
  let wert = null;
  const roh = lokalerAusdruck(datei, a);
  // `roh !== a` bremst den geraden Selbstbezug; alles Weitere fängt der
  // Zyklus-Eintrag ab, den diese Funktion oben in den Cache gelegt hat.
  if (roh != null && roh !== a) wert = aufloesen(datei, roh, tiefe + 1);
  if (wert == null) {
    const her = importQuelle(datei, a);
    if (her) wert = aufloesen(her, a, tiefe + 1);
  }
  literalCache.set(schluessel, wert);
  return wert;
}

/** Von `i` (Index einer offenen Klammer) bis zur passenden schliessenden. */
function klammerBlock(s, i, auf, zu) {
  let tiefe = 0;
  for (let k = i; k < s.length; k++) {
    if (s[k] === auf) tiefe++;
    else if (s[k] === zu) { tiefe--; if (tiefe === 0) return s.slice(i, k + 1); }
  }
  return null; // unbalanciert — der Aufrufer behandelt das als „nichts gefunden"
}

/**
 * Die `pot:`-Ausdrücke, die WIRKLICH eine Anmeldung sind: das Argument von
 * `registerSyncPot` / `registerJsonArrayPot` / `registerSyncedValue`.
 *
 * Zwei Gestalten kommen im Baum vor — das Objekt an Ort und Stelle
 * (`registerSyncPot<T>({ pot: X, … })`) und ein vorher gebautes Objekt unter
 * einem Namen (`registerSyncPot(chatMirrorPot)`). Die zweite wird über ihre
 * `const`-Definition aufgelöst; sonst fiele ein echter Topf heraus und der Lauf
 * würde falsch rot.
 */
function anmeldeStellen(datei, s) {
  const treffer = [];
  for (const m of s.matchAll(/\bregister(?:SyncPot|JsonArrayPot|SyncedValue)\s*(?:<[^>]*>)?\s*\(/g)) {
    const nachKlammer = m.index + m[0].length;
    const rest = s.slice(nachKlammer);
    const vorlauf = rest.match(/^\s*/)[0].length;
    let block = null;
    if (rest[vorlauf] === "{") {
      block = klammerBlock(s, nachKlammer + vorlauf, "{", "}");
    } else {
      // Benannter Datensatz: `registerSyncPot(chatMirrorPot)`
      const name = rest.slice(vorlauf).match(/^([A-Za-z_$][\w$]*)/);
      if (name) {
        const def = s.match(new RegExp(`\\b(?:export\\s+)?const\\s+${name[1]}\\s*(?::[^=\\n]+)?=\\s*\\{`));
        if (def) block = klammerBlock(s, def.index + def[0].length - 1, "{", "}");
      }
    }
    if (!block) continue; // z.B. `registerSyncPot(potSpecForValue(spec))` — nichts Festes
    const potIn = (text) =>
      text.match(/\bpot:\s*(?:define(?:Value)?Pot\s*(?:<[^>]*>)?\s*\(\s*)?(["'][^"']+["']|[A-Za-z_$][\w$.]*)/);
    let pm = potIn(block);
    // Der Datensatz kann auch EINGESTREUT sein (`{ ...spec }`) — dann steht das
    // `pot:` nicht im Anmelde-Block, sondern in dem Objekt, das hineinfliesst.
    // Ohne diesen Griff wuerde ein WIRKLICH angemeldeter Topf falsch rot, und
    // die Meldung schickte den Leser eine Anmeldung suchen, die es gibt
    // (gemessen 1662i, nachdem der Tester die Grenze nachgemessen hatte). Ein
    // falsches Rot ist hier nicht bloss laestig: es haelt den Deploy fuer ALLE
    // an, und ein Eintrag, der ohne Schaden rot wird, wird irgendwann
    // weggeklickt statt gelesen.
    // Ein Loch reisst das nicht: aufgeloest wird nur, was in einen ECHTEN
    // Anmelde-Aufruf eingestreut ist — ein beliebiges `pot:`-Feld irgendwo im
    // Baum zaehlt weiterhin nicht (das war die Luecke aus 1662g).
    if (!pm) {
      for (const sp of block.matchAll(/\.\.\.\s*([A-Za-z_$][\w$]*)/g)) {
        const def = s.match(new RegExp(`\\b(?:export\\s+)?const\\s+${sp[1]}\\s*(?::[^=\\n]+)?=\\s*\\{`));
        if (!def) continue;
        const inner = klammerBlock(s, def.index + def[0].length - 1, "{", "}");
        if (inner && (pm = potIn(inner))) break;
      }
    }
    if (pm) treffer.push(pm[1]);
  }
  return treffer;
}

/**
 * The text the registration side reads: the file with every comment blanked,
 * and the callee of every registration call that does not RUN in its function
 * (behind a constant-false condition, after an unconditional return) blanked
 * as well — so the scan below no longer sees it as a registration. Offsets
 * and line breaks stay those of the file.
 */
const ANMELDER = /^register(?:SyncPot|JsonArrayPot|SyncedValue)$/;
const funktionsArtig = (n) => ts.isFunctionDeclaration(n) || ts.isFunctionExpression(n) || ts.isArrowFunction(n)
  || ts.isMethodDeclaration(n) || ts.isGetAccessor(n) || ts.isSetAccessor(n) || ts.isConstructorDeclaration(n);
function lebenderCode(datei, s) {
  if (!/\bregister(?:SyncPot|JsonArrayPot|SyncedValue)\b/.test(s)) return s;
  const out = stripText(s, { name: datei }).split("");
  const sf = parseText(s, datei);
  for (const call of findAll(sf, (n) => ts.isCallExpression(n) && ANMELDER.test(calleeName(n) ?? ""))) {
    let rahmen = call.parent;
    while (rahmen && !funktionsArtig(rahmen) && !ts.isSourceFile(rahmen)) rahmen = rahmen.parent;
    if (isLive(call, rahmen)) continue;
    for (let k = call.expression.getStart(sf); k < call.expression.end; k++) if (out[k] !== "\n") out[k] = " ";
  }
  return out.join("");
}

// ── Beide Seiten einsammeln ──────────────────────────────────────────────────
const angemeldet = new Set();      // Topf-Namen, die irgendwo angemeldet werden
const benutzt = new Map();         // Topf-Name → Stellen
const unaufloesbar = [];           // {datei, ausdruck, seite}

for (const datei of dateien) {
  const s = quelle.get(datei);

  // Anmelde-Seite: NUR was wirklich Argument einer der drei Anmelde-Funktionen
  // ist — nicht jedes `pot:`-Feld im Baum.
  //
  // Bis 1662h stand hier ein blosses Textmuster auf `pot:`, und das war eine
  // Lücke im Prüflauf selbst (Befund des Testers, 1662g): JEDES Objekt mit einem
  // Feld `pot` zählte als Anmeldung. Das ist kein Konstrukt — im Bestand gibt es
  // solche Felder wirklich, etwa den Namensraum für die Lösch-Notizen der
  // Raum-Rechte (`space-room-rights-sync.ts`), der über einen eigenen Transport
  // läuft und nie über `syncUpsert`. Gemessen: ein benutzter, nirgends
  // angemeldeter Topf blieb grün (73 ok, 0 Fehler), sobald irgendwo ein
  // gleichnamiges `pot:`-Feld stand. Ein Feature, das für einen anderen Zweck
  // zufällig denselben Namen wählt, hätte den echten Fehler zugedeckt.
  // 2373b: only registrations that are code and run count (see lebenderCode).
  for (const stelle of anmeldeStellen(datei, lebenderCode(datei, s))) {
    if (TS_TYPEN.has(stelle)) continue;
    const wert = aufloesen(datei, stelle);
    if (wert) angemeldet.add(wert);
    else unaufloesbar.push({ datei, ausdruck: stelle, seite: "Anmeldung" });
  }

  // Benutzungs-Seite: das erste Argument der vier Sende-Wege.
  for (const m of s.matchAll(/\bsync(?:Upsert|Remove|Resend|ValueChanged)\(\s*([^,)]+)/g)) {
    const wert = aufloesen(datei, m[1]);
    if (wert) {
      if (!benutzt.has(wert)) benutzt.set(wert, new Set());
      benutzt.get(wert).add(rel(datei));
    } else unaufloesbar.push({ datei, ausdruck: m[1].trim(), seite: "Benutzung" });
  }

  // Und ein Speicher-Schlüssel, der sagt „ein Topf trägt mich" (1685,
  // `localKey(name, { travels: "pot", pot: "x" })`), BENUTZT diesen Topf genauso
  // wie ein `syncUpsert`. Ohne diese Zeile wäre die Speicher-Tür eine Behauptung:
  // die Deklaration stünde da, der Topf fehlte, und die Daten blieben liegen —
  // dieselbe Naht wie hier oben, eine Ebene tiefer. Gezählt wird nur die
  // Objekt-Form mit Komma (`travels: "pot", pot:`), nicht die Typ-Definition in
  // `local-store.ts` (`travels: "pot"; readonly pot: string`).
  for (const m of s.matchAll(/\btravels:\s*["']pot["']\s*,\s*pot:\s*(["'][^"']+["']|[A-Za-z_$][\w$]*)/g)) {
    const wert = aufloesen(datei, m[1]);
    if (wert) {
      if (!benutzt.has(wert)) benutzt.set(wert, new Set());
      benutzt.get(wert).add(`${rel(datei)} (Speicher-Schlüssel)`);
    } else unaufloesbar.push({ datei, ausdruck: m[1].trim(), seite: "Speicher-Schlüssel" });
  }
}

// Tabellen-getriebene Anmeldungen (DYNAMISCH_ERLAUBT mit `tabelle`): die Namen
// stehen als `definePot(…)` in der Tabelle — gezählt nur, wenn die Bauform hält.
for (const e of DYNAMISCH_ERLAUBT) {
  if (!e.tabelle) continue;
  const datei = path.join(WURZEL, e.datei);
  const s = quelle.get(datei);
  if (!s || !e.verlangt.every((v) => s.includes(v))) continue;
  const start = s.indexOf(e.tabelle);
  warnPoint(start >= 0, `DYNAMISCH_ERLAUBT nennt die Tabelle „${e.tabelle}" in ${e.datei} — sie steht dort nicht mehr.`);
  if (start < 0) continue;
  const block = klammerBlock(s, start + e.tabelle.length - 1, "{", "}") ?? "";
  const namen = [...block.matchAll(/\bpot:\s*define(?:Value)?Pot\s*(?:<[^>]*>)?\s*\(\s*["']([^"']+)["']/g)].map((m) => m[1]);
  warnPoint(namen.length > 0, `Die Tabelle „${e.tabelle}" in ${e.datei} nennt keinen Topf mehr — Muster prüfen.`);
  for (const n of namen) angemeldet.add(n);
}

warnPoint(angemeldet.size >= 30, `Angemeldete Töpfe gefunden: ${angemeldet.size} (erwartet: >= 30)`);
warnPoint(benutzt.size >= 30, `Benutzte Töpfe gefunden: ${benutzt.size} (erwartet: >= 30)`);

// ── Die eigentliche Frage ────────────────────────────────────────────────────
for (const [topf, stellen] of [...benutzt].sort()) {
  warnPoint(
    angemeldet.has(topf),
    `Topf "${topf}" wird benutzt, aber NIRGENDS angemeldet — diese Daten bleiben auf ` +
      `dem Gerät, an dem sie entstehen, und reisen zu keinem zweiten. Fehlt ein ` +
      `registerSyncPot/registerJsonArrayPot/registerSyncedValue? Benutzt in: ${[...stellen].join(", ")}. ` +
      `(Steht doch eine Anmeldung da: dieser Lauf findet das \`pot:\` im Anmelde-Aufruf selbst ` +
      `oder in einem dort eingestreuten Datensatz. Steht es woanders, ist nicht der Topf kaputt, ` +
      `sondern dieser Lauf zu eng — dann hier erweitern, nicht die Anmeldung umbauen.)`,
  );
}

// ── Restfläche benennen statt verschweigen (P14) ─────────────────────────────
for (const u of unaufloesbar) {
  const erlaubt = DYNAMISCH_ERLAUBT.find((e) => path.join(WURZEL, e.datei) === u.datei && e.ausdruck === u.ausdruck);
  warnPoint(
    erlaubt,
    `Topf-Ausdruck "${u.ausdruck}" in ${rel(u.datei)} (${u.seite}) lässt sich nicht auf einen ` +
      `festen Namen zurückführen — dieser Lauf kann für ihn nichts zusagen. Entweder auf eine ` +
      `Konstante umstellen, oder mit GRUND in DYNAMISCH_ERLAUBT eintragen.`,
  );
}

// Ein Eintrag in der Ausnahme-Liste gilt nur, solange seine strukturelle
// Bedingung steht. Fällt sie weg, wird der Eintrag rot statt still weiter zu
// gelten — sonst überlebt eine Ausnahme ihren Grund.
for (const e of DYNAMISCH_ERLAUBT) {
  const s = quelle.get(path.join(WURZEL, e.datei));
  warnPoint(s != null, `DYNAMISCH_ERLAUBT nennt ${e.datei} — die Datei gibt es nicht (mehr).`);
  if (!s) continue;
  warnPoint(
    s.includes(e.ausdruck),
    `DYNAMISCH_ERLAUBT nennt "${e.ausdruck}" in ${e.datei} — der Ausdruck steht dort nicht mehr. ` +
      `Eintrag prüfen und entfernen, wenn er sich erledigt hat.`,
  );
  for (const v of e.verlangt) {
    warnPoint(
      s.includes(v),
      `Die Ausnahme für ${e.datei} steht auf "${v}" — das ist dort weg. Damit trägt der Grund ` +
        `("${e.grund}") nicht mehr; die Ausnahme neu prüfen.`,
    );
  }
}

// ── Der Riegel muss auch WIRKLICH im Verteiler stehen ────────────────────────
// Ohne diese Zeilen ist der Lauf oben eine Aussage über Namen, aber der stille
// No-op zur Laufzeit wäre wieder still. Gefragt wird nach der FORM (ein
// gemeinsamer Melde-Weg an allen vier Sende-Stellen), nicht nach einem Namen:
// eine durchgängige Umbenennung darf diesen Lauf nicht rot machen.
{
  const engine = fs.readFileSync(ENGINE, "utf8");
  const melder = engine.match(/if \(!spec\) return (\w+)\("sync/);
  warnPoint(melder != null, "sync-engine.ts: keine Sende-Stelle meldet einen unbekannten Topf — der No-op ist wieder still.");
  if (melder) {
    const name = melder[1];
    const zahl = [...engine.matchAll(new RegExp(`if \\(!spec\\) return ${name}\\("sync`, "g"))].length;
    warnPoint(zahl === 4, `Es melden ${zahl} von 4 Sende-Stellen einen unbekannten Topf (syncUpsert/Resend/Remove/ValueChanged).`);
    const rumpf = engine.slice(engine.indexOf(`function ${name}(`));
    warnPoint(
      /console\.error\(/.test(rumpf.slice(0, 1200)),
      `${name}() sagt nichts hörbar — ohne laute Meldung ist der No-op weiterhin still.`,
    );
  }
}

// ── Und jetzt das VERHALTEN, nicht nur seine Form ────────────────────────────
// Die Form-Prüfung oben liest Quelltext: sie sähe ein `console.error`, das
// hinter einer nie wahren Bedingung steht, als erfüllt an. Hier wird derselbe
// Aufruf wirklich gefahren — die Messung aus dem Befund 1641ae, um die Spalte
// „sagt es jemand?" ergänzt.
{
  const speicher = new Map();
  globalThis.localStorage = {
    getItem: (k) => (speicher.has(k) ? speicher.get(k) : null),
    setItem: (k, v) => speicher.set(k, String(v)),
    removeItem: (k) => speicher.delete(k),
    clear: () => speicher.clear(),
    key: (i) => Array.from(speicher.keys())[i] ?? null,
    get length() { return speicher.size; },
  };
  globalThis.window = globalThis;
  globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };
  const horcher = new Map();
  globalThis.addEventListener = (t, fn) => { if (!horcher.has(t)) horcher.set(t, new Set()); horcher.get(t).add(fn); };
  globalThis.removeEventListener = (t, fn) => { horcher.get(t)?.delete(fn); };
  globalThis.dispatchEvent = (ev) => { for (const fn of horcher.get(ev.type) ?? []) fn(ev); return true; };
  if (!globalThis.crypto) globalThis.crypto = (await import("node:crypto")).webcrypto;

  const engine = await import("../src/app/lib/sync-engine.ts");

  let laut = [];
  const echteAusgabe = console.error;
  const mithoeren = () => { laut = []; console.error = (...a) => { laut.push(a.join(" ")); }; };
  const zurueck = () => { console.error = echteAusgabe; };
  /** Wie weit die Änderungs-Historie steht — rückt sie vor, ging etwas hinaus. */
  const historie = () => engine.exportChangesSince(null).maxSeq;

  // Gegenprobe zuerst: ein ORDENTLICH angemeldeter Topf muss durchgehen und
  // dabei schweigen. Ohne diese Zeile misst der Rest nur, dass irgendetwas
  // meckert — nicht, dass es das Richtige trifft.
  engine.registerJsonArrayPot({ pot: "smoke_angemeldet", storageKey: "smoke_k" });
  mithoeren();
  const vor = historie();
  engine.syncUpsert("smoke_angemeldet", { id: "a1", updatedAt: new Date().toISOString() });
  const rueckteVor = historie() > vor;
  const lautBeiAngemeldet = laut.length;
  zurueck();
  ok(rueckteVor, "Ein ANGEMELDETER Topf kommt nicht mehr durch — der Riegel trifft den Falschen.");
  ok(lautBeiAngemeldet === 0, `Ein angemeldeter Topf meldet ${lautBeiAngemeldet} Mal — falscher Alarm.`);

  // Und jetzt der Befund selbst: ohne Anmeldung rückt nichts vor …
  mithoeren();
  const vor2 = historie();
  engine.syncUpsert("smoke_nicht_angemeldet", { id: "a2", updatedAt: new Date().toISOString() });
  const standStill = historie() === vor2;
  const meldung = laut[0] ?? "";
  zurueck();
  ok(standStill, "Ein unangemeldeter Topf verteilt plötzlich doch — dann misst diese Zeile nichts mehr.");
  ok(laut.length === 1, `… und sagt es ${laut.length} Mal (erwartet: genau 1). Das war der stille No-op.`);
  ok(meldung.includes("smoke_nicht_angemeldet"), "Die Meldung nennt den Topf nicht — unbrauchbar für den, der sie liest.");

  // Alle vier Sende-Wege, nicht nur der erste.
  mithoeren();
  engine.syncRemove("smoke_unbekannt_b", "b1");
  engine.syncResend("smoke_unbekannt_c", { id: "c1" });
  engine.syncValueChanged("smoke_unbekannt_d");
  const vier = laut.length;
  zurueck();
  ok(vier === 3, `syncRemove/syncResend/syncValueChanged melden ${vier} von 3 unbekannten Töpfen.`);

  // Entdoppelt: laut ja, Dauergeschrei nein — sonst wird die Meldung weggeklickt.
  mithoeren();
  engine.syncUpsert("smoke_nicht_angemeldet", { id: "a3", updatedAt: new Date().toISOString() });
  const nochmal = laut.length;
  zurueck();
  ok(nochmal === 0, `Derselbe unbekannte Topf meldet sich ${nochmal} Mal erneut — das wird weggeklickt statt gelesen.`);
}

// ── Ergebnis ─────────────────────────────────────────────────────────────────
for (const f of fehler) console.error("FAIL:", f);
console.log(`\nsync-pot-registered: ${pass} ok, ${fehler.length} Fehler`);
console.log(`  angemeldet: ${angemeldet.size} Töpfe · benutzt: ${benutzt.size} Töpfe · dynamisch: ${unaufloesbar.length}`);
process.exit(fehler.length ? 1 : 0);
