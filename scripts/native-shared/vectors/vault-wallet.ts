/**
 * Vault wallet vectors (N2, 3828d; card 13 13.10 „Aus einer Wallet-Datei",
 * 13.7, card 0.134): wallet files into the vault and the autofill card's two
 * markers, written by the web app's own functions —
 *
 *   * `src/app/lib/passwords/pkpass.ts`: what one `pass.json` becomes
 *     (`readPassJson`: card or ticket, the code we can show, name, day and
 *     time, place, seat, or why it is refused) and what a whole `.pkpass` /
 *     `.pkpasses` file becomes (`readWalletFile`: zip, size caps, a bundle of
 *     seats, a mixed or broken bundle). Day and time are the device's: the
 *     file is written in Europe/Berlin, and each pass records the two date
 *     texts it carries with the local day and time the platform made of them
 *     (`when`) — the core gets those as its input. For a bundle the result of
 *     every inner pass is recorded (`inner`), which the core joins;
 *   * `autofill-prefs.ts`: the markers `aregoland_autofill_chrome_ticked` and
 *     `aregoland_autofill_hint_dismissed` after every step, from any stored
 *     text, with a refusing store.
 *
 * Since 3828d the functions are adapters over the core, so writing this file
 * runs the core — and the committed file is the web app's behaviour from
 * before the switch, which the core must keep (`core/tests/vectors_vault_wallet.rs`).
 */
import { deflateRawSync } from 'node:zlib';

import { installEnv } from './env';

const text = (v: unknown) => JSON.stringify(v);

// ── passes ──────────────────────────────────────────────────────────────────

const QR = (message: string) => ({ format: 'PKBarcodeFormatQR', message, messageEncoding: 'iso-8859-1' });
const C128 = (message: string) => ({ format: 'PKBarcodeFormatCode128', message });

const COLDPLAY = {
  formatVersion: 1, description: 'Konzertticket', organizationName: 'Eventim',
  relevantDate: '2026-11-14T19:00+01:00',
  semantics: { eventName: 'Coldplay', eventStartDate: '2026-11-14T20:00:00+01:00', venueName: 'Olympiastadion', seats: [{ seatSection: 'Block C', seatRow: 'Reihe 12', seatNumber: 'Platz 7' }] },
  eventTicket: { primaryFields: [{ key: 'event', label: 'Event', value: 'Coldplay – Music of the Spheres' }] },
  barcodes: [QR('CP-0001')],
};

