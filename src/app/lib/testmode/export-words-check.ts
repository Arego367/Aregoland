/**
 * 6785 — the readable files of the data export speak the app's language
 * (scenario `connection.export-words`). Read in Greek: whatever stays in Latin
 * letters and is no file name, address or name of ours is a fixed text.
 * Nothing is exported or saved; the archives here are built from made-up data
 * and thrown away.
 */

import i18n from '@/i18n/i18n';
import { listZipEntries, readStoredEntry } from '@/app/lib/zip-reader';
import type { UserIdentity } from '@/app/auth/identity';
import { buildGdprArchive, fetchServerAccountData, GDPR_EXPORT_OMISSIONS, type GdprExportResult, type GdprMediaAnalysis } from '@/app/lib/gdpr-export';
import { infoLinesOf } from '@/app/lib/gdpr-export-archive';
import { archiveButtonNames, loadArchiveWords } from '@/app/lib/gdpr-export-words';
import { drawnInGreek, noFixedWord } from '@/app/lib/testmode/greek-words';

/** In Latin letters in every language: files, addresses, names; our keys as `daten.json` names them. */
const SAME = [
  /\b(?:daten|auskunft-deutsch|fehlende-medien|fehlende-daten)\.(?:json|txt)/, /\bmedien\//, /\baregoland_\w+/, /\bserver_konto\b/, /\bsperren\b/,
  /`auskunft\.speicherdauer`/, /https:\/\/aregoland\.eu\/[\w-]+/, /\bsupport@aregoland\.de\b/, /Welche Server-Daten Aregoland überhaupt speichert/,
  /\bAregoland\b/, /\bAL-ID\b/, /\bNest\b/, /\bEUDI\b/, /\bJSON\b/, /\bAndroid\b/, /Firebase Cloud Messaging/, /Google Ireland Limited/, /Hetzner Online GmbH/, /\bNürnberg\b/,
  /\bPROBE\w*/,
];

const stat = { count: 0, bytes: 0 };
const NO_MEDIA: GdprMediaAnalysis = { photo: stat, voice: stat, file: stat, missing: 0, mediaUnavailable: false, present: [], missingRefs: [] };
const at = '2026-01-02T03:04:05.000Z';
const refs = (['direct', 'space', 'moment', 'diary'] as const).flatMap((origin) => [
  { mediaId: 'PROBE1', origin, container: 'PROBE', timestamp: at, type: 'image' },
  { mediaId: 'PROBE2', origin, container: 'PROBE', type: 'audio' },
  { mediaId: 'PROBE3', origin, container: 'PROBE', timestamp: at, type: 'file', fileName: 'PROBE' },
  { mediaId: 'PROBE4', origin, container: 'PROBE', timestamp: at, type: 'file' },
]);

const exportOf = (more: Partial<GdprExportResult>): GdprExportResult => ({ exportDate: at, appVersion: 'PROBE', categories: [], ...more });

/** The archive's files by name; `daten.json` is data and not read here. */
async function filesOf(data: GdprExportResult, analysis = NO_MEDIA): Promise<Map<string, string>> {
  const blob = await buildGdprArchive(data, analysis, { photos: true, voice: true });
  const bytes = new Uint8Array(await blob.arrayBuffer());
  return new Map(listZipEntries(bytes).map((e) => [e.name, new TextDecoder().decode(readStoredEntry(bytes, e))]));
}

function read(state: string, text: string): void {
  const paper = document.createElement('div');
  paper.append(...text.split('\n').map((l) => { const p = document.createElement('p'); p.textContent = l; return p; }));
  // A button is named as the app names it, also where the app has it in English only.
  noFixedWord(state, paper, [...archiveButtonNames(), ...SAME]);
}

function fileOf(files: Map<string, string>, name: string): string {
  const text = files.get(name);
  if (!text) throw new Error(`„${name}“ fehlt im Archiv`);
  return text;
}

/** The notes on what is missing or left out, every reason and every kind once. */
export async function checkNotes(signal: AbortSignal): Promise<void> {
  await drawnInGreek(signal, async () => {
    const gaps = [
      { category: 'server_konto', reason: 'signature_failed' as const }, { category: 'server_konto', reason: 'unreachable' as const },
      { category: 'server_konto', reason: 'server_error' as const }, { category: 'server_konto', reason: 'server_error' as const, status: 500 },
      { category: 'server_konto', reason: 'not_on_this_device' as const },
    ];
    const files = await filesOf(exportOf({ gaps, omissions: [...GDPR_EXPORT_OMISSIONS] }), { ...NO_MEDIA, missing: refs.length, missingRefs: refs });
    for (const name of ['fehlende-daten.txt', 'nicht-im-export.txt', 'fehlende-medien.txt']) read(name, fileOf(files, name));
    if (files.has('auskunft.txt')) throw new Error('eine Auskunft ohne Angaben vom Server liegt im Archiv');
    const closed = await filesOf(exportOf({}), { ...NO_MEDIA, mediaUnavailable: true });
    read('medien-nicht-lesbar.txt', fileOf(closed, 'medien-nicht-lesbar.txt'));
  });
}

/** The server's real information on this account: each sentence is known, and the German text lies beside it. */
export async function checkInformation(signal: AbortSignal, me: UserIdentity): Promise<void> {
  const { data, gap } = await fetchServerAccountData(me);
  signal.throwIfAborted();
  if (!data) throw new Error(`die Auskunft kam nicht vom Server: ${gap?.reason ?? 'leer'} ${gap?.status ?? ''}`);
  const own = exportOf({ categories: [{ category: 'server_konto', data }] });
  const lines = infoLinesOf(own);
  if (!lines) throw new Error('die Antwort des Servers trägt keine Auskunft');
  await drawnInGreek(signal, async () => {
    const unknown = (await loadArchiveWords(i18n.language)).untranslated(lines);
    if (unknown.length) throw new Error(`${unknown.length} Sätze des Servers ohne Übersetzung: ${unknown.map((s) => `„${s.slice(0, 60)}“`).join(', ')}`);
    const files = await filesOf(own);
    // The categories' names are keys of `daten.json`: „- name (rows): what it is".
    read('auskunft.txt', fileOf(files, 'auskunft.txt').replace(/^- [a-z_]+(?= \(\d+\):|:)/gm, '-'));
    const german = fileOf(files, 'auskunft-deutsch.txt');
    for (const { p } of lines) {
      for (const part of p) if ('g' in part && !german.includes(part.g)) throw new Error(`im deutschen Text fehlt „${part.g.slice(0, 60)}“`);
    }
  });
}
