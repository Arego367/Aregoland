/**
 * Money vectors (N2, 3642v; card 9): what the Geld area computes, written by the
 * web app's own functions —
 *
 *   * the donation account (`donation.ts`): IBAN and account holder;
 *   * the transfer code (`epc-code.ts`): the EPC-QR text `buildEpcPayload` writes
 *     — its exact bytes are what a bank app and every platform of ours must agree
 *     on — over JavaScript's coercions (`Array.join` of `null`, numbers, arrays,
 *     the `\s` whitespace set, half a surrogate pair); what `parseEpcPayload`
 *     reads from own, foreign and broken codes (CRLF, `INST`, a twelfth line,
 *     `toUpperCase` of `ß`/`ı`, digits that are not ASCII, too short/long IBANs);
 *     `isOwnDonationIban`;
 *   * the example price view (`money-prices.ts`): the plans, the default and the
 *     best plan, `formatEuro` (de-DE euros of `Intl.NumberFormat`, also for
 *     values JavaScript rounds or cannot write), `centsPerMonth` and
 *     `discountPercent` over plans whose members JavaScript coerces.
 *
 * No store key: the area stores nothing (card 9 „Storage: none").
 *
 * Arguments and answers are recorded as the adapters send and receive them:
 * strings as their JSON TEXT (a JavaScript string may hold half a surrogate
 * pair, which the file could not carry otherwise), numbers as `String(n)` with
 * `-0` kept. `threw`: the function threw (a TypeError in today's code).
 *
 * Since 3642v these functions are adapters over the core, so writing this file
 * runs the core — and the committed file is the web app's behaviour from before
 * the switch, which the core must keep (`core/tests/vectors_money.rs`).
 */
import { installEnv } from './env';

/** A string (or anything) as JSON text; `undefined` and what JSON cannot write is `null`. */
function text(v: unknown): string | null {
  try {
    return JSON.stringify(v) ?? null;
  } catch {
    return null;
  }
}

/** A number as text, `-0` kept (`String(-0)` is "0"). */
function num(n: number): string {
  return Object.is(n, -0) ? '-0' : String(n);
}

function attempt<T>(fn: () => T): { ret: T } | { threw: true } {
  try {
    return { ret: fn() };
  } catch {
    return { threw: true };
  }
}

const OUR_IBAN = 'DE78 2004 1177 0757 9634 00';
const FOREIGN = 'DE02120300000000202051';

/** A code from its eleven-or-so lines. */
const code = (...lines: string[]) => lines.join('\n');
const foreign = (over: Partial<Record<number, string>> = {}) => {
  const lines = ['BCD', '002', '1', 'SCT', 'BYLADEM1001', 'Erika Mustermann', FOREIGN, 'EUR12.34', 'CHAR', 'RF18539007547034', 'Mitgliedsbeitrag'];
  for (const [i, v] of Object.entries(over)) lines[Number(i)] = v as string;
  return code(...lines);
};

const BUILD_ARGS: unknown[][] = [
  ['Aras Wilkat', OUR_IBAN, 'Spende'],
  ['Erika Mustermann', 'DE02 1203 0000 0000 2020 51', 'Miete'],
  ['Jürgen Groß-Öztürk', 'de02\t1203 0000　0000﻿2020  51\n', 'Für den Server 😀'],
  // U+0085 and U+180E are not JavaScript whitespace; U+1680, U+2000–U+200A, U+202F, U+205F are.
  ['A', 'DE02\u0085120᠎3     0000', ''],
  ['', '', ''],
  ['Halb \ud800 Paar', 'DE02 1203', 'Zweck \udc00'],
  ['Zeile\nZwei', 'DE021203', 'Mehr\r\nZeilen'],
  // Array.join: null and undefined are "", the rest is String(x).
  [null, 'DE02', undefined],
  [42, 'DE02', true],
  [[1, null, 'a', [2, 3]], 'DE02', { a: 1 }],
  [1e21, 'DE02', -0],
  [0.1 + 0.2, 'DE02', 1e-7],
  // `iban.replace` on what is not a string: a TypeError.
  ['A', null, 'B'],
  ['A', undefined, 'B'],
  ['A', 12345, 'B'],
  ['A', ['DE02'], 'B'],
];