const PASSES: unknown[] = [
  COLDPLAY,
  { ...COLDPLAY, semantics: { ...COLDPLAY.semantics, seats: [{ seatDescription: 'Stehplatz' }] } },
  { ...COLDPLAY, semantics: { eventStartDate: 'kein Datum' }, relevantDate: '2026-12-31T23:30:00Z' },
  { ...COLDPLAY, semantics: undefined, relevantDate: undefined },
  { description: 'Kino', eventTicket: { primaryFields: [{ key: 'date', value: '14.11.' }, { key: 'film', value: ' Dune ' }], secondaryFields: [{ key: 'saal', label: 'Saal', value: 3 }, { key: 'reihe', label: 'Reihe', value: 'F' }, { key: 'platz', label: 'Platz', value: '12' }], auxiliaryFields: [{ key: 'location', value: 'Kino am Markt' }] }, relevantDate: '2026-03-29T01:30:00+01:00', barcodes: [QR('K-12')] },
  { eventTicket: { headerFields: [{ key: 'section', value: 'A' }], primaryFields: [{ key: 'uhrzeit', value: '20:00' }] }, relevantDate: '2026-10-25T02:30:00+02:00', barcode: C128('TICKET-42') },
  { organizationName: 'Stadtbücherei', storeCard: { primaryFields: [{ key: 'nr', value: '123' }] }, barcodes: [C128('0004417220')] },
  { logoText: 'Payback', description: 'Karte', storeCard: {}, barcodes: [{ format: 'PKBarcodeFormatPDF417', message: 'p' }, QR('PB-1')] },
  { description: 'Gutschein', coupon: {}, barcodes: [QR('G-1')] },
  { description: 'Bordkarte', organizationName: 'Lufthansa', boardingPass: { primaryFields: [{ key: 'origin', value: 'MUC' }] }, relevantDate: '2026-07-01T06:15:00Z', barcodes: [QR('M1MUSTER')] },
  { description: 'Mitglied', generic: { secondaryFields: [{ key: 'arena', value: 'Allianz Arena' }] }, relevantDate: '2026-08-08', barcodes: [QR('G')] },
  { organizationName: 'DB', boardingPass: {}, barcodes: [{ format: 'PKBarcodeFormatAztec', message: 'x' }, { format: 'PKBarcodeFormatPDF417', message: 'y' }] },
  { organizationName: 'X', storeCard: {} },
  { organizationName: 'X', storeCard: {}, barcodes: [] },
  { organizationName: 'X', storeCard: {}, barcodes: [{ format: 'PKBarcodeFormatQR' }, { message: 5, format: 'PKBarcodeFormatQR' }, null, 'x'] },
  { organizationName: 'X', storeCard: {}, barcodes: [{ format: 'PKBarcodeFormatQR', message: '' }] },
  { organizationName: 'X', storeCard: {}, barcodes: [C128('Bücher'), QR('fallback')] },
  { organizationName: 'X', storeCard: {}, barcodes: [C128('Bücher')] },
  { organizationName: 'X', storeCard: {}, barcodes: { format: 'PKBarcodeFormatQR', message: 'not a list' }, barcode: QR('old') },
  { organizationName: 7, storeCard: {}, barcodes: [QR('n')] },
  { organizationName: '   ', logoText: ' Logo ', storeCard: {}, barcodes: [QR('n')] },
  { storeCard: {}, barcodes: [QR('nameless')] },
  { eventTicket: { primaryFields: 'none', secondaryFields: [null, { value: 'x' }, { key: 7, value: 'y' }, { key: 'Seat', value: 'S1' }, { key: 'row', label: 'Reihe' }] }, semantics: { eventStartDate: 20261114 }, barcodes: [QR('E')] },
  { eventTicket: { primaryFields: [{ key: 'event', value: 'Kein Tag' }] }, barcodes: [QR('ND')] },
  { eventTicket: {}, semantics: { eventName: '  ', venueName: ' Halle ', seats: [{ seatNumber: 4 }, { seatRow: 'r' }] }, description: 'Fallback', relevantDate: '2026-05-01T12:00:00+02:00', barcodes: [QR('S')] },
  { eventTicket: {}, semantics: { seats: 'x', venueName: '' }, relevantDate: '2026-05-01T12:00:00Z', barcodes: [QR('S2')] },
  { eventTicket: {}, semantics: { seats: [null, { seatSection: 'A' }] }, relevantDate: '2026-05-01T12:00:00Z', barcodes: [QR('S3')] },
  { eventTicket: { auxiliaryFields: [{ key: 'stadium', value: '' }, { key: 'ort', value: 'Ort 1' }] }, relevantDate: ' 2026-05-01T12:00:00Z ', barcodes: [QR('O')] },
  { relevantDate: '2026-05-01T12:00:00Z', barcodes: [QR('D')] },
  { semantics: 5, eventTicket: [], storeCard: null, relevantDate: 'nope', barcodes: [QR('W')] },
  { eventTicket: { primaryFields: [{ key: 'Datum', value: '1.1.' }, { key: 'TIME', value: 'x' }, { key: 'Act', value: 'Band' }] }, relevantDate: '2026-01-01T00:00:00.000Z', barcodes: [QR('A')] },
  { eventTicket: {}, relevantDate: '+275760-09-13T00:00:00Z', barcodes: [QR('far')] },
  { eventTicket: {}, relevantDate: '2026-06-15T10:00:00-09:30', semantics: { eventStartDate: '2026-06-15' }, barcodes: [QR('tz')] },
];

