/**
 * Cooking text vectors (N2 follow-up 4460g; card 14, 0.1.106): what Kochen
 * reads out of plain text, written by the web app's own functions —
 *
 *   * `allergensOfIngredient` / `allergensOfIngredients` (`allergens.ts`): the
 *     14 EU allergens an ingredient name carries by the word list — stems in
 *     compounds, the whole words „Ei"/„Eier", the compounds that do not count,
 *     case, Unicode letters and what is no letter, a list of names (each
 *     allergen once, in the regulation's order), values that are no text;
 *   * `splitIngredientLine` (`recipe-import.ts`): an ingredient line into
 *     amount and name — numbers, decimals, fractions and the fraction
 *     characters, ranges, „ca.", units in any case, white space of every kind,
 *     lines without an amount;
 *   * `recipeFromPhotoText` (`recipe-from-text.ts`): the text read from a
 *     recipe photo into name, ingredients and steps — headings in any case and
 *     their word boundary, lists without headings, list marks, numbered and
 *     running steps, the switch to steps on a long sentence, amounts read with
 *     low confidence, empty and broken results;
 *   * `letters`: the code points `\p{L}` takes in the JavaScript that wrote
 *     this file, as ranges — the core's table (`letters.rs`) must equal them.
 *
 * Arguments as JSON text (absent = `undefined`), the answer as JSON text or
 * the error it threw. A new ingredient id is `id-<n>`, counted per step.
 * Since 4460g the files are adapters over the core (card 14 part `text`,
 * `core/tests/vectors_cooking_text.rs`).
 */
import { letterRanges } from '../../update-letters.mjs';

type Step = { op: string; [k: string]: unknown };
const j = (v: unknown) => (v === undefined ? undefined : JSON.stringify(v));

const NAMES: unknown[] = [
  'Weizenmehl', '200 g Weizenmehl', 'Buchweizenmehl', 'Reismehl', 'Haselnussmus', 'Kokosmilch', 'Mandelmilch', 'Erdnussbutter', 'Erdnüsse',
  'Muskatnuss', 'Kokosnuss', 'Ei', 'Eier', '2 Eier', 'Eis', 'Reis', 'Eigelb', 'Eiweiß', 'Mayo', 'EI', 'Rührei', 'Crème fraîche', 'creme fraiche',
  'Rotwein', 'Weintraube', 'Weinstein', 'Trockenobst', 'Senf-Dressing', 'Sellerie_salz', 'Lachs123filet', 'Thunfischsalat', 'Tintenfischringe',
  'Garnelen', 'Jakobsmuscheln', 'Tahin', 'Sesamöl', 'Sojasoße', 'Tofu', 'Lupinenmehl', 'Glutenfreies Mehl', 'glutenfrei', 'Butterbohnen', 'Kakaobutter',
  'Hafermilch', 'Haferflocken', 'MILCH', 'Straße', 'Sahne-Quark', 'Mozzarella di Bufala', 'Gouda, gerieben', 'Spätzle', 'SPÄTZLE', 'Brötchen', 'Grieß',
  'Griess', 'Paniermehl', 'Pistazien', 'Cashewkerne', 'Macadamia', 'Paranüsse', 'Erdnussöl', 'Molke', 'Kefir', 'Seitan', 'Miso-Paste', 'Edamame',
  'ΣΊΣΥΦΟΣ', 'İstanbul-Brot', 'x́milch', 'Milch­reis', '\ud800Milch', 'Milch😀Reis', 'MILCH Eier', 'Ölsardinen', 'Shrimps',
  '', '   ', '---', '123', 'Wasser', 'Salz, Pfeffer', 'Seelachsfilet', 'Flusskrebse', 'Schnecken', 'Austernpilze', 'Krebsfleisch',
  null, 5, true, {}, ['Milch'],
];
const NAME_LISTS: unknown[] = [
  ['Milch', 'Eier', 'Mehl'], ['Mehl', 'Milch', 'Mehl'], [], ['Wasser', 'Salz'], ['Senf', 'Lupine', 'Weizen', 'Austern', 'Sesam', 'Krabben', 'Erdnuss', 'Soja', 'Lachs', 'Nüsse', 'Sellerie', 'Wein', 'Ei'],
  'Ei', 'Milch', '', [null], ['Milch', 5], null, 5, {}, [['Milch']],
];
const LINES: unknown[] = [
  '500 g Hackfleisch', 'Salz, Pfeffer', '½ TL Salz', '1 ½ EL Öl', 'ca. 200 g Mehl', 'CA. 2 Eier', 'Ca.3 Stk. Zwiebeln', '2-3 Zehen Knoblauch',
  '2 – 3 EL Öl', '1,5 kg Kartoffeln', '1.5 l Milch', '3/4 l Sahne', '200g Mehl', '200 G Mehl', '2 Prisen Salz', '1 Päckchen Vanillezucker',
  '1 PÄCKCHEN Backpulver', '2 Stück', '2 Stück ', '2', '  ', '', 'Eier 2', '2\tEier', '2 g Mehl', '2 g Zucker', '1/2', '1 /2 TL Zimt',
  '10.5.6 Dinge', '１２ g Mehl', '1 msp. Muskat', '1 Msp Muskat', '3 Ä Dinge', '1 x Ei', '¾ Tasse Milch', '⅓⅔ Zeug', '2 ⅛ l', ' 4 Scheiben   Brot ',
  'ca.  5 Zweige Thymian', 'ca. Salz', '1-2,5 dl Wasser', '1 – 2 Liter', '2 Esslöffel Zucker', '1 Bund. Petersilie', '3 Äpfel', '7 ß', 'ca.\n2 g x',
  '5 kg', '5 kg ', '1 Glas Gurken', '1 GLÄSER x', '12345678901234567890 g Mehl', '0,5 Würfel Hefe', 'x 2 g',
  null, 5, undefined, {},
];

