/**
 * The „Lizenzen" page's data (3640m; card 2.3.11, building block 0.1.112):
 * `licences.json`, which every build writes beside the bundle
 * (`scripts/licences.ts`) — Aregoland's own licence and commit, the crates of
 * the WebAssembly core, the npm packages and fonts the bundle carries, every
 * licence text once by SHA-256.
 *
 * The file is the bundle's own: the shells read it from their embedded
 * bundle (`LOCAL_ASSET_PATHS` in server-base.ts), never from the server, so
 * the list always belongs to the code that shows it.
 */

export interface LicenceFile { file: string; text: string }
export interface LicenceRow { name: string; version: string; license: string; repository: string; files: LicenceFile[] }
export interface LicenceList {
  v: 1;
  commit: string;
  own: { name: string; license: string; text: string };
  core: LicenceRow[];
  web: LicenceRow[];
  texts: Record<string, string>;
}

export type LicenceOrigin = 'own' | 'core' | 'web';

/** Where the source of exactly this build lies (Forgejo, by commit). */
export const SOURCE_BASE = 'https://forgejo.aregoland.de/aregoland/aregoland/src/commit/';

let loading: Promise<LicenceList> | null = null;

/**
 * 3802: the file comes from the bundle in a blink; a load that hangs (an
 * iPhone whose whole web view stood still) is given up after this long, so it
 * is not kept for the page and the next try fetches again.
 */
export const LICENCES_WAIT_MS = 20_000;

/** Loads the list once per page; a failed or hung load is not kept (the next try fetches again). */
export function loadLicences(): Promise<LicenceList> {
  if (loading) return loading;
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), LICENCES_WAIT_MS);
  loading = fetch('/licences.json', { cache: 'no-cache', signal: abort.signal })
    .then((r) => {
      if (!r.ok) throw new Error(`licences.json: ${r.status}`);
      return r.json() as Promise<LicenceList>;
    })
    .catch((e: unknown) => {
      loading = null;
      if (abort.signal.aborted) throw new Error(`licences.json blieb ohne Antwort (${LICENCES_WAIT_MS / 1000} s gewartet)`);
      throw e;
    })
    .finally(() => clearTimeout(timer));
  return loading;
}

/** Does a row match the search (name or licence, any case)? An empty search matches all. */
export function rowMatches(query: string, ...fields: string[]): boolean {
  const q = query.trim().toLocaleLowerCase('de');
  if (!q) return true;
  return fields.some((f) => f.toLocaleLowerCase('de').includes(q));
}

const SPDX_HINTS: [RegExp, string][] = [
  [/apache/i, 'Apache-2.0'],
  [/\bmit\b/i, 'MIT'],
  [/unlicense/i, 'Unlicense'],
  [/unicode/i, 'Unicode-3.0'],
  [/\bisc\b/i, 'ISC'],
  [/open font license|\bofl\b/i, 'OFL-1.1'],
  [/affero/i, 'AGPL-3.0'],
  [/general public license/i, 'GPL-3.0'],
  [/\bbsd\b|redistribution and use in source and binary forms/i, 'BSD'],
];

/**
 * The licence a file stands for, for its card's head „Lizenztext: <SPDX>":
 * the expression itself when it names one licence; otherwise the licence of
 * the expression that the file's name or first lines point to; otherwise the
 * file's own name (a NOTICE, a COPYRIGHT file).
 */
export function licenceOfFile(expression: string, file: LicenceFile, text: string): string {
  const ids = expression.replace(/[()]/g, ' ').split(/\s+(?:OR|AND|WITH)\s+|\//i).map((s) => s.trim()).filter(Boolean);
  if (ids.length === 1 && !/notice|copyright/i.test(file.file)) return ids[0];
  const probe = `${file.file}\n${text.slice(0, 400)}`;
  for (const [re, id] of SPDX_HINTS) {
    if (!re.test(probe)) continue;
    const named = ids.find((x) => x.toLowerCase().startsWith(id.toLowerCase()));
    if (named) return named;
    if (ids.length === 0) return id;
  }
  return file.file;
}

/**
 * A licence file as paragraphs: the hard line breaks of the file are joined,
 * a blank line starts a new paragraph (sheet Lizenzen-3640, „no monospace").
 */
export function reflowParagraphs(text: string): string[] {
  return text
    .replace(/\r\n?/g, '\n')
    .split(/\n\s*\n/)
    .map((p) => p.split('\n').map((l) => l.trim()).filter(Boolean).join(' '))
    .filter(Boolean);
}

/** How many OTHER rows of the list carry exactly this text. */
export function othersWithText(list: LicenceList, hash: string, self: LicenceRow | 'own'): number {
  let n = list.own.text === hash && self !== 'own' ? 1 : 0;
  for (const row of [...list.core, ...list.web]) {
    if (row === self) continue;
    if (row.files.some((f) => f.text === hash)) n++;
  }
  return n;
}
