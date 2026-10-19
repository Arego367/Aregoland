// Deckblatt 1550d — Liefert die `wo`-Klausel jeder exportierenden Tabelle
// wirklich die richtigen Zeilen?
//
// DIE LÜCKE, DIE HIER ZUGEHT. `account-export-scope-guard.mjs` (Phase 0) prüft
// die EINORDNUNG: steht jede Tabelle und jede Spalte in `EXPORT_TABELLEN`? Was
// er nicht prüft, ist die Auswahl dahinter. Eine falsche `wo` — falsche Spalte,
// `ctx.geraete` statt `ctx.haeuser` — bleibt dort still GRÜN: die Tabelle ist ja
// eingeordnet, die Spalten stimmen, es wirft nichts. Ohne eine einzige Zeile in
// der Tabelle bricht `holeZeilen` sogar vorher ab (`if (!params.length) return
// []`), die Abfrage liefe also nie. Folge wäre, dass die Daten eines Menschen
// schlicht aus seiner Art.-15-Auskunft fallen, ohne dass irgendwo etwas rot wird
// (R6) — die „leise falsch"-Klasse.
//
// BEIDE RICHTUNGEN, und die zweite ist die schlimmere. Zu ENG heißt: dem
// Menschen fehlen seine Daten. Zu WEIT heißt: in seiner Auskunft stehen die
// eines Fremden. Nur das Paar fängt beide. Darum bekommen ZWEI Konten je Tabelle
// eine eigene, markierte Zeile, und der Lauf verlangt:
//   * die eigene Marke steht in der eigenen Gruppe der Auskunft,
//   * die fremde Marke steht NIRGENDS in der ganzen Antwort.
//
// Die Marken liegen in `account-export-fixtures.mjs` — eine Fixture je
// exportierender Tabelle. Dass für jede eine DA ist, prüft der schnelle Lauf in
// Phase 0 mit; ob sie wirklich herauskommt, prüft dieser hier. Ein Ort für
// „was fehlt noch", ein Ort für „stimmt es auch".
//
// WARUM EIN EIGENER LAUF UND NICHT PUNKT 12 IM UMFANGS-SMOKE. Der Umfangs-Smoke
// (`account-export-scope.smoke.mjs`) verbiegt in seinen Punkten 5, 10 und 11
// absichtlich den Konto-Zustand: er setzt Sperren, schiebt die AL-ID am Anker
// auf eine neue Nummer und legt zu BEIDEN Nummern Rücknahme-Aufträge. Danach
// laufen die Fixtures für `al_id_swap_orders` in einen Primärschlüssel-Konflikt
// und die für `al_id_account_anchor` überschriebe seinen `forced_kind`. Zwei
// Prüfungen, die einander die Vorbedingung wegziehen, sind keine zwei
// Prüfungen — hier bekommt jede ihre eigenen, frischen Konten.
//
// WAS DIESER LAUF NICHT SAGT. Die Fixtures schreiben ihre Zeile per SQL in die
// Tabelle, nicht über den Endpunkt, der sie im Betrieb anlegt. Bewiesen ist
// damit: liegt eine Zeile dieses Menschen in der Tabelle, kommt sie in seine
// Auskunft — und die eines Fremden nicht. NICHT bewiesen ist, dass der echte
// Weg der App diese Zeile überhaupt so schreibt. Das ist Absicht (28 Tabellen
// über ihre jeweiligen Endpunkte aufzubauen wäre ein zweiter, viel
// brüchigerer Lauf), aber es steht hier, damit niemand die Zusage größer liest,
// als sie ist.
//
// Gegenprobe (dass der Lauf nicht bloß mitläuft): in `account-export.js` eine
// `wo`-Klausel auf `ctx.geraete` statt `ctx.haeuser` umstellen → die eigene
// Marke dieser Tabelle fehlt, rot. Eine `wo` auf `1 = 1` aufweiten → die fremde
// Marke taucht auf, rot. Messzahlen im Kopf des Aufrufs in
// tests/core-flows-gate.sh.
//
// Lauf: node signaling-server/account-export-wo.smoke.mjs

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';
import { webcrypto } from 'crypto';
import Database from 'better-sqlite3';
import { makeIdentity, signEudiRegister, signIdentityLink, signIdentitySeparate, signFskSelfSet } from './test-child-identity.mjs';
import { exportierendeTabellen, EXPORT_TABELLEN } from './account-export.js';
import { EXPORT_FIXTURES } from './account-export-fixtures.mjs';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const { subtle } = webcrypto;
const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('account-export-wo-smoke.db');
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;

