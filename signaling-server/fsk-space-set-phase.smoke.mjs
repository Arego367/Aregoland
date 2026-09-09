// Wächter 1714et — der Phasen-Hebel der Haus-Stufe (`FSK_SPACE_SET_ENABLED`).
//
// ANLASS: Aras hat am 08.09.2026 zweierlei gesagt, und es sind zwei verschiedene
// Dinge. Dass der Weg über einen Menschen bei uns wegfällt, ist DAUERHAFT
// (1714q: „ohne den Weg zu mir. Das wars dann."). Dass ein Gründer die Stufe
// seines Hauses OHNE NACHWEIS wählen darf, ist VERTAGT: „erstmal soll er sich
// frei wählen können, weil wir in Entwicklungsphase sind."
//
// Der Hebel ist die Auflöse-Bedingung dafür — damit niemand daran denken muss,
// wenn die Phase endet. Bis 1714et stand am Endpunkt ausdrücklich „Kein
// Phasen-Hebel"; das war für die eine Hälfte richtig und für die andere falsch.
//
// WARUM DIESER LAUF: Der Hebel steht heute auf AN und tut damit sichtbar nichts.
// Genau die Sorte verrottet unbemerkt — jemand hält ihn für überflüssig und baut
// ihn aus, und gemerkt wird es erst, wenn die Phase endet und die freie Wahl
// still weiterläuft. Gemessen wird darum die AUSGESCHALTETE Stellung.
//
// ══ DIE TRAGENDE ZEILE IST P3, NICHT P1 ═══════════════════════════════════════
// Fällt der Hebel, wird NICHT der Endpunkt gesperrt, sondern nur eine Stufe unter
// 18. Sein Haus wieder ZUzumachen (`[18]`) bleibt jederzeit erlaubt: der
// strengere Stand darf nie an einem Nachweis hängen, sonst säße ein Gründer in
// einer Öffnung fest, die er nicht mehr zurücknehmen kann (S10).
//
// Ohne P3 wäre P2 auch bei einem ganz toten Endpunkt grün — dann belegte der Lauf
// „der Hebel wirkt" mit etwas, das „gar nichts geht mehr" heißt.
//
// ══ WO DER RIEGEL SITZT, UND WARUM DAS HIER MESSBAR IST ═══════════════════════
// Vor dem Gründer-Nachweis, direkt hinter der Form-Prüfung der Menge. Das ist
// Absicht und kein Verstoß gegen die 1266-Reihenfolge: der Riegel liest NICHTS
// am Haus — er beantwortet eine Frage über den Betriebszustand, die für jedes
// Haus dieselbe ist. Ein Alters-Orakel über Dritte entsteht dadurch nicht.
//
// Praktisch heißt das: dieser Lauf braucht weder einen echten Gründer noch ein
// verankertes Haus noch eine gültige Unterschrift. Er misst den Riegel, nicht die
// Umgebung — und die GEGENPROBE steckt im Fehlercode: kommt ein Aufruf am Hebel
// vorbei, endet er in `invalid_signature`, nicht in `space_set_disabled`.
//
// ══ WO ER LÄUFT ══════════════════════════════════════════════════════════════
// Im Deploy-Gate, Phase 1b — die sammelt `signaling-server/*.smoke.mjs` per GLOB
// ein. Er steht darum in keiner Liste, und das ist keine Auslassung: die
// Entscheidung „im Gate" ist hier der Ablage-Ort. Wer ihn woandershin schiebt,
// nimmt ihn aus dem Gate, ohne dass etwas rot wird.
//
// Lauf: `node signaling-server/fsk-space-set-phase.smoke.mjs`

import { spawn } from 'child_process';
import { unlinkSync, existsSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEST_DB = smokeDbPath('fsk-space-set-phase-smoke.db');
const TEST_PORT = String(await smokePort());
const BASE = `http://127.0.0.1:${TEST_PORT}`;

for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

let ok = 0;
let bad = 0;
function check(cond, msg) {
  if (cond) { ok++; console.log(`✓ ${msg}`); }
  else { bad++; console.error(`✗ ${msg}`); }
}

const ausgaben = [];
function startServer(hebelAn) {
  const env = { ...process.env, DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: 'test', S3_BUCKET: '' };
  // Nur die AUS-Stellung wird gesetzt. Die AN-Stellung ist der Vorgabewert und
  // wird ausdrücklich NICHT gesetzt — sonst prüfte P1 eine Umgebungsvariable
  // statt der Vorgabe, und ein gekippter Vorgabewert bliebe unbemerkt.
  if (hebelAn) delete env.AREGOLAND_FSK_SPACE_SET;
  else env.AREGOLAND_FSK_SPACE_SET = '0';
  const child = spawn(process.execPath, [resolve(__dirname, 'server.js')], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', (d) => ausgaben.push(String(d)));
  child.stderr.on('data', (d) => ausgaben.push(String(d)));
  return child;
}

async function warteBereit(timeoutMs = 8000) {
  const bis = Date.now() + timeoutMs;
  while (Date.now() < bis) {
    try {
      const r = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1000) });
      if (r.ok) return true;
    } catch {}
    await new Promise((r) => setTimeout(r, 120));
  }
  return false;
}

