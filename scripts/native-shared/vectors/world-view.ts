/**
 * World view vectors (N2, 3642t second part; card 7, `Doku/7 World Module.md`
 * 7.17–7.22): what the world's content view (`WorldContentView`) shows of the
 * items it loaded, written by the web app's own functions —
 *
 *   * `worldViewItems(items, entity, seenIds, fskCap)`: the hard age barrier
 *     (`fsk <= cap` with JavaScript's coercion), „hide seen", a list's content
 *     types and the four sort orders (`Array.prototype.sort` as V8 runs it,
 *     `Date.parse` / `-` coercion; comparators that answer NaN count as equal);
 *   * `itemsUpToCap(items, cap)`: the recap when the ceiling sinks.
 *
 * Items are the mock catalogue (`world-items-fsk*.ts`) plus odd ones (broken
 * dates, equal dates, durations as text or missing, ages as text, `null` or
 * missing) and a long generated list, so V8's TimSort merges and gallops, not
 * only its insertion sort. Answers are the ids in order (indices into the
 * scenario's items).
 *
 * Since 3642t (second part) these functions are adapters over the core, so
 * writing this file runs the core — the committed file is the web app's
 * behaviour from before the switch (`core/tests/vectors_world_view.rs`).
 */
import { installEnv } from './env';

const CAPS: (number | null)[] = [0, 6, 12, 16, 18, null];

function generated(n: number): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  for (let i = 0; i < n; i++) {
    const day = 1 + ((i * 7) % 11);
    const broken = i % 13 === 5;
    out.push({
      id: `gen-${i}`,
      source: 'ard-zdf',
      broadcaster: i % 2 ? 'zdf' : 'wdr',
      title: `G${i}`,
      durationSec: i % 17 === 3 ? String((i * 37) % 500) : i % 19 === 4 ? null : (i * 53) % 400,
      publishedAt: broken ? 'kaputt' : `2026-05-${String(day).padStart(2, '0')}T${String(i % 3).padStart(2, '0')}:00:00Z`,
      category: 'news',
      contentType: i % 3 === 0 ? 'audio' : i % 3 === 1 ? 'video' : 'text',
      fsk: [0, 6, 12, 16, 18][i % 5],
      keywords: [],
    });
  }
  return out;
}

const ODD: Record<string, unknown>[] = [
  { id: 'odd-a', publishedAt: '2026-05-20T10:00:00Z', durationSec: 60, fsk: 0, contentType: 'video' },
  { id: 'odd-b', publishedAt: '2026-05-20T10:00:00Z', durationSec: 60, fsk: '6', contentType: 'audio' },
  { id: 'odd-c', publishedAt: 'kaputt', durationSec: '90', fsk: null, contentType: 'text' },
  { id: 'odd-d', durationSec: '', fsk: 12, contentType: 'video' },
  { id: 'odd-e', publishedAt: '', fsk: 'x', contentType: 'mixed' },
  { id: 'odd-f', publishedAt: '2026-05-21T00:00:00.000+02:00', durationSec: true, fsk: true },
  { id: 'odd-g', publishedAt: '2026-05-19', durationSec: -5, fsk: 18, contentType: 'audio' },
  { id: 'odd-h', publishedAt: '2026-05-20T10:00:00Z', durationSec: 60, contentType: 'video' },
  { id: 'odd-i', publishedAt: '2026-05-22T08:00:00Z', durationSec: 1e9, fsk: 16, contentType: 'video' },
  { id: 5, publishedAt: '2026-05-18T08:00:00Z', durationSec: 0, fsk: 0, contentType: 'video' },
];

const ENTITIES: Record<string, unknown>[] = [
  { kind: 'filter', sort: 'newest', hideSeen: true, contentTypes: [] },
  { kind: 'filter', sort: 'oldest', hideSeen: false, contentTypes: ['audio'] },
  { kind: 'filter', sort: 'shortest', hideSeen: 'yes', contentTypes: [] },
  { kind: 'filter', sort: 'longest', hideSeen: 0, contentTypes: [] },
  { kind: 'filter', sort: 'random', hideSeen: false, contentTypes: [] },
  { kind: 'list', sort: 'newest', hideSeen: false, contentTypes: [] },
  { kind: 'list', sort: 'oldest', hideSeen: true, contentTypes: ['video'] },
  { kind: 'list', sort: 'shortest', hideSeen: 1, contentTypes: ['audio', 'text'] },
  { kind: 'list', sort: 'longest', hideSeen: '', contentTypes: ['mixed', 'video'] },
  { kind: 'list', hideSeen: false, contentTypes: ['text'] },
];

export async function build() {
  const env = installEnv('world-view-vectors-3642t2');
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    // A no-op before the second part (the view was not in the core); it is since.
    await core.whenCards();
    const src = await import('../../../src/app/lib/world-content-source');
    const catalogue = [
      ...(await import('../../../src/app/lib/world-items-fsk0')).WORLD_ITEMS_FSK0,
      ...(await import('../../../src/app/lib/world-items-fsk6')).WORLD_ITEMS_FSK6,
      ...(await import('../../../src/app/lib/world-items-fsk12')).WORLD_ITEMS_FSK12,
    ] as unknown as Record<string, unknown>[];
    const sets: { name: string; items: Record<string, unknown>[]; seen: string[] }[] = [
      { name: 'catalogue', items: catalogue, seen: ['ard-zdf:maus-2026-05-25-0930', 'ard-zdf:tatort-2026-05-24', 'nicht-da'] },
      { name: 'odd', items: [...ODD, ...catalogue.slice(0, 3)], seen: ['odd-b', '5', 'odd-h'] },
      { name: 'long', items: generated(150), seen: ['gen-0', 'gen-7', 'gen-64', 'gen-149', 'gen-150'] },
      { name: 'empty', items: [], seen: [] },
    ];
    const cases = [];
    for (const set of sets) {
      const index = new Map(set.items.map((it, i) => [it, i]));
      const at = (list: unknown[]) => list.map((it) => index.get(it as Record<string, unknown>));
      const seen = new Set(set.seen);
      const view = [];
      for (const cap of CAPS) {
        const c = cap ?? Number.NaN;
        const upTo = at(src.itemsUpToCap(set.items as never, c));
        const entities = ENTITIES.map((e) => ({ entity: JSON.stringify(e), shown: at(src.worldViewItems(set.items as never, e as never, seen, c)) }));
        view.push({ cap, upTo, entities });
      }
      cases.push({ name: set.name, items: JSON.stringify(set.items), seen: set.seen, view });
    }
    return {
      about: "what the world's content view shows of the loaded items: age barrier, hide seen, content types, sort (3642t second part, card 7)",
      cases,
    };
  } finally {
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const long = doc.cases.find((c) => c.name === 'long');
  if (!long || long.view.find((v) => v.cap === 18)!.upTo.length !== 150) problems.push('world-view: level 18 does not keep the whole long list');
  if (doc.cases.some((c) => c.view.find((v) => v.cap === null)!.upTo.length !== 0)) problems.push('world-view: a NaN ceiling let something through');
  return problems;
}
