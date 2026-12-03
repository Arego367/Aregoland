/**
 * Event colour vectors (N2 follow-up 4460ax; card 0 0.1.42, 4115, 4319):
 * what `event-colors.ts` still decided on the web after the colour row moved
 * (4460b), written by the web app's own functions — the ready colours and
 * their names, a stored colour's value (tone names, free colours in every
 * spelling, legacy words and gradients, values that are no text), a value's
 * facts (the ready colour it is, its hex, the nearest ready colour in OKLab,
 * the words around its name), the lettering and outline on a free colour
 * (the 41 ready colours, 400 colours from a fixed stream, odd texts), the
 * hex spelling, the records that keep a tone beside a free colour; and what
 * the screens paint from them.
 *
 * Each step is the question `q` of card 0's part `settings`, its members `a`
 * as the adapter sends them and the answer `r` the core gives; the web's `t`
 * stands in by a mark, so a name answers as the keys it is said by. Steps of
 * a stored colour also carry what the screens paint (`ev`). Since 4460ax the
 * file asks the core (`core/src/cards/app/event_color.rs`,
 * `core/tests/vectors_app_event_colors.rs`).
 */
import { installEnv } from './env';

type Rec = Record<string, unknown>;
interface Step { q: string; a: Rec; r: unknown; ev?: string[] }
interface Scenario { name: string; steps: Step[] }

const j = (v: unknown) => JSON.stringify(v);
const asText = (v: unknown): string | undefined => (v === undefined ? undefined : JSON.stringify(v));
/** Members that are `undefined` stay out, as `JSON.stringify` leaves them. */
const clean = (o: Rec): Rec => JSON.parse(JSON.stringify(o)) as Rec;

