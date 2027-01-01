/**
 * 6785 — the public pages in Greek (scenario `house.public-page-words`): the
 * page of a made-up house with every block, each of its windows, the report
 * window, the file of a saved report, „Schreib uns" and the authenticity check. They have their own words
 * (src/public-page/words.ts), so the app's language is not touched. What the
 * house wrote is German here: it must stand untouched and say its own
 * language. The answer of the house's node is laid in, no node is asked, the
 * address bar is not moved, nothing is sent or saved.
 */

import { createElement, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import EchtheitSeite from '@/app/components/EchtheitSeite';
import PublicSpace, { type PublicSpaceData } from '@/app/components/PublicSpace';
import { SchreibUnsSeite } from '@/app/components/SchreibUns';
import { loadPageCore } from '@/app/lib/core/page-core';
import { nodeReportBody, pageReportLines, type PageData, type PageReport } from '@/app/lib/page-report';
import { reportsAsk, reportsReady } from '@/app/lib/reports-core';
import { pageSectionName } from '@/app/lib/page-section-name';
import { noFixedWord } from '@/app/lib/testmode/greek-words';
import { probeRoot } from '@/app/lib/testmode/probe-root';
import { loadReportFileWords, type FilePart } from '@/report-file/words';
import type { TFunction } from '@/i18n/lookup';
import { loadPageWords, pageLanguage, pageWord, pageWordList } from '@/public-page/words';

const LANGUAGE = 'el';

/** What the made-up house wrote — every text of it carries this word. */
const HOUSE = 'Hausprobe';
const own = (what: string) => `${HOUSE} ${what}`;

const day = (inDays: number) => new Date(Date.now() + inDays * 86_400_000).toISOString().slice(0, 10);
const file = (id: string, name: string) => ({
  entry_id: id, title: own(id), description: null, version: null, file_name: name, size_bytes: 1_500_000,
  content_hash: '', public_url: `https://files.example.org/${name}`, seal_json: null, updated_at: `${day(-3)}T10:00:00Z`,
});

const PAGE = (): PublicSpaceData => ({
  slug: 'hausprobe',
  space: { id: 'hausprobe', name: HOUSE, description: own('Text'), language: 'de', tags: [], member_count: 5, created_at: day(-30), al_h_id: null },
  impressum: { name: own('Name'), address: own('Ort'), contact: own('Post'), vertretung: own('Person'), register: own('Nummer'), ustid: own('Steuer') },
  granted_at: day(-30),
  events: [{ post_id: 'e', title: own('Fest'), event_date: day(4), event_time: '18:00', event_end_time: '20:00', event_location: own('Garten'), description: own('Notiz'), rrule: null, updated_at: day(-1) }],
  downloads: [file('Bild', 'a.jpg'), file('Foto', 'b.png'), file('Film', 'c.mp4'), file('Blatt', 'd.pdf'), file('Programm', 'e.apk'), file('Paket', 'f.exe')],
  show_member_count: true,
  site: {
    blocks: {
      app: {}, termine: {}, dateien: {},
      willkommen: { text: own('Gruss') },
      links: { items: [{ title: own('Verweis'), url: 'https://example.org/' }] },
      angebot: { items: [{ title: own('Angebot'), text: own('Mehr') }] },
      beitreten: { heading: own('Beitritt'), text: own('Bitte'), invite: 'https://app.aregoland.eu/?invite=ABCDEF' },
      kontakt: { address: own('Weg'), phone: '05661 914408', email: 'post@example.org', hours: own('Zeit') },
      news: { items: [{ title: own('Neues'), text: own('Bericht'), date: day(-2) }] },
      'recht:datenschutz': { text: own('Recht ').repeat(80) }, 'recht:agb': { text: own('Regel') }, 'recht:widerruf': { text: own('Frist') },
    },
  },
});

/** In Latin letters in every language: names, addresses, files, units, the law, the Greek word for e-mail; „Website" is a field only robots fill. */
const SAME_EVERYWHERE = [
  // The report window names the address it is open on: dev, the app, a house's own (6858). Empty would split every word.
  ...(location.host ? [location.host] : []),
  /\bAregoland\b/, /\b(?:app\.)?aregoland\.eu(?:\/echtheit)?/, /\bemail\b/, /\bAndroid\b/, /\bWindows\b/, /\bLinux\b/, /\bMac\b/, /\biPhone\b/, /\biPad\b/,
  /\bAL-ID\b/, /\bPDF\b/, /\bZIP\b/, /\(UTC\)/, /§ 5 DDG/, /\b(?:files\.)?example\.org\b/, /\bpost@/, /\b[a-f]\.(?:jpg|png|mp4|pdf|apk|exe)\b/, /\.(?:apk|exe)\b/, /\{\w+\}/, /\bWebsite\b/,
  new RegExp(`\\b${HOUSE}(?: \\p{Script=Latin}+)?`),
];

async function inLanguage(language: string, signal: AbortSignal, look: (host: HTMLElement, show: (node: ReactNode) => void) => Promise<void>): Promise<void> {
  const before = pageLanguage();
  const { host, root, done } = probeRoot(
    signal,
    'position:fixed;left:0;top:0;width:400px;height:700px;opacity:0.01;pointer-events:none;overflow:hidden;transform:translateZ(0)',
    { 'aria-hidden': 'true', inert: '' },
  );
  try {
    if ((await loadPageWords(language)) !== language) throw new Error(`die Worte der öffentlichen Seite in „${language}“ kamen nicht — nichts geprüft`);
    let round = 0;
    await look(host, (node) => {
      round += 1;
      flushSync(() => root.render(createElement('div', { key: round }, node)));
      signal.throwIfAborted();
    });
  } finally {
    done();
    await loadPageWords(before);
  }
}

const inGreek = (signal: AbortSignal, look: (draw: (node: ReactNode, state: string) => Promise<HTMLElement>) => Promise<void>): Promise<void> =>
  inLanguage(LANGUAGE, signal, (host, show) => look(async (node, state) => {
    show(node);
    noFixedWord(state, host, SAME_EVERYWHERE);
    return host;
  }));

const page = (fenster: string, schreibUns?: 'offen' | 'kachel') =>
  createElement(PublicSpace, { slug: 'hausprobe', schreibUns, vorgelegt: { data: PAGE(), fenster } });

/** The page itself, each section in its window, and the page of a house that is not there. */
export async function checkPageWords(signal: AbortSignal): Promise<void> {
  await inGreek(signal, async (draw) => {
    const host = await draw(page('', 'kachel'), 'erste Seite');
    const name = [...host.querySelectorAll<HTMLElement>('h1')].find((h) => h.textContent === HOUSE);
    if (name?.lang !== 'de' || name.dir !== 'auto') throw new Error('der Name des Hauses steht nicht in der Sprache des Hauses da');
    const tiles = [...host.querySelectorAll<HTMLElement>('[data-kachel]')].map((k) => k.dataset.kachel!);
    for (const id of ['schreiben', 'links', 'angebot', 'beitreten', 'kontakt', 'news', 'termine', 'dateien', 'recht']) {
      if (!tiles.includes(id)) throw new Error(`der Bereich „${id}“ fehlt auf der Seite`);
    }
    for (const id of tiles) await draw(page(id, 'kachel'), `Fenster „${id}“`);
    await draw(createElement(PublicSpace, { slug: 'hausprobe', vorgelegt: { data: null, fenster: '' } }), 'Haus fehlt');
  });
}

/** „Inhalt melden" with every tick set, and „Als Beweis speichern" behind it. */
export async function checkReportWords(signal: AbortSignal): Promise<void> {
  // The report's rules come with their own small module; the window stands once it is there.
  await loadPageCore();
  await inGreek(signal, async (draw) => {
    const host = await draw(page('melden'), 'Inhalt melden');
    for (const id of ['threat', 'copyright'] as const) {
      const row = [...host.querySelectorAll<HTMLElement>('[role="checkbox"]')].find((r) => r.textContent?.trim() === pageWord(`reason_${id}`));
      if (!row) throw new Error(`der Grund „${id}“ fehlt`);
      flushSync(() => row.click());
    }
    noFixedWord('Inhalt melden, Gefahr und Urheberrecht', host, SAME_EVERYWHERE);
    const save = [...host.querySelectorAll('button')].find((b) => b.textContent?.trim() === pageWord('saveProof'));
    if (!save) throw new Error('der Knopf „Als Beweis speichern“ fehlt');
    flushSync(() => save.click());
    noFixedWord('Als Beweis speichern', host, SAME_EVERYWHERE);
  });
  await checkReportFile();
}

const report = (id: string | null, title: string | null, said: boolean): PageReport => ({
  snapshot: { url: 'https://example.org/', host: 'example.org', slug: 'hausprobe', house: HOUSE, seenAt: Date.now(), data: PAGE() as unknown as PageData },
  target: { kind: id ? 'block' : 'house', id, title },
  reasons: said ? ['insult', 'spam', 'inappropriate', 'threat', 'mobbing', 'copyright', 'other'] : [],
  note: '', name: '', goodFaith: said, contact: '',
});

/** Fixed in the file in every language: how the check value and the signature are made, the made-up values. */
const SAME_IN_FILE = [...SAME_EVERYWHERE, /https?:\/\/\S*/, /\bUTC\b/, /\bSHA-256\b/, /\bECDSA\b/, /\bBase64\b/, /aregoland\/report-proof\/\S+/, /\bPROBE\d*\b/, /-[\dT-]+\.(?:pdf|zip)\b/];

/** The saved report as a file (PDF, `meldung.txt`, `echtheit.txt`, its name): the saver's language; what is sent keeps its stored names. */
async function checkReportFile(): Promise<void> {
  await reportsReady();
  const greek = await loadReportFileWords(LANGUAGE);
  if (greek.language !== LANGUAGE) throw new Error('die griechischen Worte der Datei fehlen');
  const read = (state: string, lines: readonly string[]) => {
    const paper = document.createElement('div');
    paper.append(...lines.map((l) => { const p = document.createElement('p'); p.textContent = l; return p; }));
    noFixedWord(state, paper, SAME_IN_FILE);
  };
  const cases = [
    { r: report(null, null, true), nodeOk: true, stampedAt: Date.now(), alId: 'PROBE1' },
    { r: report('news', 'Neuigkeiten', true), nodeOk: false, stampedAt: null, alId: null },
    { r: report('recht', 'Rechtliches', false), nodeOk: null, stampedAt: null, alId: null },
  ];
  for (const { r, ...extra } of cases) read('Datei der Meldung', pageReportLines(r, greek, { ...extra, fingerprint: 'PROBE2' }));
  // The kept report in the app: the files' names and `echtheit.txt`.
  type Own = Array<{ s: string } | { f: string; args?: Record<string, FilePart[]> }>;
  const own = (line: Own) => greek.line(line.map((p): FilePart => ('f' in p ? { t: p.f, args: p.args } : p)));
  for (const proof of [null, { fingerprint: 'PROBE2', deviceId: 'PROBE3', signature: 'PROBE4', confirmedAt: null }, { fingerprint: 'PROBE2', deviceId: 'PROBE3', signature: 'PROBE4', confirmedAt: Date.now(), confirmedAlId: 'PROBE1' }]) {
    const kept = { id: 'PROBE', savedAt: Date.now(), target: { name: HOUSE }, reporter: { alId: 'PROBE1' }, messages: [], proof };
    const plan = reportsAsk<{ names: { pdf: Own; zip: Own }; proofLines: Own[] }>({ q: 'share', op: 'files', input: JSON.stringify({ report: kept, canonical: '' }) });
    read('echtheit.txt', plan.proofLines.map(own).map((l) => l.replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/, '')));
    read('Name der Datei', [own(plan.names.pdf), own(plan.names.zip)]);
  }
  // What goes to the founder keeps the stored German name, whatever the visitor reads.
  const sent = nodeReportBody(cases[1].r) as { target?: { title?: string } };
  if (sent.target?.title !== 'Neuigkeiten') throw new Error('die gesendete Meldung trägt nicht den gespeicherten Namen des Bereichs');
  // The app says our own names in its language, a heading of the house as written (6785di).
  const t = ((key: string) => key) as unknown as TFunction;
  const named = (id: string, title: string | null) => pageSectionName({ id, title }, t);
  for (const [id, title] of [['news', 'Neuigkeiten'], ['recht', null], ['willkommen', 'Willkommen'], ['willkommen', null], ['angebot', 'Was wir machen']] as const) {
    if (named(id, title) !== `spaces.siteName_${id}`) throw new Error(`der Gründer liest den Bereich „${id}“ nicht in der Sprache der App`);
  }
  if (named('willkommen', `${HOUSE} Fest!`) !== `${HOUSE} Fest!`) throw new Error('die eigene Überschrift des Hauses fehlt beim Gründer');
}

