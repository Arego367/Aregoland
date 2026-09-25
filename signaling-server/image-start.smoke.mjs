#!/usr/bin/env node
/**
 * Startet der Signaling-Server aus GENAU den Dateien, die das Image traegt?
 * (Deckblatt 2457f, Zeile 8 des Katalogs `Doku/Work/App-Checks.md`)
 *
 * DER FALL (1796): `signaling-server/Dockerfile` zaehlt die Laufzeit-Module
 * einzeln in der COPY-Zeile auf. Am 09.09.2026 fehlte `transfer-approval.js`
 * darin; der PROD-Container lag 7 h 32 min in einer Absturzschleife
 * (ERR_MODULE_NOT_FOUND), waehrend jeder Smoke gruen war — die Smokes starten
 * `server.js` im vollen Ordner, in dem jede Datei liegt.
 *
 * `tests/signaling-image-vollstaendig.mjs` (Phase 0) haelt das seither, aber
 * als Quelltext-Pruefung: es liest die Importe mit Mustern nach und vergleicht
 * sie mit der COPY-Zeile. Seit 2457b warnt es darum nur (A28) — ein Import, den
 * die Muster nicht sehen, und es waere gruen, obwohl der Container stirbt.
 *
 * DIESER LAUF FAEHRT DAS DING: er legt einen Buehnen-Ordner an, in dem NUR liegt,
 * was die Build-Stufe des Dockerfiles hineinkopiert (die COPY-Zeilen aus dem
 * Baukontext, dazu `node_modules` wie die `--from=builder`-Zeile), und startet
 * dort den Einstiegspunkt der CMD-Zeile mit Node — so, wie der Container es tut.
 * Gruen ist erst die Zeile, mit der der Server seinen Port meldet; endet der
 * Prozess vorher, ist der Lauf rot und nennt, was Node gesagt hat. Node loest
 * dabei jeden Import selbst auf — kein Muster kann etwas uebersehen.
 *
 * GRENZE, gesagt statt verschwiegen: `node_modules` ist hier der Ordner der
 * Arbeitskopie, mit den Entwicklungs-Paketen; im Image fehlen sie
 * (`npm ci --omit=dev`). Ein Laufzeit-Import eines reinen Entwicklungs-Pakets
 * faende dieser Lauf nicht. Und er startet mit leerer Datenbank ohne S3 — was
 * erst unter echter Konfiguration geladen wird, sieht er nicht.
 *
 * Neu in 2457: er warnt, bis CC ihn auf dem Bau-Server gruen und an seiner
 * Mutante `tests/mutants/signaling-server/image-start.smoke.mjs.patch` rot
 * gesehen hat (2457e).
 *
 * MUTANTEN (25.09.2026, je gegen signaling-server/Dockerfile, danach mit
 * `diff` zurueckgeprueft):
 *   M1 `transfer-approval.js` aus der COPY-Zeile genommen → rot, Node meldet
 *      ERR_MODULE_NOT_FOUND fuer transfer-approval.js
 *   M2 die CMD-Zeile auf eine Datei gesetzt, die es nicht gibt → rot
 *
 * Laeuft als:  node signaling-server/image-start.smoke.mjs   (Phase 1b, per Glob)
 */
import { spawn } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { smokePort } from './test-port.mjs';

const ORDNER = dirname(fileURLToPath(import.meta.url));
const FRIST_MS = 30_000;

let fehler = 0;
const rot = (satz) => { fehler += 1; console.error(`  FAIL: ${satz}`); };

const anweisungen = readFileSync(join(ORDNER, 'Dockerfile'), 'utf8')
  .split('\n')
  .map((z) => z.trim())
  .filter((z) => z.length > 0 && !z.startsWith('#'));

const cmd = anweisungen.filter((z) => z.startsWith('CMD')).pop();
const einstieg = cmd ? (cmd.match(/["']([^"']+\.(?:js|mjs|cjs))["']/) || [])[1] : undefined;
// Das Image fuehrt die LETZTE Stufe aus; ihre COPY-Zeilen aus dem Baukontext
// sind die, nach denen die letzte FROM-Zeile kommt.
const letzteStufe = anweisungen.slice(anweisungen.map((z) => z.startsWith('FROM')).lastIndexOf(true));
const kopiert = [];
for (const z of letzteStufe) {
  if (!z.startsWith('COPY') || z.includes('--from=')) continue;
  const teile = z.split(/\s+/).slice(1).filter((t) => !t.startsWith('--'));
  kopiert.push(...teile.slice(0, -1));
}

