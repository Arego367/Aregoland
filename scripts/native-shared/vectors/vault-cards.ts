/**
 * Vault cards, tickets and filters vectors (N2, 3828b; card 13 13.10 and the
 * vault's filters, card 0.134): the customer cards and tickets and the own
 * filters with the built-in filters' menu, as the web app keeps them, written
 * by the web app's own functions —
 *
 *   * the stored lists `aregoland_vault_cards`, `aregoland_vault_filters` and
 *     the menu `aregoland_vault_filter_menu` after every writer of
 *     `src/app/lib/passwords/cards.ts` and `vault-filters.ts` (create, edit,
 *     delete, show/hide in the menu), step by step, with each writer's answer
 *     as TEXT, the change events it fired and what is read back (again text);
 *   * what is read from any stored text: broken JSON, rows of the wrong
 *     shape, foreign members, lone surrogates;
 *   * the shape checks and the code rules over values a screen or another
 *     device hands in (`isVaultCardItem`, `isShowableCode`, `normalizeCode`,
 *     `isIsoDate`, `isClockTime`, `isVaultFilter`, `isBuiltinFilter`,
 *     `liveEntryCount`);
 *   * the list: coming and past tickets and the cards (`vaultCardSections`,
 *     `countVaultCards`) on a fixed day;
 *   * a store that refuses the write (P16: the refused list stays on the
 *     door's shelf, the answer says nothing landed).
 *
 * The clock is set per step (`now`); the ids `crypto.randomUUID()` draws are
 * recorded per step (`uuids`), the core takes them as inputs. Since 3828b the
 * functions are adapters over the core, so writing this file runs the core —
 * and the committed file is the web app's behaviour from before the switch,
 * which the core must keep (`core/tests/vectors_vault_cards.rs`).
 */
import { FIXED_NOW, installEnv } from './env';

const MIN = 60_000;
const T0 = FIXED_NOW;

const CARDS = 'aregoland_vault_cards';
const FILTERS = 'aregoland_vault_filters';
const MENU = 'aregoland_vault_filter_menu';
const KEYS = [CARDS, FILTERS, MENU];
const EVENTS = ['aregoland-vault-cards-changed', 'aregoland-vault-filters-changed', 'aregoland-vault-filter-menu-changed'];

type Op = Record<string, unknown> & { op: string; now: number };
interface Scenario { name: string; steps: Op[] }

let clock = T0;
function installClock(): () => void {
  const RealDate = Date;
  class ClockDate extends RealDate {
    constructor(...args: unknown[]) {
      if (args.length === 0) super(clock);
      else super(...(args as [number]));
    }
    static now(): number { return clock; }
  }
  (globalThis as { Date: DateConstructor }).Date = ClockDate as unknown as DateConstructor;
  return () => { (globalThis as { Date: DateConstructor }).Date = RealDate; };
}

const iso = (ms: number) => new Date(ms).toISOString();
const text = (v: unknown) => JSON.stringify(v);
const qr = (value: string) => ({ value, format: 'qr' });
const code = (value: string, format: string) => ({ value, format });

/** A stored row as another device or an older app may have written it. */
const card = (id: string, name: string, extra: Record<string, unknown> = {}) =>
  ({ id, kind: 'card', name, code: code('4006381333931', 'ean13'), tone: 'teal', createdAt: iso(T0), updatedAt: iso(T0), ...extra });
const ticket = (id: string, name: string, date: string, extra: Record<string, unknown> = {}) =>
  ({ id, kind: 'ticket', name, date, seats: [{ code: qr(`T-${id}`) }], tone: 'blue', createdAt: iso(T0), updatedAt: iso(T0), ...extra });
const filter = (id: string, name: string, entryIds: unknown, extra: Record<string, unknown> = {}) =>
  ({ id, name, entryIds, createdAt: iso(T0), updatedAt: iso(T0), ...extra });

const LONG_QR = 'Q'.repeat(2000);
const WIDE_QR = 'ü'.repeat(1166); // 2332 UTF-8 bytes: one past what level M holds
const FULL_QR = 'ü'.repeat(1165) + 'a'; // 2331 bytes: exactly what it holds

