// Das Werkzeug von Hand für die Gründer-Übertragung (1617 Schritt D, Card 6.117).
//
// WARUM DAS EINEN EIGENEN LAUF BRAUCHT, obwohl der Endpunkt dahinter in
// `space-founder-transfer.smoke.mjs` schon gemessen ist:
//
//   Der Antrag ist eine SACKGASSE, wenn ihn niemand ausführen kann — das ist
//   die ausdrückliche Bedingung an diesem Bau („Ein Antrag, den niemand
//   ausführen kann, ist schlimmer als kein Antrag"). Ausgeführt wird er einzig
//   mit `space-founder-transfer.mjs`, und der Wrapper hat seine eigenen Wege,
//   kaputtzugehen: falscher Pfad im Image, umbenannte Umgebungs-Variable,
//   geänderte Antwort-Form des Endpunkts, ein Fehler ohne Grund. Nichts davon
//   sieht der Endpunkt-Lauf — dort bleibt alles grün, und gemerkt würde es erst
//   an dem Tag, an dem ein Mensch wirklich einen Antrag entscheiden soll.
//
// WAS ZUGESICHERT WIRD:
//   1. `liste` zeigt den offenen Antrag samt seinem Zustand.
//   2. Die drei Absagen tragen ihren Grund und nicht bloß einen Code (**P14**):
//      zu kurzer Prüf-Satz, fehlende Antrag-Nummer, unbekannter Befehl.
//   3. `freigeben` sagt ausdrücklich, dass damit NOCH NICHTS übertragen ist —
//      und der Anker steht danach nachweislich noch beim alten Gründer. Das ist
//      der Kern der Bauform: unsere Freigabe legt nur bereit, annehmen muss der
//      künftige Gründer selbst (1521ag).
//   4. Ein schon entschiedener Antrag wird abgewiesen, mit Erklärung.
//   5. Ohne Token wird gar nichts erst versucht; ein falsches Token bekommt
//      seine eigene Erklärung (nicht dieselbe wie ein fehlendes).
//   6. Ein nicht erreichbarer Server nennt seinen Grund, statt einen rohen
//      `TypeError: fetch failed`-Stapel auszuwerfen. Das ist der häufigste
//      Fehlgriff überhaupt (falscher Container, Server startet gerade) — und
//      genau der Fall, an dem dieser Lauf beim Bauen einen echten Mangel
//      gefunden hat.
//
// GEMESSEN gegen `7201678` (origin/main, 06.09.2026), Node v22.22.1: 5 von 5
// Läufen grün, je 10 Zusicherungen, kein Flackern. Mutanten siehe unten am
// Ende der Datei — jeder einzeln gesetzt, mit dem Halt, an dem er stirbt.
//
// NICHT SYNCHRON AUFRUFEN. Der Server läuft IN DIESEM Prozess, und der Wrapper
// redet per HTTP mit ihm: ein `execFileSync` blockiert genau den Event-Loop,
// der antworten müsste — der Lauf hängt dann bis zum Zeitablauf, ohne eine
// einzige Zeile auszugeben. (So passiert beim Bauen; die Ursache sieht man dem
// Bild nicht an.)
//
// Lauf: `node signaling-server/space-founder-transfer-werkzeug.smoke.mjs`
// Im Deploy-Gate: ja — Phase 1b sammelt `signaling-server/*.smoke.mjs` per GLOB.

import { createServer } from 'http';
import { webcrypto as webcryptoMod } from 'crypto';
import { unlinkSync, existsSync } from 'fs';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { fileURLToPath } from 'url';
import { dirname } from 'path';
import { smokePort } from './test-port.mjs';
import { smokeDbPath } from './test-db.mjs';

const execFileA = promisify(execFile);
// Der Wrapper wird über seinen Ordner aufgerufen, nicht über das
// Arbeitsverzeichnis des Aufrufers: das Gate ruft aus dem Repo-Wurzelordner
// (dort gibt es die Datei nicht), aus `signaling-server/` heraus ginge es —
// genau die Lücke, an der 1545t/#104 hing.
const HIER = dirname(fileURLToPath(import.meta.url));

