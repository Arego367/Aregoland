/**
 * Die erzeugte Sprach-Liste (`src/i18n/locales.generated.ts`) — als eigenes
 * Modul, nicht als Innenleben des Vite-Plugins.
 *
 * WOFÜR DIE TRENNUNG. Bis hierher stand dieselbe Rechnung nur in
 * `vite.config.ts` und lief allein beim Bauen. Damit war die einzige Art, eine
 * veraltete Liste zu reparieren, ein voller `vite build` — eine Minute, die an
 * jeder unbeteiligten Stelle scheitern kann. Und jede Wache, die die Liste
 * prüfen will, müsste die Rechnung nachbauen; zwei Fassungen derselben
 * Rechnung laufen auseinander, und dann gilt keine. Vorbild ist
 * `scripts/al-id-regeln-seite.mjs`: eine Quelle, die der Bau und die Prüfung
 * gemeinsam lesen.
 *
 * WARUM DIE LISTE ÜBERHAUPT VERALTET — zwei verschiedene Wege, und der zweite
 * ist der, der uns wirklich trifft:
 *
 *   1. Jemand ändert eine Sprachdatei von Hand und baut nicht. Selten: wer an
 *      der App arbeitet, startet meist ohnehin den Dev-Server, und der schreibt
 *      die Liste mit.
 *   2. ZWEI Deckblätter ändern `de.json`. Beide bauen, beide committen die
 *      Liste — und der Rebase nimmt EINE der beiden Fassungen, ohne Konflikt
 *      und ohne ein Wort, weil nur eine Seite die Datei angefasst hat. Die
 *      fremde Textänderung bleibt in der Sprachdatei stehen, ihre Größe
 *      verschwindet aus der Liste. Gemessen am 07.09.2026: 1714v hatte die
 *      Liste ordentlich neu erzeugt, nur eben gegen eine `de.json` ohne die
 *      zwei Werte aus 1726 (`cf34d95d`) — danach wichen 11 der 27 Sprachen um
 *      255/256 Byte ab. Gegen den zweiten Weg hilft KEINE Sorgfalt vor dem
 *      Abschließen: beide Seiten haben alles richtig gemacht, kaputt geht es
 *      erst beim Zusammenführen. Nur eine Prüfung NACH dem Rebase fängt ihn.
 *
 * Was eine veraltete Liste kostet, ist dabei mehr als der eine rote Prüflauf:
 * in Phase 2 startet der Dev-Server, das Plugin schreibt die Datei WÄHREND des
 * Laufs neu, der Watcher lädt nach — und irgendein unbeteiligter Fall fällt
 * um (gemessen 1261: 1 von 3 Läufen rot, getroffen hat es einen fremden Fall).
 *
 * Läuft als:  npx tsx scripts/gen-locales.ts           (schreibt)
 *              npx tsx scripts/gen-locales.ts --check   (prüft nur)
 */