const PARSE_INPUTS: unknown[] = [
  code('BCD', '002', '1', 'SCT', '', 'Aras Wilkat', 'DE78200411770757963400', '', '', '', 'Spende'),
  foreign(),
  foreign({ 3: 'INST' }),
  foreign({ 3: ' inst ' }),
  foreign({ 0: 'bcd', 3: 'sct' }),
  foreign({ 0: ' BCD ', 4: ' byladem1001 ' }),
  foreign({ 0: 'BCX' }),
  foreign({ 3: 'SCT1' }),
  foreign({ 3: 'SEPA' }),
  foreign().replace(/\n/g, '\r\n'),
  foreign().replace(/\n/g, '\r'),
  foreign().replace(/\n/g, '\n\r'),
  `${foreign()}\nAnmerkung`,
  `${foreign()}\nAnmerkung\nnoch eine`,
  code('BCD', '002', '1', 'SCT', '', 'Erika', FOREIGN, '', '', ''),
  `${code('BCD', '002', '1', 'SCT', '', 'Erika', FOREIGN, '', '', '')}\n`,
  foreign({ 6: 'de02 1203 0000 0000 2020 51' }),
  foreign({ 6: '　DE02 1203﻿0000 0000 2020 51\t' }),
  foreign({ 6: 'DE02\u00851203' }),
  foreign({ 6: 'DE12' }),
  foreign({ 6: 'DE12A' }),
  foreign({ 6: `DE12${'A'.repeat(30)}` }),
  foreign({ 6: `DE12${'A'.repeat(31)}` }),
  foreign({ 6: 'D312ABC' }),
  foreign({ 6: 'DE1ZABC' }),
  foreign({ 6: 'DE12AB-C' }),
  foreign({ 6: 'DE12ABCß' }),
  foreign({ 6: 'ıE12ABC' }),
  foreign({ 6: 'DE１２ABC' }),
  foreign({ 6: 'DE٠٢ABC' }),
  foreign({ 6: 'DE12ﬀ' }),
  foreign({ 6: '' }),
  foreign({ 5: '  Ëríka 😀 ', 7: ' EUR0.01 ', 10: '﻿Zweck mit ' }),
  foreign({ 5: 'Halb \ud800', 10: '\udfff' }),
  foreign({ 5: '', 4: '', 7: '', 10: '' }),
  'BCD',
  '',
  'https://aregoland.eu',
  // Not strings: the reader answers null.
  null,
  undefined,
  42,
  { a: 1 },
  ['BCD'],
];

const OWN_ARGS: unknown[][] = [
  ['DE78200411770757963400', OUR_IBAN],
  ['de78 2004 1177 0757 9634 00', OUR_IBAN],
  ['DE78 2004　1177\t0757963400', OUR_IBAN],
  [FOREIGN, OUR_IBAN],
  ['', ''],
  ['', ' '],
  ['STRASSE', 'straße'],
  ['A\ud800', 'a\ud800'],
  [null, OUR_IBAN],
  [OUR_IBAN, undefined],
  [12, '12'],
];

const CENTS: unknown[] = [
  100, 450, 800, 75, 67, 0, -0, -100, 1, 5, 99, 99.5, 0.5, 0.4999, 100.5, 1.005 * 100, 0.125, 12345.675, 123456789, 100000,
  99999999, 1e21, 1e-7, 2 ** 60, -0.1, -0.5, -0.4, -12345678, 0.1 + 0.2, 1 / 3, 2 / 3 * 100,
  NaN, Infinity, -Infinity,
  // JavaScript's `cents / 100` coerces.
  '100', '', ' 7 ', 'x', null, undefined, true, [450], [1, 2], {},
];