const w = (text: string, confidence: number) => ({ text, confidence });
const line = (text: string, ...confs: number[]) => ({ text, confidence: 90, words: text.trim().split(/\s+/).map((t, i) => w(t, confs[i] ?? 95)) });
const RESULTS: unknown[] = [
  { text: '', lines: [line('Pfannkuchen'), line('Zutaten'), line('200 g Mehl', 90, 50), line('2 Eier', 40), line('- Salz'), line('Zubereitung'), line('1. Mehl und Eier verrühren.'), line('2) In der Pfanne'), line('backen.')] },
  { text: '', lines: [line('Apfelkuchen'), line('3 Äpfel'), line('ca. 200 g Zucker', 95, 60), line('½ Zitrone', 30), line('Alles mischen. Dann backen! danach essen. Ende?  Ja.'), line('Ölen   und  Äpfel schälen.')] },
  { text: '', lines: [line('Nur ein Name')] },
  { text: '', lines: [line('   '), line('')] },
  { text: '', lines: [] },
  { text: '', lines: [line('ZUTATEN:'), line('• Butter'), line('* Zucker'), line('· Zimt'), line('– Nüsse'), line('-Salz'), line('So geht\'s'), line('Rühren.')] },
  { text: '', lines: [line('Zutatenliste'), line('Du brauchst'), line('2 Eier'), line('so gehts'), line('Kochen')] },
  { text: '', lines: [line('Suppe'), line('Einkaufsliste'), line('1 l Wasser'), line('Salz'), line('Das Wasser in einem großen Topf zum Kochen bringen.'), line('Salz dazu.')] },
  { text: '', lines: [line('Brot'), line('SO WIRD\'S GEMACHT'), line('12. Teig kneten'), line('123. nicht nummeriert'), line('1 . Ruhen lassen'), line('1.x weiter'), line('3) Backen')] },
  { text: '', lines: [line('200 g Mehl'), line('Man braucht'), line('100 ml Milch'), line('Arbeitsschritte'), line('Alles verrühren und backen')] },
  { text: '', lines: [line('Anleitung'), line('Erst das. Dann jenes.')] },
  { text: '', lines: [line('Salat'), line('ca.3 Tomaten', 50), line('ca. 2 Gurken'), line('Ca. 1 Zwiebel')] },
  { text: '', lines: [line('Tee'), line('Zutaten'), line('Wasser'), line('Ein langer Satz der hier steht und endet.'), line('Kurz.')] },
  { text: '', lines: [line('Zubereitung'), line('Ä. Ö! Über alles.  Ende')] },
  { text: '', lines: [{ text: 'Kuchen', confidence: 90, words: [] }, { text: '2 Eier', confidence: 90, words: [{ text: '2' }] }, { text: '3 g Salz', confidence: 9, words: [{ text: '3', confidence: '60' }, { text: 'g', confidence: null }] }, { text: '4 l Wasser', words: [] }, { text: '- Prise', words: 'abc' }] },
  { text: '', lines: [{ text: 'Kuchen' }, { text: '2 Eier', words: [null] }] },
  { text: '', lines: [{ text: 'Kuchen' }, { text: '2 Eier', words: 'abc' }] },
  { text: '', lines: [{ text: 'Kuchen' }, { text: '2 Eier' }] },
  { text: '', lines: [{ text: 5 }] },
  { text: '', lines: [null] },
  { text: '', lines: 'abc' },
  { text: '' },
  null,
];

