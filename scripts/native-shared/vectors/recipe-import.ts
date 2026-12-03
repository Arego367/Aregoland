/**
 * Recipe import vectors (N2 follow-up 4460i; card 14, 0.1.106 part 3): how
 * Kochen reads a recipe from outside, written by the web app's own
 * `recipe-import.ts` —
 *
 *   * `recipeFromHtml`: the schema.org `Recipe` a page publishes in its
 *     `application/ld+json` blocks — the block found in any case and quote,
 *     broken JSON skipped, the node in an array, in `@graph` or with a type
 *     list, name, ingredients (`recipeIngredient` or `ingredients`, only
 *     texts), steps (a text cut into sentences, `HowToStep`, sections with
 *     `itemListElement`, names), the persons from `recipeYield`, entities and
 *     tags, the host as the name when there is none (`www.` dropped, the link
 *     itself when it is no URL), pages without a recipe, a code point out of
 *     range, values that are no text;
 *   * `recipeFromWikitext`, `wikiPlain`, `wikibooksUrl`: a Wikibooks-Kochbuch
 *     page — the RezeptBox's „Portionen" and „Vegetarisch", the sections
 *     „Zutaten" and „Zubereitung" (lists or paragraphs, headings of every
 *     depth), the markup (comments, refs, templates, links, external links,
 *     bold, tags, `&nbsp;`), the page's address with its encoding;
 *   * `searchWikibooks`, `loadWikibooksRecipe` against a stand-in Wikibooks:
 *     the word too short, the address asked, the navigation pages left out,
 *     the names without „Kochbuch/", a page that is missing.
 *
 * Arguments as JSON text (absent = `undefined`; for a page also the
 * `hostname` the adapter's URL gives, `null` when the link is none), the
 * answer as JSON text or the error it threw. A new ingredient id is `id-<n>`,
 * counted per step. Since 4460i the file is an adapter over the core (card 14
 * part `import`, `core/tests/vectors_recipe_import.rs`).
 */
type Step = { op: string; [k: string]: unknown };
const j = (v: unknown) => (v === undefined ? undefined : JSON.stringify(v));
const val = (t: unknown) => (t === undefined ? undefined : JSON.parse(t as string));

/** What the adapter hands in for a page's link: the URL's host, `null` when it is no URL. */
function hostnameOf(url: unknown): string | null {
  try {
    return new URL(url as string).hostname;
  } catch {
    return null;
  }
}

const ld = (data: unknown, attrs = 'type="application/ld+json"') => `<script ${attrs}>${typeof data === 'string' ? data : JSON.stringify(data)}</script>`;
const page = (...blocks: string[]) => `<!doctype html><html><head><title>x</title>${blocks.join('\n')}</head><body><p>Text</p></body></html>`;
const recipe = (o: Record<string, unknown> = {}) => ({ '@context': 'https://schema.org', '@type': 'Recipe', name: 'Apfelkuchen', recipeIngredient: ['500 g Mehl', '3 Eier', 'Salz'], recipeInstructions: 'Mehl sieben. Eier schlagen. dann backen.', recipeYield: '4 Portionen', ...o });