const TEST_DB = smokeDbPath('founder-transfer-werkzeug.db');
for (const p of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm']) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}

const TEST_PORT = await smokePort();
const FORGEJO_PORT = await smokePort();
const TOTER_PORT = await smokePort();  // horcht bewusst NIEMAND
const ADMIN_TOKEN = 'werkzeug-token-1617';

// Gefälschtes Forgejo — ohne angelegtes Issue entsteht keine Antrags-Zeile.
// Hier wird zwar direkt in die Tabelle geseedet, der Server ruft es aber beim
// Start nicht; es steht da, damit ein späterer Ausbau dieses Laufs nicht an
// einer fehlenden Gegenstelle scheitert.
const forgejo = createServer((req, res) => {
  let roh = '';
  req.on('data', (c) => { roh += c; });
  req.on('end', () => {
    if (req.method === 'POST' && req.url.endsWith('/issues')) {
      res.writeHead(201, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ number: 7, html_url: 'x' }));
      return;
    }
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end('[]');
  });
});
await new Promise((r) => forgejo.listen(Number(FORGEJO_PORT), '127.0.0.1', r));

process.env.DB_PATH = TEST_DB;
process.env.PORT = TEST_PORT;
process.env.NODE_ENV = 'test';
process.env.S3_BUCKET = '';
process.env.FORGEJO_BASE = `http://127.0.0.1:${FORGEJO_PORT}`;
process.env.FORGEJO_SUPPORT_BOT_TOKEN = 'smoke-token';
process.env.AREGOLAND_ADMIN_TOKEN = ADMIN_TOKEN;
// 1617 Schritt S: Der Server unterschreibt jede Freigabe und gibt OHNE
// Schlüssel gar nicht frei (503 `approval_key_missing`, fail-closed). Ohne ein
// eigenes Paar wären die Halte 3a und 4 rot, obwohl am Werkzeug nichts fehlt.
process.env.FOUNDER_TRANSFER_SIGNING_KEY = Buffer.from(
  await webcryptoMod.subtle.exportKey(
    'pkcs8',
    (await webcryptoMod.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])).privateKey,
  ),
).toString('base64');

await import('./server.js');
const { openDb } = await import('./db.js');
const db = openDb(TEST_DB);

let ok = 0;
let bad = 0;
const pruef = (c, m) => { if (c) { ok++; console.log(`✓ ${m}`); } else { bad++; console.error(`✗ ${m}`); } };