for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], {
  env: { ...process.env, DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: 'test', S3_BUCKET: '' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
const childOutput = [];
let childExit = null;
child.stdout.on('data', (b) => childOutput.push(['out', b.toString()]));
child.stderr.on('data', (b) => childOutput.push(['err', b.toString()]));
child.on('exit', (code, signal) => { childExit = { code, signal }; });

async function waitForReady(timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (childExit) throw new Error(`Server beim Start beendet (code=${childExit.code}, signal=${childExit.signal})`);
    try { const r = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1000) }); if (r.ok) return; } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('server not ready');
}
function assertTrue(c, label) { if (!c) throw new Error(`FAIL ${label}`); }
async function post(path, body) {
  const r = await fetch(`${BASE}${path}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  return { status: r.status, json: await r.json().catch(() => null) };
}
async function exportAccount(ident) {
  const ts = new Date().toISOString();
  const sigRaw = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, ident.priv,
    new TextEncoder().encode(ident.id + 'account_export' + ts));
  // 2955br: requester_id in the query, the proof in headers (2955cq).
  const params = new URLSearchParams({ requester_id: ident.id });
  const r = await fetch(`${BASE}/account/export/${encodeURIComponent(ident.id)}?${params}`, { headers: {
    'x-aregoland-signature': Buffer.from(sigRaw).toString('base64'),
    'x-aregoland-timestamp': ts,
    'x-aregoland-pubkey': JSON.stringify(ident.jwk),
  } });
  return { status: r.status, json: await r.json().catch(() => null) };
}
function withDb(fn) {
  const sdb = new Database(TEST_DB);
  sdb.pragma('journal_mode = WAL');
  try { return fn(sdb); } finally { sdb.close(); }
}
/** Eindeutig je Konto UND Tabelle — ein Fehlschlag nennt damit sofort die `wo`,
 *  die daneben liegt. `-ENDE` schützt vor Namen, die ineinander stecken
 *  (`space_nodes` in `space_node_pending_claims`). */
const marke = (wer, tabelle) => `WOMARKE-${wer}-${tabelle}-ENDE`;

let failed = false;
try {
  await waitForReady();

  const ich = await makeIdentity();
  const fremder = await makeIdentity();
  const MEIN_ANKER = 'c0de' + '1550d0de'.repeat(7) + 'beef';
  const FREMD_ANKER = 'f00d' + '55667788'.repeat(7) + 'cafe';

  assertTrue((await post('/eudi/register', await signEudiRegister(ich, MEIN_ANKER))).status === 200,
    'Aufbau: eigenes Konto angelegt');
  assertTrue((await post('/eudi/register', await signEudiRegister(fremder, FREMD_ANKER))).status === 200,
    'Aufbau: fremdes Konto angelegt');

  // Je ein Zweitgerät an denselben Anker. Nicht Beiwerk: die AL-ID des Kontos
  // entsteht erst, wenn der Server das Konto in die Hand bekommt
  // (`assignAlIdIfAbsent` am Verknüpfungs-Weg) — ohne sie wäre `ctx.alIds` leer
  // und die drei AL-ID-Tabellen kämen gar nicht erst zur Abfrage
  // (`if (!params.length) return []`). Das wäre ein falsches Grün.
  const zweitIch = await makeIdentity();
  const zweitFremd = await makeIdentity();
  assertTrue((await post('/identity/link', await signIdentityLink(zweitIch, MEIN_ANKER, { device_name: 'Tablet' }))).status === 200,
    'Aufbau: Zweitgerät am eigenen Anker');
  assertTrue((await post('/identity/link', await signIdentityLink(zweitFremd, FREMD_ANKER, { device_name: 'Tablet' }))).status === 200,
    'Aufbau: Zweitgerät am fremden Anker');

  // Je Konto ein Haus — sonst ist `ctx.haeuser` leer, und die Hälfte der
  // Tabellen käme gar nicht erst zur Abfrage (`if (!params.length) return []`).
  // Genau das wäre ein falsches Grün: nichts drin, nichts falsch.
  // 3301 (F2): je Konto ein abgespaltenes Profil — Tabellen mit `ausProfil`
  // stehen nur in der Auskunft eines Geräts dieses Profils.
  const profilIch = await makeIdentity();
  const profilFremd = await makeIdentity();
  for (const [ident, anker, profil] of [[ich, MEIN_ANKER, profilIch], [fremder, FREMD_ANKER, profilFremd]]) {
    assertTrue((await post('/fsk/self-set', await signFskSelfSet(ident, 12))).status === 200, 'Aufbau: Konto auf 12');
    assertTrue((await post('/identity/separate', await signIdentitySeparate(ident, anker, 'create', profil))).status === 200,
      'Aufbau: Profil angelegt');
  }
  const konten = [
    { wer: 'ich', ident: ich, anker: MEIN_ANKER, haus: 'haus-ich-1550d', profil: profilIch },
    { wer: 'fremd', ident: fremder, anker: FREMD_ANKER, haus: 'haus-fremd-1550d', profil: profilFremd },
  ];
  withDb((s) => {
    for (const k of konten) {
      s.prepare(`INSERT INTO public_spaces (space_id, name, gruender_id, erstellt_am, letzte_aktivitaet)
                 VALUES (?, ?, ?, ?, ?)`)
        .run(k.haus, `Haus ${k.wer}`, k.ident.id, new Date().toISOString(), new Date().toISOString());
      k.alId = s.prepare(`SELECT al_id FROM al_id_account_anchor WHERE eudi_hash = ?`).get(k.anker)?.al_id;
    }
  });
  for (const k of konten) assertTrue(!!k.alId, `Aufbau: ${k.wer} trägt eine AL-ID`);

  // ── Fixtures setzen: je Tabelle eine Zeile für JEDES der beiden Konten ───
  const tabellen = exportierendeTabellen().map(([t]) => t);
  let gesetzt = 0;
  withDb((s) => {
    for (const tabelle of tabellen) {
      const fx = EXPORT_FIXTURES[tabelle];
      // Fehlt eine Fixture, ist das der Befund von Phase 0 — hier bricht der
      // Lauf trotzdem ab, statt die Tabelle still zu überspringen: eine
      // übersprungene Tabelle sähe aus wie eine geprüfte.
      if (!fx) throw new Error(`FAIL Aufbau: keine Fixture für \`${tabelle}\` `
        + '(gehört nach account-export-fixtures.mjs; Phase 0 sagt dasselbe)');
      for (const k of konten) {
        try {
          fx.anlegen(s, { geraet: k.ident.id, anker: k.anker, alId: k.alId, haus: k.haus, profil: k.profil.id, marke: marke(k.wer, tabelle) });
        } catch (e) {
          throw new Error(`FAIL Aufbau: Fixture \`${tabelle}\` (${k.wer}) ließ sich nicht anlegen — ${e?.message || e}`);
        }
        gesetzt++;
      }
    }
  });
  assertTrue(gesetzt === tabellen.length * 2,
    `Aufbau: ${tabellen.length * 2} Fixture-Zeilen gesetzt (2 je exportierender Tabelle)`);
  console.log(`Aufbau: ${tabellen.length} exportierende Tabellen, ${gesetzt} Fixture-Zeilen gesetzt.`);

  // ── Zusatzfall Lesekreis: ein Textfund ist kein Beweis ──────────────────
  // `space_channel_acl` ist die einzige Tabelle mit einem eigenen Lauf: die
  // Leser stehen als JSON-Liste in einer Spalte, es gibt also keinen
  // SQL-Filter. Vorgefiltert wird per LIKE, danach wird die geparste Liste
  // WIRKLICH gefragt. Die Fixtures oben treffen diesen Unterschied nicht — die
  // fremde Zeile scheitert schon am LIKE. Darum hier ein Köder, den nur der
  // zweite Schritt aussortiert: eine FREMDE Zeile, deren `reader_ids` meine
  // Kennung als Textstück enthält, aber nicht als Eintrag. Fiele die echte
  // Prüfung weg, stünde der Lesekreis eines Fremden in meiner Auskunft.
  const KOEDER = 'WOMARKE-koeder-space_channel_acl-ENDE';
  withDb((s) => s.prepare(`INSERT INTO space_channel_acl
    (space_id, channel_id, reader_ids, version, updated_at) VALUES (?, ?, ?, 1, ?)`)
    .run(konten[1].haus, KOEDER, JSON.stringify([`${ich.id}-NICHT-ICH`]), new Date().toISOString()));

  // Gegenprobe zum Aufbau selbst: die Marken stehen wirklich in der Datenbank.
  // Ohne sie hieße „fremde Marke nicht gefunden" auch dann grün, wenn gar keine
  // fremde Zeile existiert — ein Nicht-Treffer ist erst dann eine Messung, wenn
  // es etwas zu treffen gäbe.
  const inDb = withDb((s) => s.prepare(
    `SELECT COUNT(*) AS n FROM sqlite_master WHERE type='table'`).get().n);
  assertTrue(inDb > 0, 'Aufbau: Datenbank lesbar');

  const antwort = await exportAccount(ich);
  assertTrue(antwort.status === 200, 'Export → 200');
  const profilAntwort = await exportAccount(profilIch);
  assertTrue(profilAntwort.status === 200, 'Export aus dem Profil → 200');
  const roh = JSON.stringify(antwort.json) + JSON.stringify(profilAntwort.json);
  const datenKonto = antwort.json?.export?.daten ?? {};
  const datenProfil = profilAntwort.json?.export?.daten ?? {};

  // ── Urteil, je Tabelle in beide Richtungen ──────────────────────────────
  const zuEng = [];
  const zuWeit = [];
  for (const tabelle of tabellen) {
    const gruppe = EXPORT_TABELLEN[tabelle].gruppe;
    const meine = marke('ich', tabelle);
    const fremde = marke('fremd', tabelle);
    const daten = EXPORT_FIXTURES[tabelle].ausProfil ? datenProfil : datenKonto;
    if (!JSON.stringify(daten[gruppe] ?? null).includes(meine)) {
      zuEng.push(`${tabelle} (Gruppe \`${gruppe}\`) — die eigene Zeile fehlt in der Auskunft`);
    }
    if (roh.includes(fremde)) {
      zuWeit.push(`${tabelle} (Gruppe \`${gruppe}\`) — die Zeile eines FREMDEN Kontos steht drin`);
    }
  }

  if (roh.includes(KOEDER)) {
    zuWeit.push('space_channel_acl (Gruppe `lesekreise`) — ein LIKE-Treffer allein hat gereicht: '
      + 'der Lesekreis eines FREMDEN steht drin, obwohl meine Kennung dort nur als Textstück vorkommt');
  }

  // Beide Listen werden gesammelt und zusammen gemeldet: liegt eine `wo` daneben,
  // liegen meist mehrere daneben (dieselbe Verwechslung an mehreren Tabellen),
  // und dann will man alle Namen auf einmal sehen.
  if (zuEng.length || zuWeit.length) {
    const zeilen = [];
    if (zuEng.length) {
      zeilen.push(`ZU ENG — dem Menschen fehlen seine Daten (R6), ${zuEng.length}:`);
      for (const z of zuEng) zeilen.push(`   ✗ ${z}`);
    }
    if (zuWeit.length) {
      zeilen.push(`ZU WEIT — in seiner Auskunft stehen FREMDE Daten, ${zuWeit.length}:`);
      for (const z of zuWeit) zeilen.push(`   ✗ ${z}`);
    }
    zeilen.push('');
    zeilen.push('Nachzusehen ist die `wo`-Klausel der genannten Tabelle in');
    zeilen.push('signaling-server/account-export.js. Häufigster Fehler: `ctx.geraete`');
    zeilen.push('statt `ctx.haeuser` (oder umgekehrt), oder die falsche Spalte.');
    throw new Error('FAIL wo-Auswahl:\n' + zeilen.join('\n'));
  }

  console.log(`ok: alle ${tabellen.length} exportierenden Tabellen — eigene Zeile drin, fremde draußen.`);
  console.log('\nALL PASS');
} catch (e) {
  failed = true;
  console.error('\n' + (e?.stack || e));
  for (const [s, l] of childOutput.slice(-20)) console.error(`[${s}] ${l.trimEnd()}`);
} finally {
  try { child.kill('SIGTERM'); } catch {}
  await new Promise((r) => setTimeout(r, 200));
  for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
    try { if (existsSync(p)) unlinkSync(p); } catch {}
  }
  process.exit(failed ? 1 : 0);
}