const PAGES: [string, string][] = [
  [page(ld(recipe())), 'https://www.chefkoch.de/rezepte/1/apfel.html'],
  [page(ld({ '@context': 'https://schema.org', '@graph': [{ '@type': 'WebPage', name: 'Seite' }, recipe({ name: 'Im Graph' })] })), 'https://example.org/a'],
  [page(ld([{ '@type': 'Organization' }, recipe({ name: 'In der Liste', '@type': ['Recipe', 'Thing'] })])), 'http://blog.example/x'],
  [page(ld(recipe({ name: '', recipeIngredient: undefined, ingredients: ['1 Prise Salz', 4, null, ' ', '<b>2</b>&nbsp;EL &amp; mehr'] }))), 'https://www.www.example.com/'],
  [page(ld(recipe({ name: undefined, recipeIngredient: [] }))), 'https://leer.example/'],
  [page(ld('{ kaputt'), ld(recipe({ name: 'Nach kaputt' }))), 'https://x.example/'],
  [page(ld(recipe({ name: 'Groß &quot;Ä&quot; &#228;&#8364; &#39;x&apos; &lt;b&gt;', recipeInstructions: [{ '@type': 'HowToStep', text: 'Schritt <i>eins</i>.' }, { '@type': 'HowToStep', name: 'Nur Name' }, { '@type': 'HowToSection', itemListElement: [{ text: 'Innen' }, 'Text. Noch einer. und klein'] }, 5, null, { text: '' }] })), "type='application/ld+json'"), 'https://x.example/'],
  [page(ld(recipe({ recipeYield: ['6', '6 Stück'] }), 'TYPE="APPLICATION/LD+JSON" data-x="1"').replace('<script', '<SCRIPT').replace('</script>', '</SCRIPT>')), 'https://x.example/'],
  [page(ld(recipe({ recipeYield: 12 })), 'id="a" type="application/ld+json"'), 'keine url'],
  [page(ld(recipe({ recipeYield: '0' }))), 'https://x.example/'],
  [page(ld(recipe({ recipeYield: '100' }))), 'https://x.example/'],
  [page(ld(recipe({ recipeYield: '  12abc', recipeInstructions: 'Ein Satz.  Zweiter Satz.\nDritter: Ä geht. Ö auch. Ü ja. É nicht.' }))), 'https://x.example/'],
  [page(ld(recipe({ recipeYield: [], recipeInstructions: { itemListElement: [] } }))), 'https://x.example/'],
  [page(ld(recipe({ recipeYield: { value: 3 }, recipeInstructions: true }))), 'https://x.example/'],
  [page(ld(recipe({ name: 'Zwei' })), ld(recipe({ name: 'Drei' }))), 'https://x.example/'],
  [page(ld({ '@type': 'Thing', '@graph': { '@type': 'Recipe', name: 'Graph als Objekt', recipeIngredient: ['1 Ei'] } })), 'https://x.example/'],
  [page(ld({ '@type': 'Thing', '@graph': [{ '@type': 'Thing' }] }), ld(recipe({ name: 'Danach' }))), 'https://x.example/'],
  [page('<script type="application/ld+json">' + JSON.stringify(recipe())), 'https://x.example/'],
  [page('<script type="text/javascript">var a=1</script>'), 'https://x.example/'],
  [page(ld(recipe({ name: 'Weit &#1114112;' }))), 'https://x.example/'],
  [page(ld(recipe({ name: 'Halb &#55357; Paar' }))), 'https://x.example/'],
  [page(ld(recipe({ name: 'Tag <a href="x">Link</a> <> < offen', recipeIngredient: ['200 g Zucker <br/>fein'] }))), 'https://x.example/'],
  [page(ld(recipe({ name: 5, recipeIngredient: '1 Ei' }))), 'https://x.example/'],
  [page(ld(null), ld(0), ld('"text"'), ld(recipe({ name: 'Nach null' }))), 'https://x.example/'],
  ['', 'https://x.example/'],
];

const WIKI = `{{:Kochbuch/_Vorlage/_RezeptBox
| Portionen = 4 Personen
| Vegetarisch = Ja
| Zeit = 30 min
}}
Einleitung mit [[Link]].
== Zutaten ==
* 500 g [[Kochbuch/ Mehl|Mehl]]
* 3 ''Eier'' <!-- frisch -->
* 1 Prise '''Salz'''<ref>Quelle</ref>
* {{Vorlage:Hinweis}}
# 1 TL [https://example.org Zimt]
kein Listenpunkt
== Zubereitung ==
# Mehl sieben.
# Eier&nbsp;schlagen <small>gut</small>.
== Tipps ==
* nichts`;