/** A German title inside an Arabic sentence keeps its „!“ at its end — in the choice, and in the sentence of „Als Beweis speichern“ (6785dh). */
export async function checkTitleDirection(signal: AbortSignal): Promise<void> {
  await loadPageCore();
  const title = own('Fest!');
  const data = PAGE();
  data.site!.blocks.willkommen = { heading: title, text: own('Gruss') };
  await inLanguage('ar', signal, async (host, show) => {
    show(createElement('div', { dir: 'rtl' }, createElement(PublicSpace, { slug: 'hausprobe', vorgelegt: { data, fenster: 'melden' } })));
    const ends = (state: string) => {
      const walk = document.createTreeWalker(host, NodeFilter.SHOW_TEXT);
      for (let node = walk.nextNode(); node; node = walk.nextNode()) {
        const at = node.nodeValue!.indexOf(title);
        if (at < 0) continue;
        const left = (i: number) => { const r = document.createRange(); r.setStart(node!, i); r.setEnd(node!, i + 1); return r.getBoundingClientRect(); };
        const [last, mark] = [left(at + title.length - 2), left(at + title.length - 1)];
        if (!mark.width || Math.abs(mark.left - last.right) > 2) throw new Error(`${state}: das „!“ steht nicht hinter der Überschrift des Hauses`);
        return node.parentElement!;
      }
      throw new Error(`${state}: die Überschrift des Hauses fehlt`);
    };
    const row = ends('Auswahl').closest<HTMLElement>('[role="checkbox"]');
    if (!row) throw new Error('die Auswahl des Bereichs fehlt');
    flushSync(() => row.click());
    const save = [...host.querySelectorAll('button')].find((b) => b.textContent?.trim() === pageWord('saveProof'));
    if (!save) throw new Error('der Knopf „Als Beweis speichern“ fehlt');
    flushSync(() => save.click());
    ends('Als Beweis speichern');
  });
}

/** „Schreib uns", the authenticity check, and every single text of the table. */
export async function checkOtherPageWords(signal: AbortSignal): Promise<void> {
  await inGreek(signal, async (draw) => {
    await draw(createElement(SchreibUnsSeite, { fusszeile: null }), 'Schreib uns');
    await draw(createElement(EchtheitSeite), 'Echtheit prüfen');
    await draw(pageWordList().map(([key, text]) => createElement('p', { key }, text)), 'alle Worte');
  });
}