async function waitForReady(timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const r = await fetch(`http://127.0.0.1:${TEST_PORT}/api/health`, { signal: AbortSignal.timeout(1000) });
      if (r.ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('server not ready');
}

const grundEnv = {
  ...process.env,
  AREGOLAND_ADMIN_BASE: `http://127.0.0.1:${TEST_PORT}`,
  AREGOLAND_ADMIN_TOKEN: ADMIN_TOKEN,
};
async function werkzeug(args, env = grundEnv) {
  try {
    const r = await execFileA('node', ['space-founder-transfer.mjs', ...args],
      { env, encoding: 'utf8', cwd: HIER });
    return { ok: true, out: r.stdout + r.stderr };
  } catch (e) {
    return { ok: false, out: (e.stdout || '') + (e.stderr || '') };
  }
}
const ankerVon = (spaceId) => {
  const r = db.exec(`SELECT gruender_id FROM space_subscriptions WHERE space_id = ?`, [spaceId]);
  return r.length && r[0].values.length ? r[0].values[0][0] : null;
};

let failed = false;
try {
  await waitForReady();

  const jetzt = new Date().toISOString();
  db.run(`INSERT INTO space_subscriptions (space_id, gruender_id, paid_until, auto_renew, pay_status, created_at, updated_at)
          VALUES ('haus-werkzeug', 'AC-ALT', NULL, 0, 'active', ?, ?)`, [jetzt, jetzt]);
  db.run(`INSERT INTO space_founder_transfer_requests
            (space_id, gruender_id, neuer_gruender_id, uebergabe_json, status, founder_verified_at, created_at, updated_at)
          VALUES ('haus-werkzeug', 'AC-ALT', 'AC-NEU', '{}', 'pending', ?, ?, ?)`, [jetzt, jetzt, jetzt]);

  const liste = await werkzeug(['liste']);
  pruef(liste.ok && liste.out.includes('Antrag 1') && liste.out.includes('[pending]'),
    '1 liste zeigt den offenen Antrag samt Zustand');

  const kurz = await werkzeug(['freigeben', '1', 'ok']);
  pruef(!kurz.ok && kurz.out.includes('zu kurz'), '2a zu kurzer Prüf-Satz: Absage mit Grund (P14)');
  const ohneId = await werkzeug(['freigeben']);
  pruef(!ohneId.ok && ohneId.out.includes('Antrag-ID'), '2b fehlende Antrag-Nummer wird benannt');
  const quatsch = await werkzeug(['quatsch']);
  pruef(!quatsch.ok && quatsch.out.includes('Unbekannter Befehl'), '2c unbekannter Befehl nennt sich');

  const frei = await werkzeug(['freigeben', '1', 'Registerauszug lag vor, Rueckruf bestaetigt']);
  pruef(frei.ok && frei.out.includes('freigegeben') && frei.out.includes('NOCH NICHTS UEBERTRAGEN'),
    '3a freigeben sagt ausdrücklich, dass damit noch nichts übertragen ist');
  pruef(ankerVon('haus-werkzeug') === 'AC-ALT',
    '3b und der Anker steht nachweislich noch beim alten Gründer');

  const nochmal = await werkzeug(['freigeben', '1', 'zweiter Anlauf nach der Freigabe']);
  pruef(!nochmal.ok && nochmal.out.includes('nicht mehr offen'),
    '4 ein entschiedener Antrag wird abgewiesen, mit Erklärung');

  const falschesToken = await werkzeug(['liste'], { ...grundEnv, AREGOLAND_ADMIN_TOKEN: 'falsch' });
  pruef(!falschesToken.ok && falschesToken.out.includes('Token stimmt nicht'),
    '5a falsches Token bekommt seine eigene Erklärung');
  const ohneToken = (() => { const e = { ...grundEnv }; delete e.AREGOLAND_ADMIN_TOKEN; return e; })();
  const ohne = await werkzeug(['liste'], ohneToken);
  pruef(!ohne.ok && ohne.out.includes('AREGOLAND_ADMIN_TOKEN'),
    '5b ohne Token wird gar nichts erst versucht');

  const tot = await werkzeug(['liste'], { ...grundEnv, AREGOLAND_ADMIN_BASE: `http://127.0.0.1:${TOTER_PORT}` });
  pruef(!tot.ok && tot.out.includes('antwortet nicht') && !tot.out.includes('TypeError'),
    '6 ein nicht erreichbarer Server nennt seinen Grund statt einen rohen Stapel (P14)');

} catch (e) {
  failed = true;
  console.error('FEHLER:', e?.stack || e?.message || e);
} finally {
  try { forgejo.close(); } catch {}
  console.log(`\n${ok} ok, ${bad} gefallen`);
  process.exit(bad > 0 || failed ? 1 : 0);
}

// ── GEMESSEN, Mutanten (jeder einzeln gesetzt, mit seinem Sterbe-Halt) ───────
//
// DREI sterben, jeder an einem anderen Halt — ein Mutant belegt nur die
// Zusicherungen bis dorthin:
//
//   * `ruf()` reicht den Netz-Fehler durch, statt ihn zu erklaeren  → 1 rot, stirbt an 6
//   * `freigeben` verschweigt „NOCH NICHTS UEBERTRAGEN"             → 1 rot, stirbt an 3a
//   * `absage()` nennt nur noch den Code, ohne Erklaerung           → 2 rot, stirbt an 4
//
// ZWEI bleiben GRUEN, und das ist kein Loch, sondern ein DOPPELTER RIEGEL — es
// gehoert hierher, damit niemand daraus schliesst, die Halte 2a und 5b
// wuerden nichts messen:
//
//   * Mindestlaenge des Pruef-Satzes im Skript weg  → 0 rot. Der Endpunkt weist
//     denselben Satz mit `notiz_zu_kurz` ab, und `absage()` macht daraus
//     dieselbe Zeile. Halt 2a sichert also „ein zu kurzer Satz kommt nicht
//     durch, und der Mensch erfaehrt warum" zu — nicht, WELCHE der beiden
//     Seiten ihn abweist.
//   * Token-Riegel im Skript weg                    → 0 rot. Dann geht ein
//     leeres Token wirklich raus, und der Endpunkt antwortet mit
//     `unauthorized`; `absage()` sagt daraufhin, welche Variable fehlt. Halt 5b
//     sichert damit „ohne Token kommt niemand an die Freigabe" zu.
//
// Wer einen dieser beiden Riegel ausbaut, macht diesen Lauf also NICHT rot.
// Das ist Absicht (**S12**: zwei unabhaengige Riegel), aber es heisst auch:
// eine rote Zeile an 2a oder 5b bedeutet, dass BEIDE weg sind.
//
// Die Zahlen dazu stehen im Kopf oben.