/** `str(v)` and the platform's `localDayTime` — what the core gets handed in. */
const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : typeof v === 'number' ? String(v) : undefined);
function localDayTime(v: unknown): { date: string; time: string } | null {
  const s = str(v);
  if (!s) return null;
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return null;
  const p = (n: number) => String(n).padStart(2, '0');
  return { date: `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`, time: `${p(d.getHours())}:${p(d.getMinutes())}` };
}
const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
function whenOf(pass: unknown): Record<string, unknown> {
  const p = obj(pass) ?? {};
  const out: Record<string, unknown> = {};
  for (const v of [obj(p.semantics)?.eventStartDate, p.relevantDate]) {
    const s = str(v);
    if (s !== undefined && !(s in out)) out[s] = localDayTime(v);
  }
  return out;
}

// ── wallet files ────────────────────────────────────────────────────────────

const crcTable = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
const crc32 = (b: Uint8Array) => {
  let c = 0xffffffff;
  for (const x of b) c = crcTable[(c ^ x) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};

/** A small zip writer (store or deflate) with an optional lie about a size. */
function zip(files: Record<string, string | Uint8Array>, opts: { deflate?: boolean; lieSize?: number; method?: number } = {}): Uint8Array {
  const parts: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const data = typeof content === 'string' ? Buffer.from(content, 'utf8') : Buffer.from(content);
    const deflate = opts.deflate ?? true;
    const body = deflate ? deflateRawSync(data) : data;
    const method = opts.method ?? (deflate ? 8 : 0);
    const size = name === 'pass.json' && opts.lieSize !== undefined ? opts.lieSize : data.length;
    const nameBytes = Buffer.from(name, 'utf8');
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(crc32(data), 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(size, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    parts.push(local, nameBytes, body);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0);
    c.writeUInt16LE(20, 4);
    c.writeUInt16LE(20, 6);
    c.writeUInt16LE(method, 10);
    c.writeUInt32LE(crc32(data), 16);
    c.writeUInt32LE(body.length, 20);
    c.writeUInt32LE(size, 24);
    c.writeUInt16LE(nameBytes.length, 28);
    c.writeUInt32LE(offset, 42);
    central.push(c, nameBytes);
    offset += 30 + nameBytes.length + body.length;
  }
  const cd = Buffer.concat(central);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(Object.keys(files).length, 8);
  eocd.writeUInt16LE(Object.keys(files).length, 10);
  eocd.writeUInt32LE(cd.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...parts, cd, eocd]));
}
const pkpass = (pass: unknown, opts?: Parameters<typeof zip>[1]) => zip({ 'pass.json': JSON.stringify(pass), 'icon.png': 'png' }, opts);
const seat = (n: number, extra: Record<string, unknown> = {}) =>
  ({ ...COLDPLAY, semantics: { ...COLDPLAY.semantics, seats: [{ seatNumber: `Platz ${n}` }] }, barcodes: [QR(`CP-${n}`)], ...extra });

interface Wallet { name: string; bytes: Uint8Array; inner?: Array<unknown | 'broken'> }
const bundle = (name: string, inner: Array<unknown | 'broken'>, extraFiles: Record<string, string | Uint8Array> = {}): Wallet => {
  const files: Record<string, string | Uint8Array> = { ...extraFiles };
  inner.forEach((p, i) => { files[`p${i}.pkpass`] = p === 'broken' ? 'kaputt' : pkpass(p); });
  return { name, bytes: zip(files, { deflate: false }), inner };
};

