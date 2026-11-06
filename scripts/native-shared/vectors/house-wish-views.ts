/**
 * The house's Wünsche, slice e (N2, 4016e; card 6 part 9e): what the screens
 * show, written by the web app's own functions in `space-wishes-list.ts` and
 * `space-wishes-moderation.ts` — the views of a house's wishes (their
 * sub-points and comments oldest first, the counts of Ja/Egal/Nein, my vote,
 * the status and the house's answer, a hide), the vote total and the
 * „umstritten" score, the four sorts, the rejected ones filtered, the pages,
 * the similar wishes for what is typed; a person's points counting now, the
 * preview of a decision, the report queue, the people with points or a lock,
 * the suggested lock.
 *
 * Every case names its function (`fn`), its arguments (`args`, each JSON
 * text) and its answer (`ret`); all read the same stores (`store`), a case
 * with its own names them (`store` on the case). What the
 * web answers when the core asks — `localeCompare`'s order (`ranks`: every
 * text of the file with its rank) and the search's folding (`folds`, `words`:
 * every text the search folded) — stands beside them.
 *
 * Since 4016e these functions are adapters over the core
 * (`core/src/cards/house/wishes_views.rs`), so writing this file runs the
 * core — the committed file is the web app's behaviour from before the switch
 * (`core/tests/vectors_house_wish_views.rs`).
 */
import { installEnv, FIXED_NOW } from './env';

const J = (v: unknown) => (v === undefined ? null : JSON.stringify(v));

const KEY_OF: Record<string, string> = {
  wish: 'aregoland_space_wishes', point: 'aregoland_space_wish_points', comment: 'aregoland_space_wish_comments', ballot: 'aregoland_space_wish_ballots',
  verdict: 'aregoland_space_wish_verdicts', hide: 'aregoland_space_wish_hides', rules: 'aregoland_space_wish_rules', report: 'aregoland_space_wish_reports',
  decision: 'aregoland_space_wish_decisions', lock: 'aregoland_space_wish_locks',
};

/** The web's search folding, as `space-wishes-list.ts` holds it (`fold`, `words`). */
export function foldText(s: string): string {
  return s.toLocaleLowerCase("de").normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/ß/g, "ss");
}
export function searchWords(s: string): string[] {
  return foldText(s).split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 3);
}