import { readFileSync, readdirSync, writeFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

import { completeLocale, GZIP_SIZE_TOLERANCE, type LocaleNode } from '../src/i18n/locale-complete';

/** Die Sprache, aus der alle anderen vervollständigt werden. */
export const SOURCE = 'de';

export const OUT_REL = 'src/i18n/locales.generated.ts';
export const LOCALES_REL = 'src/i18n/locales';

/** Der Befehl, der eine veraltete Liste repariert — steht in jeder Fehlermeldung. */
export const FIX_BEFEHL = 'npx tsx scripts/gen-locales.ts';

export interface LocaleInfoRoh {
  code: string;
  bytes: number;
  gzipBytes: number;
}

/**
 * Die schon geschriebene Liste — ihre gzip-Zahlen werden behalten, solange sie
 * stimmen können (siehe `bauen`). Fehlt die Datei oder ist sie unlesbar, wird
 * alles frisch gemessen.
 */
function vorherigeInfos(outFile: string): Map<string, { bytes: number; gzipBytes: number }> {
  const out = new Map<string, { bytes: number; gzipBytes: number }>();
  if (!existsSync(outFile)) return out;
  const match = /LOCALE_INFOS: LocaleInfo\[\] = (\[[\s\S]*?\n\]);/.exec(readFileSync(outFile, 'utf-8'));
  if (!match) return out;
  try {
    for (const info of JSON.parse(match[1]) as LocaleInfoRoh[]) {
      if (typeof info?.code === 'string' &&
          Number.isFinite(info.bytes) && Number.isFinite(info.gzipBytes)) {
        out.set(info.code, { bytes: info.bytes, gzipBytes: info.gzipBytes });
      }
    }
  } catch {
    // Unlesbare Liste: dann eben alles neu messen.
  }
  return out;
}

/**
 * Rechnet die Liste aus und gibt ihren Text zurueck — ohne zu schreiben.
 * Gibt `null`, wenn es den Sprach-Ordner gar nicht gibt (dasselbe Nichtstun wie
 * bisher im Plugin).
 */
export function bauen(projectDir: string): string | null {
  const localesDir = path.resolve(projectDir, LOCALES_REL);
  const outFile = path.resolve(projectDir, OUT_REL);
  if (!existsSync(localesDir)) return null;

  const lies = (code: string): LocaleNode =>
    JSON.parse(readFileSync(path.join(localesDir, `${code}.json`), 'utf-8')) as LocaleNode;

  const codes = readdirSync(localesDir)
    .filter(f => f.endsWith('.json'))
    .map(f => f.replace(/\.json$/, ''))
    .sort();

  const base = lies(SOURCE);
  const vorher = vorherigeInfos(outFile);

  const infos = codes.map(code => {
    const merged = code === SOURCE ? base : completeLocale(base, lies(code)).merged;
    const text = Buffer.from(JSON.stringify(merged), 'utf-8');
    const bytes = text.byteLength;
    const gemessen = gzipSync(text).byteLength;

    // `bytes` ist eine Eigenschaft des Textes und auf jeder Maschine dieselbe
    // Zahl. `gzipBytes` ist eine MESSUNG: dieselben Bytes ergeben je nach
    // zlib-Bau eine andere Länge (Node 22 gegen Node 24 0,17–0,62 % über die
    // 27 Sprachen). Schriebe hier jede Maschine ihre eigene Messung hinein,
    // ergäbe jeder Dev-Start auf einem anderen Rechner einen Diff über alle
    // 27 Sprachen, ohne dass ein Text sich geändert hätte — und genau dieses
    // Hin und Her hat den Deploy angehalten (Fehler #96, Deckblatt 1451).
    //
    // Darum bleibt die vorhandene Zahl stehen, solange sie stimmen KANN: der
    // Text ist unverändert und die eigene Messung liegt innerhalb der Spanne,
    // die zwei zlib-Bauten auseinanderliegen duerfen. Ändert sich ein Text
    // (`bytes` weicht ab) oder reißt die Messung die Spanne, wird die neue
    // Zahl geschrieben. Die Prüfung in tests/i18n-lazy-locales.smoke.mjs
    // benutzt dieselbe Spanne — und `--check` hier ebenfalls, weil es genau
    // diesen Text vergleicht: auf einer anderen Node-Fassung bleibt die alte
    // gzip-Zahl stehen, der Text ist derselbe, und die Prüfung wird nicht
    // falsch rot.
    const alt = vorher.get(code);
    const behalten =
      alt !== undefined &&
      alt.bytes === bytes &&
      Math.abs(alt.gzipBytes - gemessen) / gemessen <= GZIP_SIZE_TOLERANCE;

    return { code, bytes, gzipBytes: behalten ? alt.gzipBytes : gemessen };
  });

  return `/**
 * AUTO-GENERATED — Do not edit manually.
 * Generated by vite-plugin-i18n-locales from src/i18n/locales/*.json
 *
 * Je Sprache ein dynamischer Import (eigenes Stück im Bündel) und die Größe,
 * die der Nutzer dafür wirklich lädt — gemessen an der VERVOLLSTÄNDIGTEN Datei
 * (siehe locale-complete.ts), nicht an der Rohdatei.
 */

export interface LocaleInfo {
  code: string;
  /** Bündel-Größe in Bytes. */
  bytes: number;
  /** Übertragene Größe in Bytes (gzip) — das ist die ehrliche Download-Zahl. */
  gzipBytes: number;
}

export const LOCALE_INFOS: LocaleInfo[] = ${JSON.stringify(infos, null, 2)};

export const LOCALE_LOADERS: Record<string, () => Promise<{ default: Record<string, unknown> }>> = {
${infos.map(i => `  ${i.code}: () => import('./locales/${i.code}.json'),`).join('\n')}
};
`;
}

/**
 * Schreibt die Liste, wenn sie sich geändert hat. Gibt zurueck, ob geschrieben
 * wurde — `false` heisst „stand schon richtig da".
 */
export function schreiben(projectDir: string): boolean {
  const code = bauen(projectDir);
  if (code === null) return false;
  const outFile = path.resolve(projectDir, OUT_REL);
  if (existsSync(outFile) && readFileSync(outFile, 'utf-8') === code) return false;
  writeFileSync(outFile, code);
  return true;
}

/**
 * Prüft, ohne zu schreiben: passt die eingecheckte Liste zu den Sprachdateien?
 */
export function pruefen(projectDir: string): { ok: boolean; grund?: string } {
  const code = bauen(projectDir);
  if (code === null) return { ok: true };
  const outFile = path.resolve(projectDir, OUT_REL);
  if (!existsSync(outFile)) return { ok: false, grund: `${OUT_REL} fehlt ganz` };
  return readFileSync(outFile, 'utf-8') === code
    ? { ok: true }
    : { ok: false, grund: `${OUT_REL} passt nicht zu ${LOCALES_REL}/*.json` };
}

// Direkt aufgerufen? Dann schreiben bzw. prüfen.
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const projectDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  if (process.argv.includes('--check')) {
    const { ok, grund } = pruefen(projectDir);
    if (ok) {
      console.log(`OK: ${OUT_REL} passt zu den Sprachdateien.`);
    } else {
      console.error(`FEHLER: ${grund}.`);
      console.error(`Reparatur: ${FIX_BEFEHL}  (danach die Datei mit committen)`);
      process.exit(1);
    }
  } else {
    console.log(schreiben(projectDir)
      ? `${OUT_REL} neu geschrieben.`
      : `${OUT_REL} stand schon richtig da.`);
  }
}