const WALLETS: Wallet[] = [
  { name: 'one pass, deflated', bytes: pkpass(COLDPLAY) },
  { name: 'one pass, stored', bytes: pkpass(COLDPLAY, { deflate: false }) },
  { name: 'a store card', bytes: pkpass(PASSES[6]) },
  { name: 'only codes we cannot draw', bytes: pkpass(PASSES[11]) },
  { name: 'a BOM before pass.json', bytes: zip({ 'pass.json': '﻿' + JSON.stringify(COLDPLAY) }) },
  { name: 'pass.json is no object', bytes: zip({ 'pass.json': '[1]' }) },
  { name: 'broken JSON', bytes: zip({ 'pass.json': '{nope' }) },
  { name: 'no pass.json', bytes: zip({ 'other.json': '{}' }) },
  { name: 'not a zip', bytes: new TextEncoder().encode('not a zip') },
  { name: 'empty', bytes: new Uint8Array(0) },
  { name: 'pass.json announcing more than the cap', bytes: pkpass(COLDPLAY, { lieSize: 900 * 1024 }) },
  { name: 'pass.json unpacking past the cap', bytes: pkpass({ ...COLDPLAY, pad: 'x'.repeat(600 * 1024) }, { lieSize: 100 }) },
  { name: 'an unknown packing', bytes: zip({ 'pass.json': JSON.stringify(COLDPLAY) }, { deflate: false, method: 12 }) },
  bundle('two seats of one event', [seat(1), seat(2)]),
  bundle('three seats, one with no seat text', [seat(1), seat(2), { ...COLDPLAY, semantics: { ...COLDPLAY.semantics, seats: [] }, barcodes: [QR('CP-3')] }]),
  bundle('one pass in a bundle', [seat(5)]),
  bundle('two events', [seat(1), { ...seat(2), semantics: { ...COLDPLAY.semantics, eventName: 'Andere Band' } }]),
  bundle('two days', [seat(1), { ...seat(2), semantics: { ...COLDPLAY.semantics, eventStartDate: '2026-11-15T20:00:00+01:00' } }]),
  bundle('a ticket and a card', [seat(1), PASSES[6]]),
  bundle('two cards', [PASSES[6], PASSES[6]]),
  bundle('a refused pass in it', [seat(1), PASSES[12]]),
  bundle('a broken pass in it', [seat(1), 'broken']),
  bundle('a refused pass first', [PASSES[11], 'broken']),
  bundle('nameless tickets', [{ eventTicket: {}, relevantDate: '2026-01-01T10:00:00Z', barcodes: [QR('n1')] }, { eventTicket: {}, relevantDate: '2026-01-01T11:00:00Z', barcodes: [QR('n2')] }]),
  bundle('undated tickets', [{ eventTicket: { primaryFields: [{ key: 'e', value: 'Same' }] }, barcodes: [QR('u1')] }, { eventTicket: { primaryFields: [{ key: 'e', value: 'Same' }] }, barcodes: [QR('u2')] }]),
  bundle('beside other files', [seat(1), seat(2)], { 'README.txt': 'x', 'x.PKPASS.txt': 'y' }),
  bundle('upper-case names', [], { 'A.PKPASS': pkpass(seat(1)), 'B.PkPass': pkpass(seat(2)) }),
  bundle('no passes in it', [], { 'a.txt': 'x' }),
  bundle('twenty passes', Array.from({ length: 20 }, (_, i) => seat(i + 1))),
  bundle('twenty-one passes', Array.from({ length: 21 }, (_, i) => seat(i + 1))),
];

// ── the autofill markers ────────────────────────────────────────────────────