const WIKIS: [string, string][] = [
  ['Kochbuch/ Apfelkuchen', WIKI],
  ['Kochbuch/Pfannkuchen', WIKI.replace('Ja', 'Vegan').replace('# Mehl sieben.\n# Eier&nbsp;schlagen <small>gut</small>.', 'Erst das Mehl.\nDann rühren.\n\n\nZweiter Absatz {{x}}.\n \nDritter.')],
  ['Rührei', '{{:kochbuch/ vorlage/ rezeptbox|Portionen=abc|Vegetarisch=nein}}\n=== Zutaten für 2 ===\n*2 Eier\n=== Zubereitungsschritte ===\nRühren.\r\n== ==\n* weg'],
  ['Kochbuch/ Ohne Box', '==Zutaten==\r\n*1 Ei\r\n==Zubereitung==\r\n#Kochen\r\n'],
  ['Kochbuch/ Leer', ''],
  ['Kochbuch/ Zahl', '{{:Kochbuch/Vorlage/RezeptBox | Portionen = 120 }}\n== zutaten ==\n* [[a|b|c]] [[d]] [[e|f]x]] [http://x.y/z  Text mit ] ]\n==== Zubereitung ====\n{{a {{b}} c}}'],
  ['Kochbuch/ Gleich', '== Zutaten == extra ==\n* 1 Ei\n====\n* weg\n= Zubereitung =\n# nein'],
  ['Kochbuch/ Ref', '== Zutaten ==\n* a<ref name="x"/>b<REF>c</REF>d<reference>e</ref>f\n* <ref>offen\n== Zubereitung ==\n\n'],
  ['Kochbuch/ Halb \ud800', WIKI],
];

const PLAIN = ["'''fett''' und ''kursiv'' ''''vier''''", '<!-- a --> b <!-- offen', '{{{x}}}', '[[]]', '[[a]]b]]', '[[a|]]', '[https://x  ]', '[http://x]', '[ftp://x y]', 'a&nbsp;&nbsp;b', '<b>c</b>', '  \t\n x   ', '<ref>x</ref', '<ref x="/">y</ref>', '<<a>>'];
const TITLES = ['Kochbuch/ Apfelkuchen', 'Kochbuch/Ä ö ß', 'a#b?c&d=e/f', '100% Liebe', 'x🍎y', 'lone \udc00', ''];
const QUERIES = ['', ' a ', 'ab', '  Apfel kuchen  ', 'ä'];
const SEARCHES: unknown[] = [
  [{ title: 'Kochbuch/ Apfelkuchen' }, { title: 'Kochbuch/ Vorlage/ RezeptBox' }, { title: 'Kochbuch/Zutaten/Mehl' }, { title: 'Kochbuch/ Rezepten' }, { title: 'Kochbuch/ KOCHZUBEHÖR' }, { title: 'Kochbuch/ Kochzubehör_x' }, { title: 'Kochbuch/ Maßangaben' }, { title: 'Kochbuch/ MASSANGABEN' }, { title: 'Anderes' }, { title: 'Kochbuch/   ' }, { title: 'Kochbuch/ Kochkurs:Teil' }],
  [],
  [{ title: 5 }],
  [{}],
  [null],
];

type Fake = { url: string; body: unknown; status?: number };
const fetcherFor = (body: unknown, status = 200) => {
  const seen: Fake = { url: '', body, status };
  const fetcher = (async (url: string) => {
    seen.url = String(url);
    return { ok: status >= 200 && status < 300, status, json: async () => body } as Response;
  }) as unknown as typeof fetch;
  return { seen, fetcher };
};

export const SCENARIOS: { name: string; steps: Step[] }[] = [
  { name: 'a recipe from a page', steps: PAGES.map(([html, url]) => ({ op: 'html', html: j(html), url: j(url), hostname: j(hostnameOf(url)) })) },
  { name: 'values that are no page', steps: [[5, 'https://x.example/'], [null, 'https://x.example/'], [page(ld(recipe())), null]].map(([html, url]) => ({ op: 'html', html: j(html), url: j(url), hostname: j(hostnameOf(url)) })) },
  { name: 'a Wikibooks page', steps: WIKIS.map(([title, wikitext]) => ({ op: 'wikitext', title: j(title), wikitext: j(wikitext) })) },
  { name: 'values that are no Wikibooks page', steps: [[5, 'x'], ['Kochbuch/ x', null]].map(([title, wikitext]) => ({ op: 'wikitext', title: j(title), wikitext: j(wikitext) })) },
  { name: 'wiki markup to plain text', steps: PLAIN.map((text) => ({ op: 'plain', text: j(text) })) },
  { name: 'a page address', steps: TITLES.map((title) => ({ op: 'url', title: j(title) })) },
  { name: 'a search', steps: [...QUERIES.map((query) => ({ op: 'search', query: j(query), search: j(SEARCHES[0]) })), ...SEARCHES.slice(1).map((s) => ({ op: 'search', query: j('Apfel'), search: j(s) }))] },
  { name: 'a page loaded', steps: [{ op: 'load', title: j('Kochbuch/ Apfelkuchen'), body: j({ parse: { wikitext: WIKI } }) }, { op: 'load', title: j('Kochbuch/ Fehlt'), body: j({ error: 'missingtitle' }) }] },
];

