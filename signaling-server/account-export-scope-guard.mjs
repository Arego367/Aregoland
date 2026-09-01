// Deckblatt 1550b — Die Einordnungs-Prüfung als eigener, schneller Lauf.
//
// WAS HIER GEPRÜFT WIRD, ZWEIERLEI:
//
//   1. Dass JEDE Tabelle der Datenbank und JEDE Spalte jeder exportierenden
//      Tabelle in `EXPORT_TABELLEN` (account-export.js) eingeordnet ist. Wer
//      eine Tabelle oder Spalte anlegt, muss sagen, ob sie in die
//      Art.-15-Auskunft gehört — er kann es nicht vergessen, weil sonst dieser
//      Lauf rot wird. Das ist der Ersatz für `SELECT *` (S12: unmöglich machen
//      statt verbieten).
//   2. Dass für jede exportierende Tabelle eine Fixture hinterlegt ist
//      (`account-export-fixtures.mjs`) — nur die ANWESENHEIT, eine statische
//      Frage ohne Seed. Ob die `wo`-Klausel dahinter wirklich die richtigen
//      Zeilen liefert, misst der langsame Lauf `account-export-wo.smoke.mjs`.
//
// Beides zusammen, weil „neue Tabelle" seit 1550d beides bedeutet: einordnen
// UND Fixture schreiben. Fiele das zweite erst in Phase 1b auf, wäre das genau
// der Stau, gegen den dieser Lauf gebaut ist — nur an einer neuen Stelle. EIN
// Ort für die Frage „was fehlt noch", nicht zwei.
//
// WARUM ER HIER STEHT UND NICHT MEHR IM SMOKE. Diese Prüfung lag als Punkt 1
// in `account-export-scope.smoke.mjs` und lief damit in Phase 1b des Gates,
// hinter ~117 Server-Smokes. Dreimal hat genau diese vergessene Einordnung den
// GANZEN Deploy angehalten — Fehler #82 (`device_suspension`), #98
// (`al_id_swap_orders`, 14 Commits unsichtbar), #102 (`space_domains` +
// `public_space_urls.art`, drei Commits hintereinander). Nach A20 wird bei der
// dritten Reparatur an derselben Stelle die BAUFORM geändert, nicht noch ein
// Riegel gesetzt: der Lauf zieht nach Phase 0, fällt dort in Sekunden statt in
// Minuten auf, und er nennt ALLE Lücken auf einmal statt beim ersten
// abzubrechen.
//
// Das war die zweite Schärfe: `assertEq` im Smoke wirft, also brach Punkt 1a
// (fehlende Tabelle) ab, bevor 1c die Spalten überhaupt ansah. In 1538 lag
// hinter der fehlenden Tabelle noch eine fehlende Spalte — wer nur den
// gemeldeten Namen eintrug, pushte in dasselbe rote Gate zurück. Darum sammelt
// dieser Lauf und urteilt erst am Ende.
//
// UND ER NIMMT ARBEIT AB, statt nur zu klagen: zu jeder fehlenden Tabelle
// stehen ihre ECHTEN Spalten da, dazu die drei möglichen Eintragsformen zum
// Einsetzen. Aus einem stehenden Deploy wird damit ein Einfügen.
//
// WARUM EIN SERVER-START. Das Schema entsteht in `initDb()` in server.js (49
// CREATE-TABLE-Blöcke, dazu Umbenennungen und Migrationen); es gibt keine
// zweite Quelle dafür. Ein statischer Griff ins Skript wäre eine Muster-Suche
// auf Quelltext — genau die Sorte Prüfung, die beim nächsten Umbau still
// falsch wird. Also wird der Server auf eine LEERE Wegwerf-Datenbank gebootet
// und das ECHTE Schema gelesen. Nachgemessen (01.09.2026): auf leerer Datenbank
// stehen danach 44 Tabellen, und das sind genau die 44 aus EXPORT_TABELLEN —
// es gibt keine Tabelle, die erst beim Benutzen entsteht und die ein frischer
// Boot übersähe. Kein Seeding, kein Konto, kein Browser.
//
// WANN DAS SCHEMA FERTIG IST. Heute steht `await initDb()` VOR
// `server.listen(...)` (server.js) — wer auf `/api/health` wartet, hat das
// vollständige Schema. Der Lauf verlässt sich NICHT darauf, denn diese
// Reihenfolge erzwingt hier niemand: er liest das Schema so lange im Abstand
// von 200 ms, bis zwei Lesungen GLEICH und nicht leer sind. Ohne das hängt das
// Urteil an einer Reihenfolge, die ein späterer Umbau still drehen kann — und
// ein halb gelesenes Schema meldete Dutzende „erfundene Tabellen", also eine
// falsche Antwort statt eines Abbruchs. Nachgemessen mit genau diesem Mutanten
// (initDb per setTimeout hinter listen geschoben): mit der Wartezeit 3/3 grün,
// ohne sie 3/3 Abbruch an einer Datenbank-Datei, die es noch gar nicht gab.
//
// Die Gegenproben (dass der Lauf nicht bloß mitläuft) und alle Messzahlen
// stehen im Kopf des Aufrufs in tests/core-flows-gate.sh.
//
// Lauf: node signaling-server/account-export-scope-guard.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import Database from 'better-sqlite3';
import { EXPORT_TABELLEN, exportierendeTabellen } from './account-export.js';
import { EXPORT_FIXTURES } from './account-export-fixtures.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('account-export-scope-guard.db');
const DB_DATEIEN = [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm'];

function raeumeDb() {
  for (const p of DB_DATEIEN) { try { if (existsSync(p)) unlinkSync(p); } catch {} }
}

/** Das Schema so lesen, wie es wirklich in der Datei steht. */
function leseSchema() {
  const sdb = new Database(TEST_DB, { readonly: true });
  try {
    const tabellen = sdb
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
      .all().map((r) => r.name);
    const spalten = {};
    for (const t of tabellen) spalten[t] = sdb.prepare(`PRAGMA table_info("${t}")`).all().map((r) => r.name);
    return { tabellen, spalten };
  } finally { sdb.close(); }
}

/**
 * Die drei Eintragsformen, fertig zum Einsetzen. Der `wo`-Vorschlag richtet sich
 * nach den echten Spalten der Tabelle: `sammleKontoKontext` liefert `geraete`,
 * `haeuser`, `alIds`, `erzwungeneWorte` und `anker`.
 */
function eintragsVorschlag(tabelle, spalten) {
  const hat = (c) => spalten.includes(c);
  const wo = hat('device_id') ? `wo: (ctx) => ({ sql: inListe('device_id', ctx.geraete), params: ctx.geraete }),`
    : hat('space_id') ? `wo: (ctx) => ({ sql: inListe('space_id', ctx.haeuser), params: ctx.haeuser }),`
    : hat('al_id') ? `wo: (ctx) => ({ sql: inListe('al_id', ctx.alIds), params: ctx.alIds }),`
    : `wo: (ctx) => ({ sql: inListe('<spalte>', ctx.geraete), params: ctx.geraete }), // Spalte selbst wählen`;
  const liste = spalten.map((c) => `'${c}'`).join(', ');
  return [
    '    a) Sie gehört in die Auskunft:',
    `       ${tabelle}: {`,
    `         gruppe: '${tabelle}',`,
    `         beschreibung: '<ein Satz, mind. 20 Zeichen: was hier über den Menschen steht>',`,
    `         ${wo}`,
    `         spalten: [${liste}],`,
    '         weggelassen: {},',
    '       },',
    '',
    '    b) Nur als Kategorie nennen (der Sperren-Fall):',
    `       ${tabelle}: { nur_kategorie: '<Grund>' },`,
    '',
    '    c) Gar nicht in den Export:',
    `       ${tabelle}: { nicht_im_export: '<Grund: warum steht hier nichts über einen Menschen>' },`,
  ];
}

let fehlgeschlagen = false;
let child = null;
const kindAusgabe = [];
let kindEnde = null;

try {
  raeumeDb();
  const PORT = await smokePort();
  const BASE = `http://127.0.0.1:${PORT}`;
  child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
    env: { ...process.env, DB_PATH: TEST_DB, PORT, NODE_ENV: 'test', S3_BUCKET: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', (b) => kindAusgabe.push(['out', b.toString()]));
  child.stderr.on('data', (b) => kindAusgabe.push(['err', b.toString()]));
  child.on('exit', (code, signal) => { kindEnde = { code, signal }; });

  // 1) Warten, bis der Server antwortet.
  const frist = Date.now() + 20000;
  let bereit = false;
  while (Date.now() < frist) {
    if (kindEnde) throw new Error(`Server beim Start beendet (code=${kindEnde.code}, signal=${kindEnde.signal})`);
    try {
      const r = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1000) });
      if (r.ok) { bereit = true; break; }
    } catch {}
    await new Promise((r) => setTimeout(r, 50));
  }
  if (!bereit) throw new Error('Server ist nicht hochgekommen — das Schema konnte nicht gelesen werden.');

  // 2) Warten, bis das Schema STEHT: zwei GLEICHE, nicht leere Lesungen
  //    hintereinander. Nicht Vorsicht um ihrer selbst willen — ohne das hängt
  //    das Urteil an der Reihenfolge in server.js (`await initDb()` steht heute
  //    VOR `server.listen`), die hier niemand erzwingt. Nachgemessen mit genau
  //    diesem Mutanten (initDb hinter listen geschoben): ohne die Wartezeit
  //    3/3 Abbruch an einer Datenbank-Datei, die es noch gar nicht gab.
  //
  //    Und ein LEERES Ergebnis gilt nie als „alles eingeordnet": null Tabellen
  //    heisst, dass nichts gemessen wurde, nicht dass nichts fehlt. Sonst wäre
  //    ein halber Server-Start die zuversichtlichste Entwarnung.
  let schema = null;
  let ruhig = false;
  while (Date.now() < frist) {
    let jetzt = null;
    try { if (existsSync(TEST_DB)) jetzt = leseSchema(); } catch { /* Datei entsteht gerade */ }
    if (jetzt && jetzt.tabellen.length > 0 && schema
        && JSON.stringify(jetzt) === JSON.stringify(schema)) { schema = jetzt; ruhig = true; break; }
    schema = jetzt;
    await new Promise((r) => setTimeout(r, 200));
  }
  if (!ruhig) {
    throw new Error('Das Schema kam nicht zustande (gelesen: '
      + (schema ? `${schema.tabellen.length} Tabellen` : 'keine Datenbank-Datei')
      + '). Ein leeres Ergebnis ist hier kein „alles eingeordnet", sondern ein Messfehler.');
  }

  // ── Alle Lücken sammeln, keine wirft ────────────────────────────────────
  const luecken = [];
  const echteTabellen = schema.tabellen;

  for (const t of echteTabellen) {
    if (t in EXPORT_TABELLEN) continue;
    const s = schema.spalten[t] ?? [];
    luecken.push([
      `Tabelle \`${t}\` steht in der Datenbank, aber nicht in EXPORT_TABELLEN`,
      '    (signaling-server/account-export.js).',
      '',
      `    Ihre echten Spalten: ${s.join(', ') || '(keine)'}`,
      '',
      '    Trag EINE der drei Formen ein:',
      '',
      ...eintragsVorschlag(t, s),
    ].join('\n'));
  }

  for (const t of Object.keys(EXPORT_TABELLEN)) {
    if (echteTabellen.includes(t)) continue;
    luecken.push([
      `Tabelle \`${t}\` steht in EXPORT_TABELLEN, gibt es aber nicht`,
      '    (Tippfehler, oder die Tabelle wurde entfernt und der Eintrag blieb stehen).',
      '',
      `    Nimm den Eintrag \`${t}\` aus EXPORT_TABELLEN heraus.`,
    ].join('\n'));
  }

  for (const [tabelle, eintrag] of exportierendeTabellen()) {
    const echt = schema.spalten[tabelle];
    if (!echt) continue; // Tabelle gibt es gar nicht — steht schon oben.
    const eingeordnet = [...eintrag.spalten, ...Object.keys(eintrag.weggelassen ?? {})];
    const nichtEingeordnet = echt.filter((c) => !eingeordnet.includes(c));
    const erfunden = eingeordnet.filter((c) => !echt.includes(c));
    if (nichtEingeordnet.length) {
      luecken.push([
        `Tabelle \`${tabelle}\` exportiert, aber diese Spalten sind nicht eingeordnet:`,
        `    ${nichtEingeordnet.join(', ')}`,
        '',
        '    Jede kommt entweder in `spalten` (dann steht sie in der Auskunft) oder',
        '    in `weggelassen` mit Grund (mind. 10 Zeichen, damit die Entscheidung',
        '    nachlesbar bleibt):',
        '',
        `       spalten: [..., ${nichtEingeordnet.map((c) => `'${c}'`).join(', ')}],`,
        '       weggelassen: {',
        ...nichtEingeordnet.map((c) => `         ${c}: '<Grund>',`),
        '       },',
      ].join('\n'));
    }
    if (erfunden.length) {
      luecken.push([
        `Tabelle \`${tabelle}\`: diese eingeordneten Spalten gibt es gar nicht:`,
        `    ${erfunden.join(', ')}`,
        '',
        `    Echte Spalten sind: ${echt.join(', ')}`,
        '',
        '    Nimm sie aus `spalten`/`weggelassen` heraus oder korrigier den Namen.',
      ].join('\n'));
    }
    const ohneGrund = Object.entries(eintrag.weggelassen ?? {})
      .filter(([, grund]) => typeof grund !== 'string' || grund.trim().length < 10)
      .map(([sp]) => sp);
    if (ohneGrund.length) {
      luecken.push([
        `Tabelle \`${tabelle}\`: diese weggelassenen Spalten nennen keinen Grund:`,
        `    ${ohneGrund.join(', ')}`,
        '',
        '    Ein leeres Feld wäre eine Entscheidung, die niemand mehr nachlesen kann.',
        '    Schreib je Spalte einen Satz (mind. 10 Zeichen), warum sie draussen bleibt.',
      ].join('\n'));
    }
  }

  // ── Fixture je exportierender Tabelle: ist eine hinterlegt? ──────────────
  // NUR die Anwesenheit, und das mit Absicht hier: es ist eine statische Frage,
  // kein Seed, keine Sekunde extra. Ob die `wo`-Klausel dahinter wirklich die
  // richtigen Zeilen liefert, misst der langsame Lauf
  // (`account-export-scope.smoke.mjs`, Punkt 12).
  //
  // Warum sie trotzdem HIER steht und nicht dort: verlangt der Smoke je
  // exportierender Tabelle eine Fixture, dann heißt „neue Tabelle" ab sofort
  // einordnen UND Fixture schreiben. Fiele die fehlende Fixture erst in Phase 1b
  // hinter ~117 Smokes auf, wäre das genau der Stau, gegen den dieser Lauf
  // gebaut ist — nur an einer neuen Stelle. Ein Ort für die Frage „was fehlt
  // noch", nicht zwei.
  for (const [tabelle, eintrag] of exportierendeTabellen()) {
    const fx = EXPORT_FIXTURES[tabelle];
    if (fx && typeof fx.anlegen === 'function' && typeof fx.markeIn === 'string') continue;
    const echt = schema.spalten[tabelle] ?? [];
    const vorschlag = eintrag.spalten.find((c) => echt.includes(c)) ?? '<exportierte Spalte>';
    luecken.push([
      `Tabelle \`${tabelle}\` exportiert, hat aber keine brauchbare Fixture`,
      '    (signaling-server/account-export-fixtures.mjs).',
      '',
      fx ? '    Der Eintrag ist da, aber unvollständig — es braucht `anlegen` (Funktion) und `markeIn` (Text).'
         : '    Es gibt gar keinen Eintrag.',
      '',
      '    Ohne sie prüft niemand, ob die `wo`-Klausel dieser Tabelle wirklich die',
      '    richtigen Zeilen liefert: eine falsche `wo` bleibt hier grün (die Tabelle',
      '    IST ja eingeordnet), und die Daten des Menschen fallen still aus seiner',
      '    Art.-15-Auskunft (R6).',
      '',
      '    Trag eine Zeile ein, die dem Konto `k` gehört, und leg `k.marke` in eine',
      '    EXPORTIERTE Spalte:',
      '',
      `       ${tabelle}: {`,
      `         markeIn: '${vorschlag}',`,
      `         anlegen: (db, k) => db.prepare(\`INSERT INTO ${tabelle} (…) VALUES (…)\`)`,
      '           .run(/* … */ k.marke /* … */),',
      '       },',
    ].join('\n'));
  }

  // ── Urteil ───────────────────────────────────────────────────────────────
  const exportierend = exportierendeTabellen();
  const spaltenZahl = exportierend.reduce(
    (n, [, e]) => n + e.spalten.length + Object.keys(e.weggelassen ?? {}).length, 0);

  if (luecken.length) {
    fehlgeschlagen = true;
    const strich = '─'.repeat(72);
    console.error(`\n${strich}`);
    console.error(` EXPORT-EINORDNUNG UNVOLLSTÄNDIG — ${luecken.length} `
      + `${luecken.length === 1 ? 'Lücke' : 'Lücken'}`);
    console.error(strich);
    console.error('\nJede Tabelle und jede Spalte der Datenbank muss in EXPORT_TABELLEN');
    console.error('(signaling-server/account-export.js) eingeordnet sein: gehört sie in die');
    console.error('Art.-15-Auskunft des Menschen oder nicht? Hier steht ALLES, was heute fehlt —');
    console.error('trag es in EINEM Zug nach, dann ist der Lauf grün.\n');
    luecken.forEach((l, i) => console.error(`[${i + 1}] ${l}\n`));
    console.error(strich);
  } else {
    console.log(`Export-Einordnung vollständig: ${echteTabellen.length} Tabellen geprüft, `
      + `${exportierend.length} davon exportierend, ${spaltenZahl} Spalten eingeordnet, `
      + `${exportierend.length} Fixtures hinterlegt.`);
  }
} catch (e) {
  fehlgeschlagen = true;
  console.error('\n' + (e?.stack || e));
  for (const [s, l] of kindAusgabe.slice(-20)) console.error(`[${s}] ${l.trimEnd()}`);
} finally {
  try { child?.kill('SIGTERM'); } catch {}
  await new Promise((r) => setTimeout(r, 200));
  raeumeDb();
  process.exit(fehlgeschlagen ? 1 : 0);
}