export async function build() {
  const env = installEnv('house-wish-views-4016e');
  const g = globalThis as Record<string, unknown>;
  const RealDate = Date;
  const PinnedDate = class extends RealDate {
    constructor(...args: unknown[]) {
      if (args.length === 0) super(FIXED_NOW);
      else super(...(args as [number]));
    }
    static now() { return FIXED_NOW; }
  } as DateConstructor;
  g.Date = PinnedDate;
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards?.();
    const list = await import('../../../src/app/lib/space-wishes-list');
    const mod = await import('../../../src/app/lib/space-wishes-moderation');
    const ls = globalThis.localStorage;
    const NOW = FIXED_NOW;
    const DAY = 86_400_000;
    const iso = (ms: number) => new RealDate(ms).toISOString();
    const at = (d: number) => iso(NOW + d * DAY);
    const S = 'space-4016-views';
    const A = 'a0000000000000000000aaaa', B = 'b0000000000000000000bbbb', C = 'c0000000000000000000cccc', M = 'm0000000000000000000dddd', L = 'l0000000000000000000eeee';
    const B0 = { spaceId: S };
    const W = (id: string, d: number, text: string, category: string, authorId: string, extra: Record<string, unknown> = {}) => ({ ...B0, id, updatedAt: at(d), text, category, authorId, createdAt: at(d), ...extra });
    const stores: Record<string, unknown[]> = {
      wish: [
        W('w-bank', -5, 'Eine Bank am Bach', 'Idee', A), W('w-tore', -4, 'Neue Tore für die Halle', 'Übung', B),
        W('w-strasse', -3, 'Die Straße zum Platz reparieren', 'allgemein', C), W('w-fest', -2, 'Sommerfest am See', 'Idee', A),
        W('w-abgelehnt', -6, 'Ein Pool im Keller', 'Fehler', B), W('w-hidden', -1, 'Bank kaputt machen', 'Idee', L),
        W('w-same-a', -3, 'Gleiche Zeit A', 'Idee', A, { createdAt: at(-3) }), W('w-same-b', -3, 'Gleiche Zeit B', 'Idee', A, { createdAt: at(-3) }),
        { ...W('w-other', -1, 'Nebenan', 'Idee', A), spaceId: 'space-other' },
      ],
      point: [
        { ...B0, id: 'p-2', updatedAt: at(-1), wishId: 'w-bank', text: 'Mit Dach', authorId: B, createdAt: at(-1) },
        { ...B0, id: 'p-1', updatedAt: at(-2), wishId: 'w-bank', text: 'Aus Holz', authorId: C, createdAt: at(-2) },
        { ...B0, id: 'p-3', updatedAt: at(-1), wishId: 'w-tore', text: 'Kleine Tore', authorId: A, createdAt: at(-1) },
      ],
      comment: [
        { ...B0, id: 'c-1', updatedAt: at(-1), wishId: 'w-bank', text: 'Gute Idee', authorId: B, createdAt: at(-1) },
        { ...B0, id: 'c-2', updatedAt: at(-2), wishId: 'w-bank', text: 'Ihr Spinner', authorId: L, createdAt: at(-2) },
      ],
      ballot: [
        { ...B0, id: `ballot:${A}`, updatedAt: at(-1), voterId: A, votes: { 'w-tore': 'ja', 'p-1': 'nein' }, egal: ['w-strasse'] },
        { ...B0, id: `ballot:${B}`, updatedAt: at(-1), voterId: B, votes: { 'w-bank': 'ja', 'w-tore': 'nein', 'w-strasse': 'egal' } },
        { ...B0, id: `ballot:${C}`, updatedAt: at(-1), voterId: C, votes: { 'w-bank': 'ja', 'w-tore': 'ja', 'p-1': 'ja' } },
        { ...B0, id: `ballot:${M}`, updatedAt: at(-1), voterId: M, votes: { 'w-tore': 'nein', 'w-bank': 'nein' } },
      ],
      verdict: [
        { ...B0, id: 'verdict:w-abgelehnt', updatedAt: at(-1), itemId: 'w-abgelehnt', itemKind: 'wish', status: 'abgelehnt', reason: 'Zu teuer', byId: M },
        { ...B0, id: 'verdict:w-tore', updatedAt: at(-1), itemId: 'w-tore', itemKind: 'wish', status: 'geplant', reason: 'Ab Mai', byId: M },
        { ...B0, id: 'verdict:p-1', updatedAt: at(-1), itemId: 'p-1', itemKind: 'point', status: 'angenommen', reason: 'Gern', byId: M },
      ],
      hide: [
        { ...B0, id: 'hide:c-2', updatedAt: at(-1), targetId: 'c-2', targetKind: 'comment', hidden: true, reason: 'Beleidigung', byId: M },
        { ...B0, id: 'hide:w-hidden', updatedAt: at(-1), targetId: 'w-hidden', targetKind: 'wish', hidden: true, reason: 'Aufruf', byId: M },
        { ...B0, id: 'hide:w-fest', updatedAt: at(-1), targetId: 'w-fest', targetKind: 'wish', hidden: false, reason: 'Wieder da', byId: M },
      ],
      report: [
        { ...B0, id: 'r-1', updatedAt: at(-3), targetId: 'c-2', targetKind: 'comment', offence: 'insult', reporterId: A, createdAt: at(-3) },
        { ...B0, id: 'r-2', updatedAt: at(-2), targetId: 'c-2', targetKind: 'comment', offence: 'insult', reporterId: B, createdAt: at(-2) },
        { ...B0, id: 'r-3', updatedAt: at(-2), targetId: 'c-2', targetKind: 'comment', offence: 'spam', reporterId: B, createdAt: at(-1) },
        { ...B0, id: 'r-4', updatedAt: at(-4), targetId: 'w-hidden', targetKind: 'wish', offence: 'spam', reporterId: C, createdAt: at(-4) },
        { ...B0, id: 'r-5', updatedAt: at(-1), targetId: 'p-3', targetKind: 'point', offence: 'spam', reporterId: C, createdAt: at(-1) },
      ],
      decision: [
        { ...B0, id: 'decision:w-hidden', updatedAt: at(-3), targetId: 'w-hidden', targetKind: 'wish', personId: L, offence: 'spam', outcome: 'violation', points: 1, decidedAt: at(-3), expiresAt: at(87), revoked: false, byId: M },
        { ...B0, id: 'decision:c-2', updatedAt: at(-2.5), targetId: 'c-2', targetKind: 'comment', personId: L, offence: 'insult', outcome: 'violation', points: 2, decidedAt: at(-2.5), expiresAt: at(87.5), revoked: false, byId: M },
        { ...B0, id: 'decision:p-old', updatedAt: at(-100), targetId: 'p-old', targetKind: 'point', personId: L, offence: 'spam', outcome: 'violation', points: 5, decidedAt: at(-100), expiresAt: at(-10), revoked: false, byId: M },
        { ...B0, id: 'decision:p-rev', updatedAt: at(-5), targetId: 'p-rev', targetKind: 'point', personId: B, offence: 'insult', outcome: 'violation', points: 2, decidedAt: at(-5), expiresAt: at(85), revoked: true, byId: M },
        { ...B0, id: 'decision:p-ok', updatedAt: at(-5), targetId: 'p-ok', targetKind: 'point', personId: C, offence: 'spam', outcome: 'no-violation', points: 0, decidedAt: at(-5), expiresAt: null, revoked: false, byId: M },
      ],
      lock: [
        { ...B0, id: `lock:${L}`, updatedAt: at(-2), personId: L, setAt: at(-2), until: at(5), lifted: false, byId: M },
        { ...B0, id: `lock:${C}`, updatedAt: at(-9), personId: C, setAt: at(-9), until: at(-2), lifted: false, byId: M },
      ],
    };
    const storeText: Record<string, string> = Object.fromEntries(Object.entries(stores).map(([k, v]) => [KEY_OF[k], JSON.stringify(v)]));
    for (const [k, v] of Object.entries(storeText)) ls.setItem(k, v);

    const cases: Array<Record<string, unknown>> = [];
    const folds: Record<string, string> = {};
    const words: Record<string, string[]> = {};
    const argText = (args: Record<string, unknown>) => Object.fromEntries(Object.entries(args).filter(([, v]) => v !== undefined).map(([k, v]) => [k, JSON.stringify(v)]));
    const add = (name: string, fn: string, args: Record<string, unknown>, run: () => unknown) => {
      let ret: string | null;
      try {
        ret = J(run());
      } catch (e) {
        ret = `throws ${(e as Error).name}`;
      }
      cases.push({ name, fn, args: argText(args), ret });
    };

    // ── the views ───────────────────────────────────────────────────────────
    for (const [label, me] of [['as A', A], ['as B', B], ['as nobody', null], ['as a voter without ballot', 'x0000000000000000000xxxx']] as Array<[string, string | null]>) {
      add(`views: ${label}`, 'buildWishViews', { spaceId: S, meId: me }, () => list.buildWishViews(S, me));
    }
    add('views: an empty house', 'buildWishViews', { spaceId: 'space-none', meId: A }, () => list.buildWishViews('space-none', A));
    const views = list.buildWishViews(S, A);
    for (const c of [{ ja: 3, egal: 1, nein: 2 }, { ja: 0, egal: 0, nein: 0 }, { ja: 5, egal: 9, nein: 1 }]) {
      add(`total: ${JSON.stringify(c)}`, 'wishVoteTotal', { c }, () => list.wishVoteTotal(c));
      add(`disputed: ${JSON.stringify(c)}`, 'disputedScore', { c }, () => list.disputedScore(c));
    }
    for (const sort of ['neu', 'stimmen', 'kategorie', 'umstritten'] as const) {
      add(`sort: ${sort}`, 'sortWishes', { list: views, sort }, () => list.sortWishes(views, sort));
    }
    add('sort: an empty list', 'sortWishes', { list: [], sort: 'neu' }, () => list.sortWishes([], 'neu'));
    for (const v of views.slice(0, 6)) add(`active: ${v.id}`, 'isActiveWish', { v }, () => list.isActiveWish(v));
    add('filter: without rejected', 'filterWishes', { list: views, showRejected: false }, () => list.filterWishes(views, false));
    add('filter: with rejected', 'filterWishes', { list: views, showRejected: true }, () => list.filterWishes(views, true));
    const many = Array.from({ length: 25 }, (_, i) => ({ n: i }));
    for (const pages of [0, 1, 1.7, 2, 3, -2, 0.5]) add(`page: ${pages}`, 'wishPage', { list: many, pages }, () => list.wishPage(many, pages));
    for (const [typed, limit] of [
      ['Bank', 5], ['bänke', 5], ['eine bank', 5], ['STRASSE', 5], ['Straße', 5], ['strasse platz', 5], ['am', 5], ['Bank Bach Holz', 5],
      ['tore', 1], ['', 5], ['!!!', 5], ['Idee', 5], ['Fest See Sommer', 2], ['Écoute', 5], ['kaputt', 5],
    ] as Array<[string, number]>) {
      add(`similar: ${JSON.stringify(typed)} (${limit})`, 'similarWishes', { list: views, typed, limit }, () => list.similarWishes(views, typed, limit));
      words[typed] = searchWords(typed);
    }
    for (const v of views) folds[v.text] = foldText(v.text);

    // ── moderation ──────────────────────────────────────────────────────────
    for (const [label, person, now] of [['the locked person', L, NOW], ['after the first expiry', L, NOW + 88 * DAY], ['revoked points', B, NOW], ['no violation', C, NOW], ['nobody', A, NOW]] as Array<[string, string, number]>) {
      add(`points: ${label}`, 'personWishPoints', { spaceId: S, personId: person, now }, () => mod.personWishPoints(S, person, now));
    }
    for (const [label, person, offence] of [['spam on the locked person', L, 'spam'], ['insult on a clean person', A, 'insult'], ['spam on a clean person', A, 'spam'], ['insult up to the ban', L, 'insult']] as Array<[string, string, 'spam' | 'insult']>) {
      add(`preview: ${label}`, 'previewWishDecision', { spaceId: S, personId: person, offence, now: NOW }, () => mod.previewWishDecision(S, person, offence, NOW));
    }
    const ownRules = JSON.stringify([{ ...B0, id: `rules:${S}`, updatedAt: at(-1), byId: M, spamPoints: 3, insultPoints: 4, windowDays: 30, ladder: [{ from: 5, days: 2 }, { from: 8, days: 21 }], banSuggestAt: 7, categories: ['Idee'] }]);
    add('preview: with the founder\'s rules', 'previewWishDecision', { spaceId: S, personId: L, offence: 'insult', now: NOW }, () => {
      ls.setItem(KEY_OF.rules, ownRules);
      try { return mod.previewWishDecision(S, L, 'insult', NOW); } finally { ls.removeItem(KEY_OF.rules); }
    });
    cases[cases.length - 1].store = { [KEY_OF.rules]: ownRules };
    add('queue: the house', 'wishReportQueue', { spaceId: S }, () => mod.wishReportQueue(S));
    add('queue: an empty house', 'wishReportQueue', { spaceId: 'space-none' }, () => mod.wishReportQueue('space-none'));
    for (const [label, now] of [['now', NOW], ['in a week', NOW + 7 * DAY], ['in a year', NOW + 365 * DAY]] as Array<[string, number]>) {
      add(`people: ${label}`, 'wishSanctionPeople', { spaceId: S, now }, () => mod.wishSanctionPeople(S, now));
    }
    for (const [label, person, now] of [['the locked person', L, NOW], ['nobody', A, NOW], ['later', L, NOW + 88 * DAY]] as Array<[string, string, number]>) {
      add(`suggested lock: ${label}`, 'suggestedLockDays', { spaceId: S, personId: person, now }, () => mod.suggestedLockDays(S, person, now));
    }

    // Every text of the file with its `localeCompare` rank (the web's collation, `collate`).
    const texts = new Set<string>();
    const walk = (v: unknown) => {
      if (typeof v === 'string') texts.add(v);
      else if (Array.isArray(v)) v.forEach(walk);
      else if (v && typeof v === 'object') Object.values(v).forEach(walk);
    };
    walk(stores);
    for (const c of cases) for (const a of Object.values(c.args as Record<string, string>)) walk(JSON.parse(a));
    const sorted = [...texts].sort((a, b) => a.localeCompare(b));
    const ranks: Record<string, number> = {};
    let r = -1;
    let prev: string | undefined;
    for (const t of sorted) {
      if (prev === undefined || prev.localeCompare(t) !== 0) r++;
      ranks[t] = r;
      prev = t;
    }
    for (const k of Object.values(KEY_OF)) ls.removeItem(k);
    return {
      note: 'Card 6 Wünsche, slice e (4016e): every case is one web function of space-wishes-list.ts or space-wishes-moderation.ts with its arguments (args, each JSON text) and its answer (ret, JSON text); all read `store`. `ranks` is localeCompare\'s order of every text of the file, `folds`/`words` the search folding of every text the search read.',
      store: storeText,
      ranks,
      folds,
      words,
      cases,
    };
  } finally {
    g.Date = RealDate;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const cases = doc.cases as Array<{ fn: string; ret: string | null }>;
  const any = (what: string, ok: (c: (typeof cases)[number]) => boolean) => {
    if (!cases.some(ok)) problems.push(`house-wish-views: no case where ${what}`);
  };
  any('a view was built', (c) => c.fn === 'buildWishViews' && (c.ret ?? '').includes('"counts"'));
  any('a similar wish was found', (c) => c.fn === 'similarWishes' && (c.ret ?? '[]') !== '[]');
  any('a report queue was open', (c) => c.fn === 'wishReportQueue' && (c.ret ?? '').includes('"open":true'));
  if (cases.length < 60) problems.push(`house-wish-views: only ${cases.length} cases`);
  return problems;
}