export async function build() {
  const env = installEnv('app-event-colors-vectors');
  try {
    const C = await import('../../../src/app/lib/event-colors');
    const { toPaletteTone, PALETTE_NAME_KEYS } = await import('../../../src/app/lib/palette-color');
    const ready = (C as unknown as { READY_COLORS?: readonly { value: string; hex: string; shade: string; baseKey: string }[]; readyColors?: () => readonly { value: string; hex: string; shade: string; baseKey: string }[] });
    const READY = ready.READY_COLORS ?? ready.readyColors!();

    // The web's `t` as a mark: what it was asked, readable back.
    const t = (key: string, opts?: Record<string, unknown>) => j(opts ? { key, opts } : { key });
    const said = (text: string) => JSON.parse(text) as { key: string; opts?: { name?: string } };
    const toneKeys = new Map(Object.entries(PALETTE_NAME_KEYS).map(([tone, key]) => [key, tone]));
    const specOf = (text: string): Rec => {
      const s = said(text);
      if (toneKeys.has(s.key)) return { tone: toneKeys.get(s.key) };
      if (s.opts?.name !== undefined) return { of: s.key, word: said(s.opts.name).key };
      return { word: s.key };
    };
    const idx = (c: { value: string } | undefined) => (c === undefined ? null : READY.findIndex((x) => x.value === c.value));

    const scenarios: Scenario[] = [];
    const sc = (name: string) => { const s: Scenario = { name, steps: [] }; scenarios.push(s); return s; };

    // ── the ready colours ───────────────────────────────────────────────────
    sc('the ready colours').steps.push({
      q: 'readyColors', a: {},
      r: READY.map((c) => ({ value: c.value, hex: c.hex, shade: c.shade, baseKey: c.baseKey, name: specOf(C.readyName(c as never, t)) })),
    });

    // ── a stored colour's value ─────────────────────────────────────────────
    const STORED: unknown[] = [
      'amber', 'blue', 'pink', 'AMBER', ' blue', '#abc', 'abc', '#ABC', ' #aabbcc ', '#AABBCC', '#a1B2c3', '#ggg', '#12345', '#1234567',
      'aabbcc', '#', '', '   ', 'purple', 'orange', 'Orange ', 'red', 'from-emerald-600 to-teal-500', 'from-zzz-500', 'bg-blue-500',
      '#FCA0A7', '#fca0a7', '#3186E9', '#000', '#fff', ' #abc ', '#ａｂｃ', null, undefined, 42, true, {}, ['#abc'],
    ];
    const stored = sc('a stored colour');
    for (const s of STORED) {
      const value = C.toEventColor(s as string);
      stored.steps.push({
        q: 'colorOf',
        a: clean({ stored: asText(s), tone: toPaletteTone(s as string) }),
        r: { value, free: C.isFreeColor(s as string) },
        ev: [j(C.eventColorPaint(s as string)), j(C.eventColorSurface(s as string)), j(C.eventColorTint(s as string)), C.eventColorTextClass(s as string)],
      });
    }

    // ── a value's facts ─────────────────────────────────────────────────────
    const facts = sc('a value\'s facts');
    const VALUES = [
      ...READY.map((c) => c.value), '#fca0a7', '#3186E9', '#123456', '#E8590C', '#7F7F7F', '#010203', '#FEFEFE', 'abc', 'amber ', 'ä', 'ß', '',
    ];
    for (const v of VALUES) {
      const r = C.readyColorOf(v as never);
      const near = C.nearestReady(v);
      const short = said(C.shortColorName(v as never, t));
      const sentence = said(C.colorSentence(v as never, t));
      facts.steps.push({
        q: 'colorFacts', a: { value: v, upper: v.toUpperCase() },
        r: {
          ready: idx(r), hex: C.hexOf(v as never), nearest: idx(near), name: r ? idx(r) : idx(near),
          short: r ? null : short.key, sentence: sentence.key,
        },
      });
    }

    // ── lettering and outline ───────────────────────────────────────────────
    const ink = sc('lettering and outline');
    let seed = 0x4460;
    const next = () => { seed = (seed * 1103515245 + 12345) >>> 0; return seed; };
    const HEXES = [
      ...READY.map((c) => c.hex),
      ...Array.from({ length: 400 }, () => `#${(next() & 0xffffff).toString(16).padStart(6, '0').toUpperCase()}`),
      '', '#', 'x', '#12', '#fff', ' #FFFFFF', '#-FFFFFF', '#0xFFFFFF', '#FFFFFFFFFFFFFFFFFFFFFFFF', '#1FFFFFFFFFFFFF', '#20000000000001', '#808080zz',
    ];
    for (const h of HEXES) ink.steps.push({ q: 'ink', a: { hex: h }, r: { ink: C.inkFor(h), outline: C.needsOutline(h) } });
    const near = sc('the nearest ready colour of a free one');
    for (const h of HEXES.slice(41, 241)) {
      const r = C.readyColorOf(h as never);
      const n = C.nearestReady(h);
      near.steps.push({
        q: 'colorFacts', a: { value: h, upper: h.toUpperCase() },
        r: { ready: idx(r), hex: C.hexOf(h as never), nearest: idx(n), name: r ? idx(r) : idx(n), short: r ? null : said(C.shortColorName(h as never, t)).key, sentence: said(C.colorSentence(h as never, t)).key },
      });
    }

    // ── the hex spelling ────────────────────────────────────────────────────
    const hex = sc('the hex spelling');
    for (const raw of ['#abc', 'abc', 'ABC', ' #aabbcc\n', '#aabbcc', 'aabbcc', '#abcd', '##abc', '#ggg', '', ' ', '#', '#a1b2c3d', '﻿#abc', 'ｆｆｆ']) {
      hex.steps.push({ q: 'normalizeHex', a: { raw }, r: C.normalizeHex(raw) });
    }

    // ── records that keep a tone beside a free colour ──────────────────────
    const toned = sc('a tone beside a free colour');
    for (const picked of ['amber', '#E8590C', '#e8590c', 'abc', '#abc', 'purple', '', 'from-emerald-600 to-teal-500', '#3186E9']) {
      const value = C.toEventColor(picked);
      toned.steps.push({ q: 'toneAndColor', a: { value, valueTone: toPaletteTone(value) }, r: clean(C.toneAndColor(picked) as Rec) });
    }
    for (const rec of [{ tone: 'blue' }, { tone: 'blue', color: '#E8590C' }, { tone: 'blue', color: 'E8590C' }, { tone: 'purple', color: '#xyz' }, { color: '#abc' }, {}, { tone: 'violet', color: null }, { tone: 'pink', color: 7 }]) {
      const value = C.colorOfToned(rec as never);
      toned.steps.push({ q: 'tonedSource', a: clean({ color: asText((rec as Rec).color) }), r: C.isFreeColor((rec as Rec).color as string) ? 'color' : 'tone', ev: [`value ${value}`] });
    }

    // ── the row a person starts with ───────────────────────────────────────
    localStorage.clear();
    sc('the starting row').steps.push({ q: 'colorRow', a: {}, r: j(C.loadColorRow()) });

    return {
      note: 'Card 0 event colours (4460ax): each step is question q of part settings, its members a and the answer r the core must give; a stored colour\'s steps also what the screens paint (ev).',
      sources: ['src/app/lib/event-colors.ts'],
      scenarios,
    };
  } finally {
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.scenarios.flatMap((s) => s.steps);
  if (steps.length < 700) problems.push('app-event-colors: fewer steps than written');
  if (!steps.some((s) => s.q === 'readyColors' && Array.isArray(s.r) && s.r.length === 41)) problems.push('app-event-colors: not 41 ready colours');
  if (!steps.some((s) => s.q === 'ink' && (s.r as Rec).ink === '#000000')) problems.push('app-event-colors: no colour takes black lettering');
  if (!steps.some((s) => s.q === 'colorFacts' && (s.r as Rec).short === 'common.colors.near')) problems.push('app-event-colors: no free colour named by its nearest');
  return problems;
}