const CHROME = 'aregoland_autofill_chrome_ticked';
const HINT = 'aregoland_autofill_hint_dismissed';
type PrefOp = { op: string; key?: string; value?: string | null; on?: boolean };
const PREFS: PrefOp[] = [
  { op: 'chrome' }, { op: 'hint' },
  { op: 'setChrome', on: true }, { op: 'chrome' },
  { op: 'setChrome', on: false }, { op: 'chrome' },
  { op: 'dismiss' }, { op: 'hint' }, { op: 'dismiss' }, { op: 'hint' },
  { op: 'raw', key: CHROME, value: 'true' }, { op: 'chrome' },
  { op: 'raw', key: CHROME, value: ' 1' }, { op: 'chrome' },
  { op: 'raw', key: CHROME, value: '1' }, { op: 'chrome' },
  { op: 'raw', key: HINT, value: '0' }, { op: 'hint' },
  { op: 'raw', key: HINT, value: '' }, { op: 'hint' },
  { op: 'raw', key: HINT, value: null }, { op: 'hint' },
  { op: 'refuse', on: true },
  { op: 'setChrome', on: false }, { op: 'chrome' },
  { op: 'dismiss' }, { op: 'hint' },
  { op: 'refuse', on: false },
  { op: 'setChrome', on: true }, { op: 'chrome' }, { op: 'hint' },
];

export async function build() {
  const env = installEnv('vault-wallet-vectors-3828d');
  const zone = process.env.TZ;
  process.env.TZ = 'Europe/Berlin';
  let refusing = false;
  const storage = env.storage;
  const realSet = storage.setItem.bind(storage);
  Object.defineProperty(storage, 'setItem', {
    configurable: true,
    value: (k: string, v: string) => {
      if (refusing && (k === CHROME || k === HINT)) throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
      realSet(k, v);
    },
  });
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards().catch(() => undefined);
    const W = await import('../../../src/app/lib/passwords/pkpass');
    const A = await import('../../../src/app/lib/passwords/autofill-prefs');
    const { resetLocalWriteState } = await import('../../../src/app/lib/local-store');

    const passes = PASSES.map((pass) => ({ pass: text(pass), when: whenOf(pass), result: text(W.readPassJson(pass as never)) }));
    const wallets = [];
    for (const w of WALLETS) {
      const result = text(await W.readWalletFile(w.bytes));
      const inner = w.inner?.map((p) => (p === 'broken' ? { pass: null, when: {}, result: text({ ok: false, reason: 'not_a_pass' }) } : { pass: text(p), when: whenOf(p), result: text(W.readPassJson(p as never)) }));
      wallets.push({ name: w.name, bytes: Buffer.from(w.bytes).toString('base64'), ...(inner ? { inner } : {}), result });
    }

    storage.clear();
    resetLocalWriteState();
    const prefs = [];
    for (const step of PREFS) {
      let ret: unknown = null;
      switch (step.op) {
        case 'raw':
          if (step.value === null) storage.removeItem(step.key!);
          else realSet(step.key!, step.value!);
          break;
        case 'refuse': refusing = step.on!; break;
        case 'chrome': ret = A.isChromeAutofillTicked(); break;
        case 'hint': ret = A.isAutofillHintDismissed(); break;
        case 'setChrome': A.setChromeAutofillTicked(step.on!); break;
        case 'dismiss': A.dismissAutofillHint(); break;
        default: throw new Error(`vault-wallet vectors: no op ${step.op}`);
      }
      prefs.push({ ...step, ret, after: { chrome: storage.getItem(CHROME), hint: storage.getItem(HINT) } });
    }
    storage.clear();
    resetLocalWriteState();

    return {
      about: 'wallet files into the vault: one pass.json read into a card or a ticket with the local day and time the platform gave, whole .pkpass/.pkpasses files with their caps and bundles; the autofill markers (3828d)',
      zone: 'Europe/Berlin',
      constants: { maxPkpassBytes: W.MAX_PKPASS_BYTES },
      passes,
      wallets,
      prefs,
    };
  } finally {
    if (zone === undefined) delete process.env.TZ;
    else process.env.TZ = zone;
    delete (storage as unknown as Record<string, unknown>).setItem;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  if (doc.passes.length !== PASSES.length) problems.push('vault-wallet: a pass is missing');
  const first = JSON.parse(doc.wallets[0].result) as { ok: boolean; kind?: string };
  if (!first.ok || first.kind !== 'ticket') problems.push('vault-wallet: the Coldplay ticket is no longer read');
  return problems;
}