// Ids in `update*`/`remove*`/`get*` steps: `@<n>` = the id of the n-th row
// read back right before the step (resolved and recorded as `id`).
const SCENARIOS: Scenario[] = [
  {
    name: 'cards-create-edit-delete',
    steps: [
      { op: 'addCard', now: T0, input: text({ name: '  ', code: qr('x') }) },
      { op: 'addCard', now: T0 + MIN, input: text({ name: ' Payback ', code: code('4006381333931', 'ean13') }) },
      // The code is kept as it came: its member order and a foreign member.
      { op: 'addCard', now: T0 + 2 * MIN, input: text({ code: { format: 'code128', value: 'BIB-0042', x: 1 }, name: 'Bibliothek', extra: true }) },
      { op: 'addCard', now: T0 + 3 * MIN, input: text({ name: 'Falsch', code: code('4006381333932', 'ean13') }) },
      { op: 'addCard', now: T0 + 4 * MIN, input: text({ name: 'Leer', code: code('', 'qr') }) },
      { op: 'addCard', now: T0 + 5 * MIN, input: text({ name: 'Format', code: code('123', 'pdf417') }) },
      { op: 'updateCard', now: T0 + 10 * MIN, id: '@0', input: text({ name: 'Payback neu', code: code('96385074', 'ean8') }) },
      { op: 'updateCard', now: T0 + 11 * MIN, id: '@0', input: text({ name: '', code: code('96385074', 'ean8') }) },
      { op: 'updateCard', now: T0 + 12 * MIN, id: 'nope', input: text({ name: 'N', code: qr('n') }) },
      { op: 'getCard', now: T0 + 12 * MIN, id: '@1' },
      { op: 'getCard', now: T0 + 12 * MIN, id: 'nope' },
      { op: 'removeCard', now: T0 + 13 * MIN, id: 'nope' },
      { op: 'removeCard', now: T0 + 14 * MIN, id: '@1' },
      { op: 'count', now: T0 + 14 * MIN, today: '2026-10-21' },
      // A field that is not text: JavaScript throws before anything is written.
      { op: 'addCard', now: T0 + 15 * MIN, input: text({ name: 5, code: qr('x') }) },
      { op: 'addCard', now: T0 + 16 * MIN, input: text({ code: qr('x') }) },
      { op: 'addCard', now: T0 + 17 * MIN, input: text({ name: 'Ohne Code' }) },
    ],
  },
  {
    name: 'tickets-create-edit-delete',
    steps: [
      {
        op: 'addTicket', now: T0,
        input: text({ name: ' Coldplay ', date: '2026-11-14', time: '20:00', doors: '18:30', place: ' Olympiastadion ', seats: [{ code: qr('A1'), seat: ' Block C · Reihe 12 · Platz 7 ' }, { code: qr('A2'), seat: '  ' }] }),
      },
      { op: 'addTicket', now: T0 + MIN, input: text({ name: 'Kino', date: '2026-02-30', seats: [{ code: qr('K') }] }) },
      { op: 'addTicket', now: T0 + 2 * MIN, input: text({ name: 'Kino', date: '2026-10-20', time: '24:00', seats: [{ code: qr('K') }] }) },
      { op: 'addTicket', now: T0 + 3 * MIN, input: text({ name: 'Kino', date: '2026-10-20', doors: '9:00', seats: [{ code: qr('K') }] }) },
      { op: 'addTicket', now: T0 + 4 * MIN, input: text({ name: 'Leer', date: '2026-10-20', seats: [] }) },
      { op: 'addTicket', now: T0 + 5 * MIN, input: text({ name: 'Viele', date: '2026-10-22', seats: Array.from({ length: 21 }, (_, i) => ({ code: qr(`S${i}`) })) }) },
      { op: 'addTicket', now: T0 + 6 * MIN, input: text({ name: 'Zwanzig', date: '2024-02-29', place: '', time: '', seats: Array.from({ length: 20 }, (_, i) => ({ code: code(`${1000 + i}`, 'code128'), x: i })) }) },
      { op: 'addTicket', now: T0 + 7 * MIN, input: text({ name: 'Code falsch', date: '2026-10-22', seats: [{ code: code('12345', 'itf') }] }) },
      { op: 'addTicket', now: T0 + 8 * MIN, input: text({ name: 'Code 39', date: '2026-10-21', seats: [{ code: code('ABC-12.$/', 'code39'), seat: 7 }] }) },
      { op: 'addTicket', now: T0 + 9 * MIN, input: text({ name: 'Ohne Sitze', date: '2026-10-21' }) },
      { op: 'addTicket', now: T0 + 10 * MIN, input: text({ name: 'Sitz null', date: '2026-10-21', seats: [null] }) },
      { op: 'addTicket', now: T0 + 11 * MIN, input: text({ name: 'Ort Zahl', date: '2026-10-21', place: 3, seats: [{ code: qr('o') }] }) },
      { op: 'updateTicket', now: T0 + 12 * MIN, id: '@0', input: text({ name: 'Coldplay', date: '2026-11-15', seats: [{ code: qr('A1') }] }) },
      // A card cannot be edited as a ticket, nor a ticket as a card.
      { op: 'addCard', now: T0 + 13 * MIN, input: text({ name: 'Karte', code: code('036000291452', 'upca') }) },
      { op: 'updateTicket', now: T0 + 14 * MIN, id: '@2', input: text({ name: 'T', date: '2026-11-15', seats: [{ code: qr('A1') }] }) },
      { op: 'updateCard', now: T0 + 15 * MIN, id: '@0', input: text({ name: 'K', code: qr('k') }) },
      { op: 'updateTicket', now: T0 + 16 * MIN, id: '@0', input: text({ name: 'Coldplay', date: 'morgen', seats: [{ code: qr('A1') }] }) },
      { op: 'count', now: T0 + 16 * MIN, today: '2026-10-21' },
      { op: 'count', now: T0 + 16 * MIN, today: '2026-11-16' },
      { op: 'removeCard', now: T0 + 17 * MIN, id: '@0' },
    ],
  },
  {
    name: 'read-from-any-stored-text',
    steps: [
      { op: 'raw', key: CARDS, now: T0, value: 'kaputt' },
      { op: 'raw', key: CARDS, now: T0, value: '' },
      { op: 'raw', key: CARDS, now: T0, value: '{"id":"a"}' },
      { op: 'raw', key: CARDS, now: T0, value: '[1,null,"x",[],{}]' },
      {
        op: 'raw', key: CARDS, now: T0,
        value: text([
          card('ok-card', 'Gut', { foreign: { b: 1, a: 2 } }),
          card('no-name', ''),
          card('bad-tone', 'Rot', { tone: 'red' }),
          card('bad-kind', 'Art', { kind: 'pass' }),
          card('bad-code', 'Code', { code: { value: 'x', format: 'aztec' } }),
          card('empty-code', 'Code', { code: { value: '', format: 'qr' } }),
          // The shape check reads the code's length and format only: a stored
          // EAN with a wrong check digit is kept (only a writer draws it).
          card('ean-unchecked', 'EAN', { code: code('4006381333932', 'ean13') }),
          ticket('ok-ticket', 'Konzert', '2026-11-14', { time: '20:00', doors: '19:00', place: 'Halle', z: 1 }),
          ticket('bad-date', 'Datum', '2026-13-01'),
          ticket('leap', 'Schalttag', '2028-02-29'),
          ticket('no-leap', 'Kein', '2027-02-29'),
          ticket('bad-time', 'Zeit', '2026-11-14', { time: '7:00' }),
          ticket('null-place', 'Ort', '2026-11-14', { place: null }),
          ticket('no-seats', 'Leer', '2026-11-14', { seats: [] }),
          ticket('bad-seat', 'Sitz', '2026-11-14', { seats: [{ code: qr('a'), seat: 4 }] }),
          ticket('null-seat', 'Sitz', '2026-11-14', { seats: [null] }),
          ticket('many-seats', 'Viele', '2026-11-14', { seats: Array.from({ length: 21 }, () => ({ code: qr('a') })) }),
          { id: 'no-stamp', kind: 'card', name: 'Ohne', code: qr('a'), tone: 'blue', createdAt: iso(T0) },
          card('num-id', 'Zahl', { id: 5 }),
          ['arr'],
        ]),
      },
      { op: 'raw', key: CARDS, now: T0, value: '[{"id":"s","kind":"card","name":"\\ud83d","code":{"value":"\\udc00x","format":"qr"},"tone":"pink","createdAt":"c","updatedAt":"u","name":"Zweiter","n":6.0,"m":1e21}]' },
      // An edit writes the list as it reads it: broken rows are gone after it.
      { op: 'raw', key: CARDS, now: T0, value: text([card('keep', 'Bleibt', { b: 2, a: 1 }), card('drop', 'Fällt', { tone: 7 }), card('edit', 'Edit')]) },
      { op: 'updateCard', now: T0 + MIN, id: 'edit', input: text({ name: 'Edited', code: qr('neu') }) },
      { op: 'getCard', now: T0 + MIN, id: 'keep' },
      { op: 'raw', key: CARDS, now: T0 + 2 * MIN, value: null },
      { op: 'raw', key: FILTERS, now: T0 + 2 * MIN, value: 'kaputt' },
      {
        op: 'raw', key: FILTERS, now: T0 + 2 * MIN,
        value: text([
          filter('f-ok', 'Arbeit', ['a', 'b', 'a'], { foreign: 1 }),
          filter('f-blank', '   ', []),
          filter('f-num', 'Zahl', ['a', 3]),
          filter('f-obj', 'Obj', { 0: 'a' }),
          { id: 'f-stamp', name: 'Ohne', entryIds: [], createdAt: iso(T0) },
          null,
        ]),
      },
      { op: 'raw', key: FILTERS, now: T0 + 2 * MIN, value: null },
      { op: 'raw', key: MENU, now: T0 + 3 * MIN, value: 'kaputt' },
      { op: 'raw', key: MENU, now: T0 + 3 * MIN, value: '{"hidden":["codes","all","codes","nope",3,"tickets"],"x":1}' },
      { op: 'raw', key: MENU, now: T0 + 3 * MIN, value: '{"hidden":"codes"}' },
      { op: 'raw', key: MENU, now: T0 + 3 * MIN, value: '["codes"]' },
      { op: 'raw', key: MENU, now: T0 + 3 * MIN, value: 'null' },
      { op: 'raw', key: MENU, now: T0 + 3 * MIN, value: '0' },
      { op: 'raw', key: MENU, now: T0 + 3 * MIN, value: '' },
      { op: 'raw', key: MENU, now: T0 + 3 * MIN, value: null },
    ],
  },
  {
    name: 'filters-and-menu',
    steps: [
      { op: 'addFilter', now: T0, input: text({ name: '   ', entryIds: [] }) },
      { op: 'addFilter', now: T0 + MIN, input: text({ name: ' Arbeit ', entryIds: ['a', 'b', 'a', 'c'] }) },
      { op: 'addFilter', now: T0 + 2 * MIN, input: text({ entryIds: ['z'], name: 'N'.repeat(70) + '\ud800' }) },
      { op: 'updateFilter', now: T0 + 4 * MIN, id: '@0', input: text({ name: 'Arbeit neu', entryIds: ['c'] }) },
      { op: 'updateFilter', now: T0 + 5 * MIN, id: 'nope', input: text({ name: 'x', entryIds: [] }) },
      { op: 'updateFilter', now: T0 + 6 * MIN, id: '@0', input: text({ name: '', entryIds: [] }) },
      { op: 'removeFilter', now: T0 + 7 * MIN, id: 'nope' },
      { op: 'removeFilter', now: T0 + 8 * MIN, id: '@1' },
      // Not text where the writer reads text: it throws.
      { op: 'addFilter', now: T0 + 9 * MIN, input: text({ name: 3, entryIds: [] }) },
      { op: 'addFilter', now: T0 + 10 * MIN, input: text({ name: 'Ohne' }) },
      { op: 'addFilter', now: T0 + 11 * MIN, input: text({ name: 'Zahlen', entryIds: [1, 'a', 1] }) },
      { op: 'menu', now: T0 + 12 * MIN, filter: 'codes', shown: false },
      { op: 'menu', now: T0 + 13 * MIN, filter: 'tickets', shown: false },
      { op: 'menu', now: T0 + 14 * MIN, filter: 'codes', shown: false },
      { op: 'menu', now: T0 + 15 * MIN, filter: 'all', shown: false },
      { op: 'menu', now: T0 + 16 * MIN, filter: 'codes', shown: true },
      { op: 'menu', now: T0 + 17 * MIN, filter: 'passkeys', shown: true },
      { op: 'raw', key: MENU, now: T0 + 18 * MIN, value: '{"hidden":["all","cards"]}' },
      { op: 'menu', now: T0 + 19 * MIN, filter: 'passwords', shown: false },
    ],
  },
  {
    // Long codes and long lists, each removed again at once (the file stays small).
    name: 'long-codes-and-lists',
    steps: [
      { op: 'addCard', now: T0, input: text({ name: 'X'.repeat(250), code: qr(LONG_QR) }) },
      { op: 'removeCard', now: T0 + MIN, id: '@0' },
      { op: 'addCard', now: T0 + 2 * MIN, input: text({ name: 'Zu lang', code: qr(LONG_QR + 'Q') }) },
      { op: 'addCard', now: T0 + 3 * MIN, input: text({ name: 'Breit', code: qr(WIDE_QR) }) },
      { op: 'addCard', now: T0 + 4 * MIN, input: text({ name: 'Voll', code: qr(FULL_QR) }) },
      { op: 'removeCard', now: T0 + 5 * MIN, id: '@0' },
      // 5000 kept, the rest cut; duplicates first folded.
      { op: 'addFilter', now: T0 + 6 * MIN, input: text({ name: 'Viele', entryIds: [...Array.from({ length: 5001 }, (_, i) => `e${i}`), 'e0'] }) },
      { op: 'removeFilter', now: T0 + 7 * MIN, id: '@0' },
      { op: 'raw', key: FILTERS, now: T0 + 8 * MIN, value: text([filter('f-many', 'Viele', Array.from({ length: 5001 }, (_, i) => `e${i}`)), filter('f-ok', 'Gut', [])]) },
      { op: 'raw', key: FILTERS, now: T0 + 9 * MIN, value: null },
    ],
  },
  {
    name: 'refused-writes',
    steps: [
      { op: 'addCard', now: T0, input: text({ name: 'Vorher', code: qr('v') }) },
      { op: 'addFilter', now: T0, input: text({ name: 'Vorher', entryIds: ['v'] }) },
      { op: 'refuse', now: T0, on: true },
      { op: 'addCard', now: T0 + MIN, input: text({ name: 'Bank', code: qr('b') }) },
      { op: 'addTicket', now: T0 + MIN, input: text({ name: 'Kino', date: '2026-10-22', seats: [{ code: qr('k') }] }) },
      { op: 'updateCard', now: T0 + 2 * MIN, id: '@0', input: text({ name: 'Umbenannt', code: qr('u') }) },
      { op: 'removeCard', now: T0 + 3 * MIN, id: '@0' },
      { op: 'addFilter', now: T0 + 4 * MIN, input: text({ name: 'Neu', entryIds: [] }) },
      { op: 'updateFilter', now: T0 + 4 * MIN, id: '@0', input: text({ name: 'Anders', entryIds: [] }) },
      { op: 'removeFilter', now: T0 + 4 * MIN, id: '@0' },
      { op: 'menu', now: T0 + 5 * MIN, filter: 'cards', shown: false },
      { op: 'menu', now: T0 + 5 * MIN, filter: 'all', shown: true },
      { op: 'refuse', now: T0 + 6 * MIN, on: false },
      // The shelf's list is what the next write starts from.
      { op: 'addCard', now: T0 + 7 * MIN, input: text({ name: 'Danach', code: qr('d') }) },
      { op: 'addFilter', now: T0 + 7 * MIN, input: text({ name: 'Danach', entryIds: [] }) },
      { op: 'count', now: T0 + 8 * MIN, today: '2026-10-21' },
    ],
  },
];