const steps = (op: string, list: unknown[], key: string): Step[] => list.map((v) => ({ op, [key]: j(v) }));
export const SCENARIOS = [
  { name: 'the allergens of an ingredient', steps: [...steps('allergens', NAMES, 'name'), { op: 'allergens' }] },
  { name: 'the allergens of a recipe', steps: [...steps('allergensAll', NAME_LISTS, 'names'), { op: 'allergensAll' }] },
  { name: 'an ingredient line into amount and name', steps: steps('split', LINES, 'line') },
  { name: 'a recipe from the text of a photo', steps: [...steps('photo', RESULTS, 'result'), { op: 'photo' }] },
];

const val = (t: unknown) => (t === undefined ? undefined : JSON.parse(t as string));

export async function build() {
  await (await import('../../../src/app/lib/core/app-core')).whenCards();
  const A = await import('../../../src/app/lib/allergens');
  const I = await import('../../../src/app/lib/recipe-import');
  const T = await import('../../../src/app/lib/recipe-from-text');
  let n = 0;
  const realUuid = crypto.randomUUID.bind(crypto);
  (crypto as { randomUUID: () => string }).randomUUID = () => `id-${++n}` as ReturnType<typeof crypto.randomUUID>;
  const run = (st: Step): unknown => {
    switch (st.op) {
      case 'allergens': return A.allergensOfIngredient(val(st.name) as string);
      case 'allergensAll': return A.allergensOfIngredients(val(st.names) as string[]);
      case 'split': return I.splitIngredientLine(val(st.line) as string);
      case 'photo': return T.recipeFromPhotoText(val(st.result) as Parameters<typeof T.recipeFromPhotoText>[0]);
      default: throw new Error(`cooking-text vectors: no op ${st.op}`);
    }
  };
  try {
    const scenarios = SCENARIOS.map((sc) => ({
      name: sc.name,
      steps: sc.steps.map((st) => {
        n = 0;
        let ret: unknown;
        try {
          ret = JSON.stringify(run(st));
        } catch (e) {
          ret = { throws: (e as Error).name };
        }
        return { ...st, ret };
      }),
    }));
    return {
      note: 'Card 14 text rules (4460g): every step is one web function (allergens.ts, recipe-import.ts splitIngredientLine, recipe-from-text.ts) with its argument as JSON text (absent = undefined) and its answer ret as JSON text, or the error it threw; a new ingredient id is id-<n>, counted per step. letters: the code points /^\\p{L}$/u takes in the JavaScript that wrote the file, as inclusive ranges.',
      sources: ['src/app/lib/allergens.ts', 'src/app/lib/recipe-import.ts', 'src/app/lib/recipe-from-text.ts'],
      letters: letterRanges(),
      scenarios,
    };
  } finally {
    (crypto as { randomUUID: () => string }).randomUUID = realUuid;
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const all = doc.scenarios.flatMap((s) => s.steps as { op: string; ret: unknown }[]);
  const out: string[] = [];
  const need = (what: string, f: (s: { op: string; ret: unknown }) => boolean) => { if (!all.some(f)) out.push(`cooking-text: ${what}`); };
  need('no compound was spared', (s) => s.op === 'allergens' && s.ret === '["nuts"]');
  need('no ingredient was free', (s) => s.op === 'allergens' && s.ret === '[]');
  need('no line had a unit', (s) => s.op === 'split' && typeof s.ret === 'string' && s.ret.includes('"amount":"500 g"'));
  need('no photo gave a recipe', (s) => s.op === 'photo' && typeof s.ret === 'string' && s.ret.includes('"uncertainIds":["id-1"'));
  need('no photo gave nothing', (s) => s.op === 'photo' && s.ret === 'null');
  need('nothing threw', (s) => typeof s.ret === 'object' && s.ret !== null);
  if (doc.letters.length < 500) out.push('cooking-text: the letter ranges are missing');
  return out;
}