const PLANS: unknown[] = [
  { id: '1', months: 1, cents: 100 },
  { id: '6', months: 6, cents: 450 },
  { id: '12', months: 12, cents: 800 },
  { months: 3, cents: 250 },
  { months: 2, cents: 1 },
  { months: -2, cents: 1 },
  { months: 2, cents: -1 },
  { months: 2, cents: -3 },
  { months: -2, cents: -3 },
  { months: 3, cents: 1 },
  { months: 1, cents: 0.49999999999999994 },
  { months: 1, cents: -0.49999999999999994 },
  { months: 12, cents: 1200 },
  { months: 12, cents: 1500 },
  { months: 7, cents: 1 },
  { months: 2.5, cents: 250 },
  { months: 0, cents: 100 },
  { months: 0, cents: 0 },
  { months: 0, cents: -5 },
  { months: -1, cents: 100 },
  { months: 1e308, cents: 1e308 },
  { months: 3, cents: 299.99999999999994 },
  { months: '6', cents: '450' },
  { months: null, cents: null },
  { months: true, cents: [800] },
  {},
  { months: Infinity, cents: 5 },
  { months: 5, cents: Infinity },
];

export async function build() {
  const env = installEnv('money-vectors-3642v');
  // Card 9 lives in the core's cards module (card 0.134.5).
  await (await import('../../../src/app/lib/core/app-core')).whenCards();
  try {
    const donation = await import('../../../src/app/lib/donation');
    const epc = await import('../../../src/app/lib/epc-code');
    const prices = await import('../../../src/app/lib/money-prices');

    const built = BUILD_ARGS.map((args) => {
      const r = attempt(() => epc.buildEpcPayload(...(args as [string, string, string])));
      return { args: args.map(text), ...('threw' in r ? r : { ret: text(r.ret) }) };
    });
    const parsed = PARSE_INPUTS.map((raw) => ({
      raw: typeof raw === 'string' ? text(raw) : null,
      // What was handed in when it is no string (the file names it).
      kind: typeof raw === 'string' ? 'string' : raw === null ? 'null' : Array.isArray(raw) ? 'array' : typeof raw,
      ret: text(epc.parseEpcPayload(raw as string)),
    }));
    const own = OWN_ARGS.map((args) => {
      const r = attempt(() => epc.isOwnDonationIban(...(args as [string, string])));
      return { args: args.map(text), ...r };
    });
    const euro = CENTS.map((cents) => {
      const r = attempt(() => prices.formatEuro(cents as number));
      return { cents: text(cents), number: num(Number(cents)), ...r };
    });
    const plans = PLANS.map((plan) => {
      const p = plan as { months?: unknown; cents?: unknown };
      return {
        plan: text(plan),
        months: num(Number(p.months)),
        cents: num(Number(p.cents)),
        perMonth: num(prices.centsPerMonth(plan as never)),
        discount: num(prices.discountPercent(plan as never)),
      };
    });

    return {
      about: 'Money (card 9): the donation account, the EPC-QR transfer code both ways, the example prices and their derivations (3642v)',
      donation: { iban: donation.DONATION_IBAN, recipient: donation.DONATION_RECIPIENT },
      prices: {
        plans: prices.PRICE_PLANS.map((p) => ({ id: p.id, months: p.months, cents: p.cents })),
        default: prices.DEFAULT_PRICE_PLAN,
        best: prices.BEST_PRICE_PLAN,
      },
      built,
      parsed,
      own,
      euro,
      plans,
    };
  } finally {
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  if (doc.built.length !== BUILD_ARGS.length || doc.parsed.length !== PARSE_INPUTS.length) problems.push('money: a case is missing');
  const ours = doc.built[0];
  if (!('ret' in ours) || JSON.parse(ours.ret as string) !== 'BCD\n002\n1\nSCT\n\nAras Wilkat\nDE78200411770757963400\n\n\n\nSpende') {
    problems.push('money: the donation code is not the EPC text the banks read');
  }
  if (doc.parsed[0].ret === 'null') problems.push('money: our own donation code is not read');
  return problems;
}
