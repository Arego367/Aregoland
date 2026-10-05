/**
 * Der eingebettete Bedienungs-Index (`src/app/data/bedienung-index.generated.ts`)
 * — als eigenes Modul, nicht als Innenleben des Vite-Plugins: der Bau
 * (`buildStart`) und `pnpm generate` rufen dieselbe Rechnung.
 *
 * Die Datei ist NICHT eingecheckt (Deckblatt 2458). Sie wird aus
 * `public/bedienung/*.md` gerechnet, und die liegen im App-Repo — was der
 * Bau-Server nicht hat, ist nur die KZ-Doku, aus der `scripts/sync-bedienung.mjs`
 * die Kapitel spiegelt; die Kapitel selbst bleiben darum eingecheckt. Der Index
 * dagegen konnte nur veralten (Fehler 1761: gespiegelt, nicht gebaut).
 *
 * 2941ab: Der Index trägt nur Dateiname und Titel. Der Text jedes Kapitels steht
 * in einer eigenen Datei (`src/app/data/bedienung/<name>.generated.ts`) und wird
 * erst per `import()` geholt, wenn `mayReadBedienung` das Kapitel freigibt —
 * ein Kapitel über der Stufe des Geräts wird damit gar nicht erst geladen
 * (Aras 2943s). Der Bau macht aus jeder Datei ein eigenes Stück.
 *
 * Läuft als:  npx tsx scripts/gen-bedienung-index.ts   (oder `pnpm generate`)
 */
import { readFileSync, readdirSync, writeFileSync, existsSync, mkdirSync, unlinkSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BEDIENUNG_SECTIONS, type BedienungSection } from '../src/app/lib/bedienung-sections';

export const OUT_REL = 'src/app/data/bedienung-index.generated.ts';
export const KAPITEL_REL = 'public/bedienung';
/** Ein Modul je Kapitel — eigene Stücke im Bau, nachgeladen erst nach der Stufe. */
export const KAPITEL_OUT_REL = 'src/app/data/bedienung';

export interface BedienungEintrag {
  file: string;
  title: string;
  body: string;
}

