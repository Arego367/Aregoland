/**
 * 6785 — the public pages in Greek (scenario `house.public-page-words`): the
 * page of a made-up house with every block, each of its windows, the report
 * window, „Schreib uns" and the authenticity check. They have their own words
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
import { noFixedWord } from '@/app/lib/testmode/greek-words';
import { probeRoot } from '@/app/lib/testmode/probe-root';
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
  /\bAregoland\b/, /\b(?:app\.)?aregoland\.eu(?:\/echtheit)?/, /\bemail\b/, /\bAndroid\b/, /\bWindows\b/, /\bLinux\b/, /\bMac\b/, /\biPhone\b/, /\biPad\b/,
  /\bAL-ID\b/, /\bPDF\b/, /\bZIP\b/, /\(UTC\)/, /§ 5 DDG/, /\b(?:files\.)?example\.org\b/, /\bpost@/, /\b[a-f]\.(?:jpg|png|mp4|pdf|apk|exe)\b/, /\.(?:apk|exe)\b/, /\{\w+\}/, /\bWebsite\b/,
  new RegExp(`\\b${HOUSE}(?: \\p{Script=Latin}+)?`),
];

async function inGreek(signal: AbortSignal, look: (draw: (node: ReactNode, state: string) => Promise<HTMLElement>) => Promise<void>): Promise<void> {
  const before = pageLanguage();
  const { host, root, done } = probeRoot(
    signal,
    'position:fixed;left:0;top:0;width:400px;height:700px;opacity:0.01;pointer-events:none;overflow:hidden;transform:translateZ(0)',
    { 'aria-hidden': 'true', inert: '' },
  );
  try {
    if ((await loadPageWords(LANGUAGE)) !== LANGUAGE) throw new Error('die griechischen Worte der öffentlichen Seite kamen nicht — nichts geprüft');
    let round = 0;
    await look(async (node, state) => {
      round += 1;
      flushSync(() => root.render(createElement('div', { key: round }, node)));
      signal.throwIfAborted();
      noFixedWord(state, host, SAME_EVERYWHERE);
      return host;
    });
  } finally {
    done();
    await loadPageWords(before);
  }
}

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
}

/** „Schreib uns", the authenticity check, and every single text of the table. */
export async function checkOtherPageWords(signal: AbortSignal): Promise<void> {
  await inGreek(signal, async (draw) => {
    await draw(createElement(SchreibUnsSeite, { fusszeile: null }), 'Schreib uns');
    await draw(createElement(EchtheitSeite), 'Echtheit prüfen');
    await draw(pageWordList().map(([key, text]) => createElement('p', { key }, text)), 'alle Worte');
  });
}