/** Values a screen or the sync engine hands in (`isVaultCardItem`). */
const ITEM_SHAPES: unknown[] = [
  null, 0, 'x', [], {},
  card('a', 'A'),
  card('a', 'A', { code: qr('a'.repeat(2000)) }),
  card('a', 'A', { code: qr('a'.repeat(2001)) }),
  card('a', 'A', { code: { value: 5, format: 'qr' } }),
  card('a', 'A', { code: null }),
  card('a', 'A', { tone: 'Amber' }),
  card('a', 'A', { updatedAt: undefined }),
  ticket('t', 'T', '2026-01-31'),
  ticket('t', 'T', '2026-04-31'),
  ticket('t', 'T', '0000-01-01'),
  ticket('t', 'T', '20261-01-01'),
  ticket('t', 'T', '2026-1-01'),
  ticket('t', 'T', '2026-01-01', { time: '23:59', doors: '00:00' }),
  ticket('t', 'T', '2026-01-01', { time: '23:60' }),
  ticket('t', 'T', '2026-01-01', { time: null }),
  ticket('t', 'T', '2026-01-01', { place: undefined }),
  ticket('t', 'T', '2026-01-01', { seats: [{ code: qr('a'), seat: 'Platz 1' }] }),
  ticket('t', 'T', '2026-01-01', { seats: [{ code: qr('a'), seat: null }] }),
  ticket('t', 'T', '2026-01-01', { seats: [{}] }),
  ticket('t', 'T', '2026-01-01', { seats: 'a' }),
  ticket('t', 'T', '2026-01-01', { date: undefined }),
];

