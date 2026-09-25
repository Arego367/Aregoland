// Regression Aufgabe 1254 — die Zusicherungen der Port-Vergabe (test-port.mjs).
//
// Warum das geprueft wird: `smokePort()` ist die Stelle, die verhindern soll, dass
// ein neuer Smoke einen schon belegten Horch-Port bekommt (Anlass 1177b — eine
// Doppelvergabe liess die Wache in Phase 1b anschlagen und hielt 21 Minuten lang
// JEDEN Deploy auf). Bricht diese Stelle leise, merkt es niemand: die Smokes
// laufen weiter gruen, bis irgendwann wieder zwei auf denselben Port fallen.
//
// Geprueft:
//   1. Das Vergabe-Fenster liegt vollstaendig unter 32768 (fluechtiger Bereich)
//      und beruehrt keine andere Stelle, die einen Port FEST verdrahtet: weder
//      einen Smoke (seit 1269 gibt es dort keine feste Zahl mehr) noch eines der
//      Bänder, aus denen die Browser-Specs ihren Port rechnen.
//   2. Ein vergebener Port liegt im Fenster und laesst sich wirklich binden.
//   3. Zwei Aufrufe im selben Prozess geben nie denselben Port — auch dann nicht,
//      wenn der erste noch gar nicht gebunden ist.
//   4. Ein belegter Wunsch-Port wird uebersprungen statt vergeben.
//   5. Der Wunsch-Port haengt am Hinweis — derselbe Smoke landet wieder dort.
//
// Lauf: node signaling-server/test-port.smoke.mjs

import { createServer } from 'node:net';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';
import { smokePort, SMOKE_PORT_BASE, SMOKE_PORT_SPAN } from './test-port.mjs';
import { warnPoint } from '../tests/gate-warn-point.mjs';
// 2457f: points that read source text or this machine report through warnPoint — they warn, they do not stop the gate (A28).

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(__dirname, '..');
const FENSTER_ENDE = SMOKE_PORT_BASE + SMOKE_PORT_SPAN - 1;
const FLUECHTIG_AB = 32768;

function assert(cond, label) {
  if (!cond) throw new Error(`FAIL ${label}`);
  console.log(`  ok: ${label}`);
}

/** Spiegel von hashPath in test-port.mjs (FNV-1a, 32 Bit). */
function hashPath(value) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash;
}

/** Belegt einen Port und gibt den Server zurueck (zum spaeteren Schliessen). */
function belegen(nr) {
  return new Promise((res, rej) => {
    const srv = createServer();
    srv.once('error', rej);
    srv.once('listening', () => res(srv));
    srv.listen(nr);
  });
}

function schliessen(srv) {
  return new Promise((res) => srv.close(res));
}

/**
 * Alle fest eingetragenen Horch-Ports des Smoke-Bestands — dieselbe Fundstellen-
 * Regel wie die Wache (`tests/port-waechter.sh`).
 *
 * SEIT 1269 FINDET DAS NICHTS MEHR, und das ist kein Fehler: alle Smokes holen
 * ihren Port aus der Vergabe. Die Zeile bleibt trotzdem stehen — sie ist der
 * Rueckfall-Schutz fuer den Tag, an dem doch wieder eine feste Zahl auftaucht
 * (etwa weil jemand die Wache umbaut). Sie allein traegt aber nichts mehr, und
 * deshalb hat Fall 1 mit den Spec-Baendern eine zweite Haelfte bekommen, die
 * wirklich rot werden kann.
 */