if (!einstieg) rot(`Aus dem Dockerfile ist kein Einstiegspunkt zu lesen (${cmd ?? 'keine CMD-Zeile'}) — nichts zu starten.`);
if (kopiert.length < 3) rot(`Aus der letzten Stufe des Dockerfiles sind nur ${kopiert.length} kopierte Dateien zu lesen — die Buehne waere kein Image.`);
if (!existsSync(join(ORDNER, 'node_modules'))) rot('signaling-server/node_modules fehlt — `npm ci` in signaling-server/ (die Gate-Phase 0 stellt es sicher).');

if (fehler === 0) {
  const buehne = mkdtempSync(join(process.env.TMPDIR || tmpdir(), 'image-start-'));
  let kind = null;
  try {
    for (const datei of kopiert) {
      const quelle = join(ORDNER, datei);
      if (!existsSync(quelle)) {
        rot(`Die COPY-Zeile nennt ${datei}, die Datei liegt nicht im Baukontext — der Image-Bau selbst scheitert.`);
        continue;
      }
      mkdirSync(dirname(join(buehne, datei)), { recursive: true });
      copyFileSync(quelle, join(buehne, datei));
    }
    symlinkSync(join(ORDNER, 'node_modules'), join(buehne, 'node_modules'), 'dir');
    mkdirSync(join(buehne, 'data'));

    const port = await smokePort();
    const ergebnis = await new Promise((fertig) => {
      let ausgabe = '';
      kind = spawn(process.execPath, [einstieg], {
        cwd: buehne,
        env: { PATH: process.env.PATH, HOME: buehne, PORT: String(port), DB_PATH: join(buehne, 'data', 'spaces.db'), NODE_ENV: 'production' },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      const frist = setTimeout(() => fertig({ art: 'frist', ausgabe }), FRIST_MS);
      const lies = (b) => {
        ausgabe += b.toString();
        if (/\[Arego Signaling v5\] Port \d+/.test(ausgabe)) {
          clearTimeout(frist);
          fertig({ art: 'laeuft', ausgabe });
        }
      };
      kind.stdout.on('data', lies);
      kind.stderr.on('data', lies);
      kind.on('exit', (code, signal) => {
        clearTimeout(frist);
        fertig({ art: 'beendet', code, signal, ausgabe });
      });
    });

    if (ergebnis.art === 'laeuft') {
      console.log(`  ✓ ${einstieg} startet aus den ${kopiert.length} Dateien des Images und meldet seinen Port (${port}).`);
    } else if (ergebnis.art === 'frist') {
      rot(`${einstieg} hat sich in ${FRIST_MS / 1000} s nicht mit seinem Port gemeldet. Letzte Ausgabe:\n${ergebnis.ausgabe.slice(-1500)}`);
    } else {
      const fehlt = [...ergebnis.ausgabe.matchAll(/Cannot find module '([^']+)'/g)].map((m) => m[1].replace(`${buehne}/`, ''));
      rot(
        `${einstieg} endete beim Start (code ${ergebnis.code}${ergebnis.signal ? `, ${ergebnis.signal}` : ''}), bevor er seinen Port meldete` +
          (fehlt.length ? ` — es fehlt im Image: ${[...new Set(fehlt)].join(', ')}. In die COPY-Zeile von signaling-server/Dockerfile aufnehmen.` : '.') +
          `\n  Letzte Ausgabe:\n${ergebnis.ausgabe.slice(-1500)}`,
      );
    }
  } finally {
    if (kind && kind.exitCode === null) kind.kill('SIGKILL');
    rmSync(buehne, { recursive: true, force: true });
  }
}

console.log(fehler === 0 ? '\nOK: der Server startet aus dem Image-Inhalt.' : `\nROT: ${fehler} Befund(e).`);
process.exit(fehler === 0 ? 0 : 1);