/** `isShowableCode` / `normalizeCode` over what a form or a scanner hands in. */
const CODE_VALUES = [
  '4006381333931', '4006 3813 3393 1', '4006381333932', '036000291452', '96385074', '9638507', '12345670',
  '0', '00', '1234', '12345', 'BIB-0042', 'abc def', 'Grüße', 'ABC-12.$/', 'AB*C', 'ab', ' 12 34 ',
  '', '   ', '\t', '1'.repeat(2000), '1'.repeat(2001), LONG_QR, WIDE_QR, FULL_QR, 'x\ud800', '\u007f', '~ !',
];
const CODE_FORMATS = ['qr', 'ean13', 'ean8', 'upca', 'code128', 'code39', 'itf', 'barcode', 'aztec'];

const DATES: unknown[] = ['2026-10-21', '2024-02-29', '2023-02-29', '1900-02-29', '2000-02-29', '9999-12-31', '0000-02-29', '2026-00-10', '2026-10-00', '2026-10-32', ' 2026-10-21', '2026-10-21\n', '２026-10-21', 20261021, null];
const TIMES: unknown[] = ['00:00', '09:05', '19:59', '20:00', '23:59', '24:00', '9:00', '09:5', '09:60', '0900', '09:00\n', 900, null];

const FILTER_SHAPES: unknown[] = [
  null, 0, [], {},
  filter('f', 'F', []),
  filter('f', ' ', []),
  filter('f', '', []),
  filter('f', 'F', ['a', 'a']),
  filter('f', 'F', [null]),
  filter('f', 'F', Array.from({ length: 5000 }, () => 'a')),
  filter('f', 'F', Array.from({ length: 5001 }, () => 'a')),
  filter('f', 'F', 'a'),
  filter('f', 3, []),
  filter(3, 'F', []),
  filter('f', 'F', [], { createdAt: 1 }),
];
const BUILTIN: unknown[] = ['all', 'passwords', 'codes', 'passkeys', 'cards', 'tickets', 'Cards', 'nope', '', null, 0];