/**
 * Ein Aufruf mit ERFUNDENEM Haus und Wegwerf-Unterschrift. Der Hebel steht vor
 * dem Nachweis; kommt der Aufruf an ihm vorbei, fällt er eine Stufe später und
 * sagt das mit einem anderen Fehlercode.
 */
async function setzeStufen(levels) {
  const res = await fetch(`${BASE}/fsk/space-set`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      space_id: 'space-gibt-es-nicht-1714et',
      gruender_id: 'AL-NIEMAND',
      fsk_stufen: levels,
      signature: 'AAAA',
      timestamp: Date.now(),
    }),
  });
  return { status: res.status, json: await res.json().catch(() => ({})) };
}

let child = null;
try {
  // ── Hebel AN (Vorgabewert): die Wahl steht offen ──────────────────────────
  child = startServer(true);
  if (!await warteBereit()) throw new Error('Server (Hebel an) nicht bereit');

  const p1 = await setzeStufen([0, 6]);
  check(p1.json?.error !== 'space_set_disabled',
    `P1 Hebel an (Vorgabe): eine Stufe unter 18 wird NICHT vom Hebel abgewiesen (bekam ${p1.status} ${p1.json?.error})`);
  check(p1.status === 401 && p1.json?.error === 'invalid_signature',
    'P1 sie fällt erst am Gründer-Nachweis — der Riegel liegt also wirklich davor');

  child.kill('SIGTERM');
  await new Promise((r) => setTimeout(r, 400));

  // ── Hebel AUS: die Phase ist beendet ──────────────────────────────────────
  child = startServer(false);
  if (!await warteBereit()) throw new Error('Server (Hebel aus) nicht bereit');

  const p2 = await setzeStufen([0, 6]);
  check(p2.status === 403 && p2.json?.error === 'space_set_disabled',
    `P2 Hebel aus: eine Stufe unter 18 ist nicht mehr frei wählbar (bekam ${p2.status} ${p2.json?.error})`);
  check(typeof p2.json?.message === 'string' && p2.json.message.length > 20,
    'P2 und die Absage nennt ihren Grund (P14), statt still zu scheitern');

  // Die Gegenprobe, ohne die P2 nichts belegt: der Endpunkt lebt weiter.
  const p3 = await setzeStufen([18]);
  check(p3.json?.error !== 'space_set_disabled',
    `P3 GEGENPROBE Hebel aus: das Haus ZUmachen ([18]) bleibt erlaubt (bekam ${p3.status} ${p3.json?.error})`);
  check(p3.status === 401 && p3.json?.error === 'invalid_signature',
    'P3 auch sie fällt erst am Gründer-Nachweis — der Endpunkt ist nicht tot');

  // Und die Form-Prüfung steht weiter VOR dem Hebel: eine Lücke ist eine Lücke,
  // egal in welcher Phase. Sonst verdeckte der Hebel einen Formfehler.
  const p4 = await setzeStufen([0, 12]);
  check(p4.status === 400 && p4.json?.error === 'fsk_levels_invalid',
    `P4 eine Lücke fällt weiter an der Form, nicht am Hebel (bekam ${p4.status} ${p4.json?.error})`);
} catch (e) {
  bad++;
  console.error('\n' + (e?.stack || String(e)));
  if (ausgaben.length) console.error('--- Server-Ausgabe ---\n' + ausgaben.join('').slice(-2000));
} finally {
  try { child?.kill('SIGTERM'); } catch {}
  for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
    try { if (existsSync(p)) unlinkSync(p); } catch {}
  }
}

console.log(bad === 0 ? `\n${ok} Prüfungen bestanden.` : `\n${bad} Prüfung(en) FEHLGESCHLAGEN.`);
process.exit(bad === 0 ? 0 : 1);