export async function build() {
  await (await import('../../../src/app/lib/core/app-core')).whenCards();
  const I = await import('../../../src/app/lib/recipe-import');
  let n = 0;
  const realUuid = crypto.randomUUID.bind(crypto);
  (crypto as { randomUUID: () => string }).randomUUID = () => `id-${++n}` as ReturnType<typeof crypto.randomUUID>;
  const run = async (st: Step): Promise<unknown> => {
    switch (st.op) {
      case 'html': return I.recipeFromHtml(val(st.html) as string, val(st.url) as string);
      case 'wikitext': return I.recipeFromWikitext(val(st.title) as string, val(st.wikitext) as string);
      case 'plain': return I.wikiPlain(val(st.text) as string);
      case 'url': return I.wikibooksUrl(val(st.title) as string);
      case 'search': {
        const f = fetcherFor({ query: { search: val(st.search) } });
        const hits = await I.searchWikibooks(val(st.query) as string, f.fetcher);
        return { url: f.seen.url, hits };
      }
      case 'load': {
        const f = fetcherFor(val(st.body));
        const r = await I.loadWikibooksRecipe(val(st.title) as string, f.fetcher);
        return { url: f.seen.url, recipe: r };
      }
      default: throw new Error(`recipe-import vectors: no op ${st.op}`);
    }
  };
  try {
    const scenarios = [];
    for (const sc of SCENARIOS) {
      const steps = [];
      for (const st of sc.steps) {
        n = 0;
        let ret: unknown;
        try {
          ret = JSON.stringify(await run(st));
        } catch (e) {
          ret = { throws: (e as Error).name };
        }
        steps.push({ ...st, ret });
      }
      scenarios.push({ name: sc.name, steps });
    }
    return {
      note: 'Card 14 recipe import (4460i): every step is one function of recipe-import.ts with its arguments as JSON text (absent = undefined; a page step also carries the hostname the adapter hands in, null when the link is no URL; search and load run against a stand-in Wikibooks and answer the address asked too) and its answer ret as JSON text, or the error it threw; a new ingredient id is id-<n>, counted per step.',
      sources: ['src/app/lib/recipe-import.ts'],
      scenarios,
    };
  } finally {
    (crypto as { randomUUID: () => string }).randomUUID = realUuid;
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const all = doc.scenarios.flatMap((s) => s.steps as { op: string; ret: unknown }[]);
  const out: string[] = [];
  const need = (what: string, f: (s: { op: string; ret: unknown }) => boolean) => { if (!all.some(f)) out.push(`recipe-import: ${what}`); };
  const has = (s: { ret: unknown }, t: string) => typeof s.ret === 'string' && s.ret.includes(t);
  need('no page gave a recipe', (s) => s.op === 'html' && has(s, '"name":"Apfelkuchen"') && has(s, '"id":"id-1"'));
  need('no page was without one', (s) => s.op === 'html' && s.ret === 'null');
  need('no Wikibooks page was vegan', (s) => s.op === 'wikitext' && has(s, '"sorts":["vegan","vegetarian"]'));
  need('no navigation page was left out', (s) => s.op === 'search' && has(s, 'Apfelkuchen') && !has(s, 'RezeptBox'));
  need('nothing threw', (s) => typeof s.ret === 'object' && s.ret !== null);
  return out;
}