/** `liveEntryCount(filter, existingIds)`. */
const LIVE: Array<[string[], string[]]> = [
  [[], []],
  [['a', 'b', 'c'], ['a', 'c', 'x']],
  [['a', 'a'], ['a']],
  [['a'], []],
];

/** The list on a fixed day (`vaultCardSections`, `countVaultCards`). */
const LIST: unknown[] = [
  ticket('t-past-late', 'Gestern spät', '2026-10-20', { time: '23:00', place: 'Arena Süd' }),
  ticket('t-today', 'Heute', '2026-10-21', { time: '09:00' }),
  ticket('t-today-notime', 'Heute ohne', '2026-10-21'),
  ticket('t-today-early', 'Heute früh', '2026-10-21', { time: '08:00', place: 'Kino' }),
  card('c-zebra', 'Zebra'),
  card('c-apfel', 'apfel'),
  card('c-Apfel', 'Apfel'),
  card('c-ae', 'Ärzte'),
  ticket('t-next', 'Morgen', '2026-10-22', { time: '20:00', place: 'Halle' }),
  ticket('t-past', 'Gestern', '2026-10-20', { time: '10:00' }),
  ticket('t-old', 'Alt', '2025-01-01'),
  ticket('t-same', 'Gleich', '2026-10-22', { time: '20:00' }),
  card('c-kino', 'Kinokarte'),
];
const SECTIONS: Array<{ query: string; today: string }> = [
  { query: '', today: '2026-10-21' },
  { query: '   ', today: '2026-10-21' },
  { query: '', today: '2026-10-22' },
  { query: '', today: '2000-01-01' },
  { query: '', today: '2099-01-01' },
  { query: 'kino', today: '2026-10-21' },
  { query: ' ARENA ', today: '2026-10-21' },
  { query: 'äRZ', today: '2026-10-21' },
  { query: 'heute', today: '2026-10-21' },
  { query: 'nichts', today: '2026-10-21' },
];