/** Modulname eines Kapitels: nur Kleinbuchstaben, Ziffern und Bindestriche. */
export function kapitelModul(file: string): string {
  const name = file.replace(/\.md$/, '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  return `${name || 'kapitel'}.generated.ts`;
}

/** Platzhalter-Zeile, an der ein ausgeschnittener Teil im Kapitel stand. */
export const partPlaceholder = (i: number) => `<!--bedienung-part:${i}-->`;

const headingLevel = (line: string) => /^(#{1,6})\s/.exec(line)?.[1].length ?? 0;

/**
 * 2941ag: schneidet die Teile aus BEDIENUNG_SECTIONS aus einem Kapitel. Gibt
 * den Rest (mit je einer Platzhalter-Zeile) und die Teile in Platzhalter-Reihe
 * zurueck; `missing` nennt jeden Eintrag, dessen Anfang nicht (mehr) dasteht.
 */
export function cutSections(file: string, body: string, sections: BedienungSection[] = BEDIENUNG_SECTIONS) {
  const lines = body.split('\n');
  const missing: string[] = [];
  const found: Array<{ from: number; to: number; feature: string }> = [];
  for (const sec of sections.filter((x) => x.file === file)) {
    const from = lines.findIndex((l) => (sec.kind === 'heading' ? l.trimEnd() === sec.start : l.startsWith(sec.start)));
    if (from < 0) { missing.push(`${file}: ${sec.kind} „${sec.start}"`); continue; }
    let to = from + 1;
    if (sec.kind === 'heading') {
      const lvl = headingLevel(lines[from]);
      while (to < lines.length && !(headingLevel(lines[to]) && headingLevel(lines[to]) <= lvl)) to++;
    } else if (sec.kind === 'paragraph') {
      while (to < lines.length && lines[to].trim() !== '') to++;
    } else if (sec.kind === 'rest') {
      while (to < lines.length && !headingLevel(lines[to])) to++;
    }
    if (found.some((f) => from < f.to && f.from < to)) { missing.push(`${file}: ${sec.kind} „${sec.start}" überlappt einen anderen Teil`); continue; }
    found.push({ from, to, feature: sec.feature });
  }
  found.sort((a, b) => a.from - b.from);
  const parts = found.map((f) => ({ feature: f.feature, text: lines.slice(f.from, f.to).join('\n') }));
  for (let i = found.length - 1; i >= 0; i--) lines.splice(found[i].from, found[i].to - found[i].from, partPlaceholder(i));
  return { rest: lines.join('\n'), parts, missing };
}

/**
 * Rechnet den Index aus und gibt die zu schreibenden Dateien zurueck — ohne zu
 * schreiben: `index` ist der Text des Index, `kapitel` Modulname → Text. Gibt
 * `null`, wenn es den Kapitel-Ordner gar nicht gibt (dasselbe Nichtstun wie
 * bisher im Plugin).
 */
export function bauen(projectDir: string): { index: string; kapitel: Map<string, string>; missing: string[] } | null {
  const kapitelDir = path.resolve(projectDir, KAPITEL_REL);
  if (!existsSync(kapitelDir)) return null;

  const entries: BedienungEintrag[] = [];
  for (const file of readdirSync(kapitelDir).filter(f => f.endsWith('.md'))) {
    const body = readFileSync(path.join(kapitelDir, file), 'utf-8');
    const titleMatch = body.match(/^#\s+(.+?)\s*$/m);
    const title = titleMatch ? titleMatch[1].trim() : file.replace(/\.md$/, '');
    entries.push({ file, title, body });
  }

  // Sortierung: nummerierte Dateien zuerst (nach Zahl), dann alphabetisch.
  entries.sort((a, b) => {
    const na = a.file.match(/^(\d+(?:\.\d+)?)/);
    const nb = b.file.match(/^(\d+(?:\.\d+)?)/);
    if (na && nb) return parseFloat(na[1]) - parseFloat(nb[1]);
    if (na) return -1;
    if (nb) return 1;
    return a.file.localeCompare(b.file, 'de');
  });

  const kapitel = new Map<string, string>();
  const lader: string[] = [];
  const missing: string[] = [];
  for (const e of entries) {
    const modul = kapitelModul(e.file);
    if (kapitel.has(modul)) throw new Error(`[Bedienung] zwei Kapitel ergeben dasselbe Modul ${modul} (${e.file})`);
    const cut = cutSections(e.file, e.body);
    missing.push(...cut.missing);
    const basis = modul.replace(/\.generated\.ts$/, '');
    const teilLader = cut.parts.map((part, i) => {
      const teil = `${basis}.part-${i}.generated.ts`;
      kapitel.set(teil, `/** AUTO-GENERATED from public/bedienung/${e.file}, part ${i} (${part.feature}) — do not edit. */\nexport default ${JSON.stringify(part.text)};\n`);
      return `  { feature: ${JSON.stringify(part.feature)}, load: () => import(${JSON.stringify(`./${teil.replace(/\.ts$/, '')}`)}) },`;
    });
    kapitel.set(modul, `/** AUTO-GENERATED from public/bedienung/${e.file} — do not edit. */
export default ${JSON.stringify(cut.rest)};

/** Parts above the chapter's level, in placeholder order (2941ag). */
export const parts: Array<{ feature: string; load: () => Promise<{ default: string }> }> = [
${teilLader.join('\n')}
];
`);
    lader.push(`  ${JSON.stringify(e.file)}: () => import(${JSON.stringify(`./bedienung/${modul.replace(/\.ts$/, '')}`)}),`);
  }

  const index = `/**
 * AUTO-GENERATED — Do not edit manually.
 * Generated by vite-plugin-bedienung-index from public/bedienung/*.md
 *
 * Titles only. The text of a chapter is its own module, loaded on demand by
 * loadBedienungBody — which refuses a chapter mayReadBedienung does not allow,
 * so a chapter above the device's level is never fetched (2941ab).
 */

import { hasFskFor, mayReadBedienung } from "../lib/fsk-catalog";

export interface BedienungEntry {
  file: string;
  title: string;
}

const bedienungIndex: BedienungEntry[] = ${JSON.stringify(entries.map(({ file, title }) => ({ file, title })), null, 2)};

type ChapterModule = {
  default: string;
  parts: Array<{ feature: string; load: () => Promise<{ default: string }> }>;
};

const loaders: Record<string, () => Promise<ChapterModule>> = {
${lader.join('\n')}
};

export function loadBedienungBody(file: string): Promise<string> {
  const load = mayReadBedienung(file) ? loaders[file] : undefined;
  if (!load) return Promise.reject(new Error(\`chapter not available \${file}\`));
  // A part above the level is not loaded at all; its placeholder line goes.
  return load().then(async (m) => {
    let body = m.default;
    for (const [i, part] of m.parts.entries()) {
      const text = hasFskFor(part.feature) ? (await part.load()).default : "";
      body = body.replace(\`<!--bedienung-part:\${i}-->\`, () => text);
    }
    return body;
  });
}

export default bedienungIndex;
`;
  return { index, kapitel, missing };
}

function schreibeWennAnders(datei: string, text: string): boolean {
  if (existsSync(datei) && readFileSync(datei, 'utf-8') === text) return false;
  writeFileSync(datei, text);
  return true;
}

/**
 * Schreibt Index und Kapitel-Module, wenn sie sich geändert haben, und räumt
 * Module verschwundener Kapitel ab. Gibt zurueck, ob geschrieben wurde —
 * `false` heisst „stand schon richtig da".
 */
export function schreiben(projectDir: string): boolean {
  const gebaut = bauen(projectDir);
  if (gebaut === null) return false;
  for (const m of gebaut.missing) console.warn(`[Bedienung] Abschnitt für BEDIENUNG_SECTIONS nicht gefunden, bleibt im Kapitel: ${m}`);
  const kapitelOut = path.resolve(projectDir, KAPITEL_OUT_REL);
  mkdirSync(kapitelOut, { recursive: true });
  let geschrieben = false;
  for (const [modul, text] of gebaut.kapitel) {
    if (schreibeWennAnders(path.join(kapitelOut, modul), text)) geschrieben = true;
  }
  for (const alt of readdirSync(kapitelOut)) {
    if (alt.endsWith('.generated.ts') && !gebaut.kapitel.has(alt)) {
      unlinkSync(path.join(kapitelOut, alt));
      geschrieben = true;
    }
  }
  if (schreibeWennAnders(path.resolve(projectDir, OUT_REL), gebaut.index)) geschrieben = true;
  return geschrieben;
}

// Direkt aufgerufen? Dann schreiben.
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const projectDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  console.log(schreiben(projectDir)
    ? `${OUT_REL} neu geschrieben.`
    : `${OUT_REL} stand schon richtig da.`);
}
