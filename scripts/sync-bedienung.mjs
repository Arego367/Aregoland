#!/usr/bin/env node
/**
 * sync-bedienung.mjs — Bedienungs-Doku aus der KZ-Doku-Quelle in public/bedienung
 * spiegeln. Hintergrund (Aufgabe 542e): Die App liefert die Hilfe aus
 * public/bedienung/*.md (das vite-Plugin bündelt sie in
 * src/app/data/bedienung-index.generated.ts). Die kanonische Quelle pflegt der
 * CEO aber in /root/kz/Doku/Bedienung/. Beide liefen auseinander, weil es keinen
 * Kopier-Schritt gab — CEO-Edits erreichten die App still nicht.
 *
 * WICHTIG zur Architektur: Der Deploy baut auf dem Aregoland-Server, der KEIN
 * /root/kz hat. Ein Kopier-Schritt im vite-Build (buildStart) liefe dort ins
 * Leere. Darum läuft DIESES Skript auf der KZ (wo beide Repos liegen) und das
 * Ergebnis wird ins App-Repo committet — was committet ist, wird ausgeliefert.
 *
 * Quelle:  $BEDIENUNG_SRC  (Default: ../kz/Doku/Bedienung relativ zum Repo-Root)
 * Ziel:    public/bedienung/
 *
 * Aufruf:
 *   node scripts/sync-bedienung.mjs            # Trockenlauf — zeigt nur, was sich ändern würde
 *   node scripts/sync-bedienung.mjs --apply    # kopiert tatsächlich
 *
 * Der Trockenlauf ist Absicht: die beiden Ordner sind in der Vergangenheit in
 * BEIDE Richtungen gedriftet (z.B. war public/6 Haus zeitweise neuer als die
 * Doku-Quelle). Vor --apply den Bericht lesen.
 */
import { readFileSync, writeFileSync, readdirSync, existsSync, statSync } from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(__dirname, '..')

const srcDir = process.env.BEDIENUNG_SRC
  ? path.resolve(process.env.BEDIENUNG_SRC)
  : path.resolve(repoRoot, '../kz/Doku/Bedienung')
const dstDir = path.resolve(repoRoot, 'public/bedienung')

const apply = process.argv.includes('--apply')

if (!existsSync(srcDir)) {
  console.error(`Quelle nicht gefunden: ${srcDir}`)
  console.error('Dieses Skript läuft nur dort, wo die KZ-Doku-Quelle liegt (KZ-Box).')
  console.error('Andere Quelle via Umgebungsvariable BEDIENUNG_SRC setzen.')
  process.exit(1)
}

const srcFiles = readdirSync(srcDir).filter((f) => f.endsWith('.md'))
let changed = 0
let onlyInDst = 0

for (const file of srcFiles) {
  const s = path.join(srcDir, file)
  const d = path.join(dstDir, file)
  const srcBody = readFileSync(s, 'utf-8')
  const dstBody = existsSync(d) ? readFileSync(d, 'utf-8') : null

  if (dstBody === srcBody) {
    continue
  }
  changed++
  const newer =
    dstBody !== null && statSync(d).mtimeMs > statSync(s).mtimeMs
      ? '  ⚠ Ziel-Datei ist NEUER (mögliche Rück-Drift — vor Überschreiben prüfen!)'
      : ''
  console.log(`${dstBody === null ? 'NEU' : 'UPDATE'}: ${file}${newer}`)
  if (apply) writeFileSync(d, srcBody)
}

// Dateien, die nur im Ziel existieren — werden NICHT gelöscht, nur gemeldet.
for (const file of readdirSync(dstDir).filter((f) => f.endsWith('.md'))) {
  if (!srcFiles.includes(file)) {
    onlyInDst++
    console.log(`NUR im Ziel (bleibt): ${file}`)
  }
}

console.log(
  `\n${changed} Datei(en) abweichend, ${onlyInDst} nur im Ziel. ` +
    (apply ? 'Kopiert.' : 'Trockenlauf — mit --apply schreiben.')
)
console.log('Danach den gebündelten Index neu ziehen (vite-Build erledigt das automatisch).')