export async function build() {
  const env = installEnv('vault-cards-vectors-3828b');
  const restoreClock = installClock();
  const g = globalThis as Record<string, unknown>;
  const saved: Array<() => void> = [];
  const setGlobal = (name: string, value: unknown) => {
    const had = Object.getOwnPropertyDescriptor(g, name);
    Object.defineProperty(g, name, { value, configurable: true, writable: true });
    saved.push(() => { if (had) Object.defineProperty(g, name, had); else delete g[name]; });
  };
  let events: string[] = [];
  setGlobal('dispatchEvent', (e: Event) => { if (EVENTS.includes(e.type)) events.push(e.type); return true; });
  // The pots are not registered here: the mirror is what the writer answers.
  const realError = console.error;
  console.error = () => undefined;
  saved.push(() => { console.error = realError; });
  // The ids the writers draw, step by step.
  const c = globalThis.crypto;
  const drawUuid = c.randomUUID.bind(c);
  let uuids: string[] = [];
  const hadUuid = Object.getOwnPropertyDescriptor(c, 'randomUUID');
  Object.defineProperty(c, 'randomUUID', { configurable: true, writable: true, value: () => { const u = drawUuid(); uuids.push(u); return u; } });
  saved.push(() => { if (hadUuid) Object.defineProperty(c, 'randomUUID', hadUuid); });
  // A store that refuses the keys, as a full browser store does.
  let refusing = false;
  const storage = env.storage;
  const realSet = storage.setItem.bind(storage);
  Object.defineProperty(storage, 'setItem', {
    configurable: true,
    value: (k: string, v: string) => {
      if (refusing && KEYS.includes(k)) throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
      realSet(k, v);
    },
  });
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards().catch(() => undefined);
    const C = await import('../../../src/app/lib/passwords/cards');
    const F = await import('../../../src/app/lib/passwords/vault-filters');
    const { resetLocalWriteState } = await import('../../../src/app/lib/local-store');

    const rowsOf = (key: string): Array<{ id: string }> =>
      key === FILTERS ? F.loadVaultFilters() : C.loadVaultCards();
    const scenarios = [];
    for (const sc of SCENARIOS) {
      storage.clear();
      resetLocalWriteState();
      refusing = false;
      const out = [];
      for (const step of sc.steps) {
        clock = step.now;
        events = [];
        uuids = [];
        const resolved: Op = { ...step };
        if (typeof step.id === 'string' && step.id.startsWith('@')) {
          const key = /Filter$/.test(step.op) ? FILTERS : CARDS;
          resolved.id = rowsOf(key)[Number(step.id.slice(1))]?.id ?? 'missing';
        }
        const input = () => JSON.parse(step.input as string);
        let ret: unknown;
        try {
          switch (step.op) {
            case 'raw':
              if (step.value === null) storage.removeItem(step.key as string);
              else realSet(step.key as string, step.value as string);
              ret = null;
              break;
            case 'refuse': refusing = step.on as boolean; ret = null; break;
            case 'addCard': ret = text(C.addVaultCard(input()) ?? null); break;
            case 'updateCard': ret = text(C.updateVaultCard(resolved.id as string, input()) ?? null); break;
            case 'addTicket': ret = text(C.addVaultTicket(input()) ?? null); break;
            case 'updateTicket': ret = text(C.updateVaultTicket(resolved.id as string, input()) ?? null); break;
            case 'removeCard': ret = C.removeVaultCard(resolved.id as string); break;
            case 'getCard': ret = text(C.getVaultCard(resolved.id as string) ?? null); break;
            case 'count': ret = C.countVaultCards(C.loadVaultCards(), step.today as string); break;
            case 'addFilter': ret = text(F.addVaultFilter(input()) ?? null); break;
            case 'updateFilter': ret = text(F.updateVaultFilter(resolved.id as string, input()) ?? null); break;
            case 'removeFilter': ret = F.removeVaultFilter(resolved.id as string); break;
            case 'menu': ret = F.setBuiltinInMenu(step.filter as never, step.shown as boolean); break;
            default: throw new Error(`vault-cards vectors: no op ${step.op}`);
          }
        } catch (err) {
          ret = { threw: (err as Error)?.name ?? 'error' };
        }
        out.push({
          ...resolved,
          ret,
          uuids,
          events,
          after: {
            cards: storage.getItem(CARDS),
            filters: storage.getItem(FILTERS),
            menu: storage.getItem(MENU),
            loaded: { cards: text(C.loadVaultCards()), filters: text(F.loadVaultFilters()), menu: text(F.loadFilterMenu()) },
          },
        });
      }
      scenarios.push({ name: sc.name, steps: out });
    }
    storage.clear();
    resetLocalWriteState();

    const items = ITEM_SHAPES.map((v) => ({ value: text(v) ?? null, ok: C.isVaultCardItem(v) }));
    const codes = [];
    for (const value of CODE_VALUES) {
      for (const format of CODE_FORMATS) {
        const showable = format === 'barcode' ? null : C.isShowableCode({ value, format: format as never });
        const normal = format === 'aztec' ? null : text(C.normalizeCode(value, format as never) ?? null);
        codes.push({ value: text(value), format, showable, normal });
      }
    }
    const formats = [...CODE_FORMATS, 'QR', '', null].map((f) => ({ format: f, ok: C.isVaultCodeFormat(f) }));
    const dates = DATES.map((d) => ({ value: text(d), ok: C.isIsoDate(d) }));
    const times = TIMES.map((t) => ({ value: text(t), ok: C.isClockTime(t) }));
    const filters = FILTER_SHAPES.map((v) => ({ value: text(v), ok: F.isVaultFilter(v) }));
    const builtin = BUILTIN.map((v) => ({ value: text(v), ok: F.isBuiltinFilter(v) }));
    const live = LIVE.map(([entryIds, existing]) => ({ entryIds, existing, count: F.liveEntryCount(filter('f', 'F', entryIds) as never, new Set(existing)) }));
    const past = (LIST as Array<{ kind: string }>).filter((e) => e.kind === 'ticket').flatMap((tk) =>
      ['2026-10-20', '2026-10-21', '2026-10-22', ''].map((today) => ({ ticket: text(tk), today, past: C.isPastTicket(tk as never, today) })),
    );
    const sections = SECTIONS.map(({ query, today }) => {
      const s = C.vaultCardSections(LIST as never, query, 'de', today);
      return { query, today, tickets: s.tickets.map((t) => t.id), cards: s.cards.map((x) => x.id), past: s.past.map((t) => t.id), count: C.countVaultCards(LIST as never, today) };
    });

    return {
      about: 'the customer cards and tickets aregoland_vault_cards, the own filters aregoland_vault_filters and the menu aregoland_vault_filter_menu with their writers, the shape checks and code rules, the list on a fixed day, a refusing store (3828b)',
      constants: { builtin: [...F.BUILTIN_FILTERS] },
      scenarios,
      items,
      codes,
      formats,
      dates,
      times,
      filters,
      builtin,
      live,
      list: text(LIST),
      sections,
      past,
    };
  } finally {
    restoreClock();
    while (saved.length) saved.pop()!();
    delete (storage as unknown as Record<string, unknown>).setItem;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  if (doc.scenarios.length !== SCENARIOS.length) problems.push('vault-cards: a scenario is missing');
  if (!doc.codes.some((c) => c.format === 'ean13' && c.showable)) problems.push('vault-cards: no EAN-13 is showable any more');
  return problems;
}