function festePortsImBestand() {
  const treffer = [];
  const muster = /[A-Za-z_]*[Pp][Oo][Rr][Tt](?:_?[A-Za-z0-9])?[ \t]*[:=][ \t]*['"]?(\d+)/g;
  for (const ordner of ['signaling-server', 'daemon', 'tests']) {
    let namen;
    try { namen = readdirSync(join(REPO, ordner)); } catch { continue; }
    for (const name of namen) {
      if (!name.endsWith('smoke.mjs')) continue;
      const text = readFileSync(join(REPO, ordner, name), 'utf8');
      for (const m of text.matchAll(muster)) {
        const nr = Number(m[1]);
        if (nr >= 1024) treffer.push({ nr, datei: `${ordner}/${name}` });
      }
    }
  }
  return treffer;
}

/**
 * Die Port-Baender der Browser-Specs: `String(<basis> + (process.pid % <breite>))`.
 * Es wird nur genau dieses Muster erkannt — schreibt eine Spec ihren Port anders,
 * sieht diese Pruefung sie nicht. Darum steht darueber ein `assert`, dass ueberhaupt
 * Baender gefunden wurden: findet das Muster gar nichts mehr, ist das ein Befund
 * und kein stilles Gruen.
 */
function specBaender() {
  const treffer = [];
  const muster = /String\(\s*(\d{4,5})\s*\+\s*\(\s*process\.pid\s*%\s*(\d+)\s*\)\s*\)/g;
  let namen;
  try { namen = readdirSync(join(REPO, 'tests')); } catch { return treffer; }
  for (const name of namen) {
    if (!name.endsWith('.spec.ts')) continue;
    const text = readFileSync(join(REPO, 'tests', name), 'utf8');
    for (const m of text.matchAll(muster)) {
      const start = Number(m[1]);
      treffer.push({ start, ende: start + Number(m[2]) - 1, datei: `tests/${name}` });
    }
  }
  return treffer;
}

const offen = [];
let failed = false;
try {
  // ── 1) Das Fenster ist wirklich frei — und liegt unter dem fluechtigen Bereich.
  assert(FENSTER_ENDE < FLUECHTIG_AB,
    `1 Fenster ${SMOKE_PORT_BASE}-${FENSTER_ENDE} liegt unter ${FLUECHTIG_AB}`);
  const kollision = festePortsImBestand()
    .filter((t) => t.nr >= SMOKE_PORT_BASE && t.nr <= FENSTER_ENDE);
  // Nur die ersten Treffer nennen: das Failure-Issue haengt nur die letzten 6000
  // Zeichen des Gate-Logs an (deploy.yml) — eine volle Liste draengte den Grund raus.
  const kurz = kollision.slice(0, 5).map((k) => `${k.nr} (${k.datei})`).join(', ')
    + (kollision.length > 5 ? ` … und ${kollision.length - 5} weitere` : '');
  warnPoint(kollision.length === 0, `1 kein fester Port im Fenster${kollision.length ? ': ' + kurz : ''}`);

  // Und die andere Haelfte: die Browser-Specs rechnen ihren Port aus einem festen
  // Band (`27000 + (process.pid % 2000)`). Ein Band, das ins Fenster hineinreicht,
  // trifft die Spec EINSEITIG: der Smoke sieht vor dem Binden nach und weicht aus,
  // die Spec kann das nicht und stirbt an EADDRINUSE. Genau so lag es bis 1269 —
  // `fsk-login-adoption` reichte mit `% 3000` bis 29999, also 1000 Ports tief ins
  // Fenster. Solange nur 20 Smokes daraus zogen, fiel es nicht auf; seit 122
  // daraus ziehen, waere es ein regelmaessiges Zufalls-Rot geworden.
  const baender = specBaender();
  warnPoint(baender.length > 0, `1 Spec-Baender ueberhaupt gefunden (${baender.length})`);
  const imFenster = baender.filter((b) => b.ende >= SMOKE_PORT_BASE && b.start <= FENSTER_ENDE);
  warnPoint(imFenster.length === 0,
    `1 kein Spec-Band im Fenster${imFenster.length ? ': ' + imFenster.map((b) => `${b.start}-${b.ende} (${b.datei})`).join(', ') : ''}`);

  // ── 2/3) Vergabe: im Fenster, bindbar, und nie zweimal dieselbe Zahl. ───────
  // Die zwei Aufrufe kommen NACHEINANDER, bevor einer der beiden gebunden ist —
  // genau die Lage eines Smokes mit zwei Servern. Wuerde erst gebunden, pruefte
  // Fall 3 nur noch, dass ein belegter Port uebersprungen wird (das ist Fall 4),
  // und der Merkzettel im Vergeber duerfte spurlos fehlen.
  const a = await smokePort('1254/a');
  const b = await smokePort('1254/a');
  assert(Number.isInteger(a) && a >= SMOKE_PORT_BASE && a <= FENSTER_ENDE,
    `2 vergebener Port ${a} liegt im Fenster`);
  assert(b !== a, `3 zweiter Aufruf gibt einen anderen Port (${a} → ${b})`);
  const srvA = await belegen(a);
  offen.push(srvA);
  const srvB = await belegen(b);
  offen.push(srvB);
  assert(srvA.address().port === a && srvB.address().port === b,
    '2 beide vergebenen Ports lassen sich wirklich binden');

  // ── 4) Ein belegter Wunsch-Port wird uebersprungen. ─────────────────────────
  // Nachgestellt wird der Fall aus 1177b: der gewuenschte Port ist schon in
  // fremder Hand. Frueher bekam ihn der Schreibende trotzdem (er stand ja fest im
  // Quelltext) und der Smoke fiel mit EADDRINUSE um.
  const hinweis = '1254/besetzt';
  const wunsch = SMOKE_PORT_BASE + (hashPath(hinweis) % SMOKE_PORT_SPAN);
  const blocker = await belegen(wunsch);
  offen.push(blocker);
  const c = await smokePort(hinweis);
  assert(c !== wunsch, `4 belegter Wunsch-Port ${wunsch} wird nicht vergeben (bekam ${c})`);
  assert(c >= SMOKE_PORT_BASE && c <= FENSTER_ENDE, `4 Ausweich-Port ${c} bleibt im Fenster`);
  const srvC = await belegen(c);
  offen.push(srvC);
  assert(srvC.address().port === c, '4 Ausweich-Port ist wirklich frei');

  // ── 5) Der Wunsch-Port haengt am Hinweis. ──────────────────────────────────
  // Kein Muss fuer die Richtigkeit (belegt → naechster freier), aber die Zusage
  // "derselbe Smoke landet wieder auf demselben Port" steht im Kopf von
  // test-port.mjs. Bricht die Ableitung, streuen zwei gleichzeitig laufende
  // Worktrees nicht mehr auseinander — und niemand merkt es.
  const frei = '1254/frei';
  const erwartet = SMOKE_PORT_BASE + (hashPath(frei) % SMOKE_PORT_SPAN);
  const d = await smokePort(frei);
  assert(d === erwartet, `5 freier Wunsch-Port wird genommen (${erwartet})`);

  console.log('\nALL PASS');
} catch (e) {
  failed = true;
  console.error('\n' + (e?.message || e));
} finally {
  for (const srv of offen) { try { await schliessen(srv); } catch { /* egal */ } }
  process.exit(failed ? 1 : 0);
}
