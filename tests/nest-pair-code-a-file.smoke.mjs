// Smoke: Code A aus einer DATEI statt vom Terminal (Aufgabe 2098bq).
//
// WOFUER: die gegenseitige Kopplung verlangt Code A am Terminal — in einem
// Container gibt es keins (`pct exec` bringt keins mit und nimmt eine abgesetzte
// Sitzung beim Beenden mit). Ein Argument hilft dort nicht, weil die App Code A
// erst zeigt, NACHDEM Code S eingeloest ist. Eine Datei hilft: die Kopplung
// laeuft abgesetzt weiter und bekommt den Code spaeter hinein.
//
// Der Weg ist ein EINGABE-Weg fuer einen Sicherheits-Beweis — er wird gefahren,
// nicht behauptet. Geprueft wird beides: dass der richtige Code durchkommt UND
// dass ein falscher es nicht tut, auch nicht nach beliebig vielen Versuchen.

import assert from 'node:assert';
import { mkdtempSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { confirmCodeAForTest } from '../daemon/nest/account-pairing.js';

const dir = mkdtempSync(join(tmpdir(), 'nest-code-a-'));
const EXPECTED = 'K7M2QX';

/** Kurze Wartezeiten — die echten (15 min / 1 s) sind fuer einen Menschen gedacht. */
const FAST = { fileTimeoutMs: 4000, filePollMs: 20 };

/** Wartet auf die Antwort, aber nicht ewig: was nicht rechtzeitig antwortet, wird
 *  eine ROTE ZEILE und kein Haenger. Ein Haenger sieht aus wie „laeuft noch"
 *  statt wie „kaputt" — gemessen an genau diesem Test, als die Frist-Pruefung
 *  noch blind `await` sagte und ein Mutant sie stehen liess. */
function finished(promise, ms) {
  return Promise.race([
    promise,
    new Promise((_, rej) => setTimeout(() => rej(new assert.AssertionError({
      message: `keine Antwort binnen ${ms} ms — der Weg wartet weiter, statt an seiner Frist zu enden`,
    })), ms).unref()),
  ]);
}

async function main() {
  // ── 1. Der Code kommt SPAETER — genau der Fall, fuer den es den Weg gibt ───
  const p1 = join(dir, 'code-a-1');
  const lines1 = [];
  const run1 = confirmCodeAForTest({
    expected: EXPECTED, scannerName: 'Aras PC', log: (m) => lines1.push(String(m)),
    codeAFile: p1, ...FAST,
  });
  await new Promise((r) => setTimeout(r, 200)); // die Datei gibt es noch gar nicht
  writeFileSync(p1, `  ${EXPECTED.toLowerCase()}  \n`, 'utf8'); // klein + Leerzeichen
  assert.strictEqual(await run1, true, 'spaeter gelegter Code kommt durch');
  assert.strictEqual(existsSync(p1), false, 'die Datei ist danach weg (Einmal-Code)');
  assert.ok(lines1.some((l) => l.includes(p1)), 'das Log sagt, WOHIN der Code geschrieben wird');
  assert.ok(lines1.some((l) => l.includes('Aras PC')), 'das Log nennt den Anfrager');
  console.log('  ok  spaeter gelegter Code (klein geschrieben, mit Leerzeichen) kommt durch');

  // ── 2. Ein FALSCHER Code kommt nicht durch ─────────────────────────────────
  // Der Kern des gegenseitigen Beweises: die Datei ist ein anderer Eingabe-Weg,
  // keine niedrigere Huerde.
  // Die Frist steht hier BEWUSST weit (30 s): so misst der Lauf nicht nur, DASS
  // Nein herauskommt — das taete es nach Fristablauf auch ohne jeden Deckel —,
  // sondern dass der Deckel greift. Ohne ihn liefe der Versuch die vollen 30 s
  // und koennte in dieser Zeit weiter raten.
  const p2 = join(dir, 'code-a-2');
  const lines2 = [];
  const t2 = Date.now();
  const run2 = confirmCodeAForTest({
    expected: EXPECTED, log: (m) => lines2.push(String(m)),
    codeAFile: p2, fileTimeoutMs: 30000, filePollMs: 20,
  });
  for (let i = 0; i < 6; i++) {
    writeFileSync(p2, 'AAAAAA\n', 'utf8');
    await new Promise((r) => setTimeout(r, 120));
  }
  assert.strictEqual(await finished(run2, 10000), false, 'falscher Code kommt NICHT durch');
  assert.ok(Date.now() - t2 < 10000, 'und nach fuenf Fehlversuchen ist Schluss, nicht erst mit der Frist');
  assert.ok(lines2.some((l) => l.includes('abgebrochen')), 'der Abbruch steht im Log');
  assert.ok(lines2.filter((l) => l.includes('Versuch')).length >= 2, 'jeder Fehlversuch wird gezaehlt');
  console.log('  ok  falscher Code wird abgelehnt — und nach fuenf Versuchen ist Schluss');

  // ── 3. Kommt gar nichts, endet es von selbst ───────────────────────────────
  // Ein Wartender, der nie aufhoert, ist kein Warten, sondern ein Haenger.
  const p3 = join(dir, 'code-a-3');
  const t0 = Date.now();
  const res3 = await finished(confirmCodeAForTest({
    expected: EXPECTED, log: () => {}, codeAFile: p3,
    fileTimeoutMs: 300, filePollMs: 20,
  }), 5000);
  assert.strictEqual(res3, false, 'ohne Code endet es mit nein');
  assert.ok(Date.now() - t0 < 5000, 'und zwar an seiner Frist, nicht irgendwann');
  console.log('  ok  ohne Code endet es an seiner Frist');

  // NICHT GEPRUEFT, mit Absicht: der Weg OHNE `codeAFile`. Der greift auf
  // `/dev/tty` zu — und wo ein Terminal DA ist, wartet er auf eine Eingabe, die
  // in einem Testlauf nie kommt. Aus einer Pruefung wuerde ein Haenger, und der
  // sieht aus wie „laeuft noch" statt wie „kaputt". Dass die Datei kein stiller
  // Ersatz ist, haengt an einer einzigen Zeile (`if (codeAFile)`) und nicht an
  // einer Ableitung: ohne ausdruecklich gesetzten Pfad wird sie nie betreten.

  console.log('nest-pair-code-a-file.smoke: alles gruen');
}

main()
  .catch((e) => { console.error(e); process.exitCode = 1; })
  .finally(() => { try { rmSync(dir, { recursive: true, force: true }); } catch { /* egal */ } });
