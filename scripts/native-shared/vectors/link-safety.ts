/**
 * Link safety vectors (N2, 3642t second part; card 7 part `links`, the switch
 * and lists of `Doku/2 Account Module.md` „Link-Prüfung", 866/2941f), written
 * by the web app's own functions —
 *
 *   * the switch `aregoland_link_safety` (`link-safety.ts`): read, write,
 *     the sync apply, a store that refuses — each with the events fired;
 *   * the rules of a list line and a host (`normalizeHost`, `parseHostLine`)
 *     over ASCII, Unicode look-alikes, brackets, ports, paths, lengths;
 *     `hostOfUrl` (its URL step is the browser's parser, recorded for the
 *     native apps — the core gets the parsed hostname);
 *   * the hash field: builders fed line by line (each line's answer), the
 *     finished table (its slots, or its SHA-256 when large), lookups, odd
 *     tables (one slot, full without a free slot);
 *   * the overview `aregoland_link_safety_lists`: broken, foreign and mixed
 *     stored values → status (JavaScript's `+` sums), age in days, stale;
 *   * downloading through a stand-in `fetch` (chunks split mid-line, with and
 *     without `content-length`, a failing source keeping its old record, an
 *     empty list, a list over the bound, no stream, a cancelled run), deleting,
 *     loading the tables, and `isLinkListed` after each step — with the stored
 *     bytes, the events and the IndexedDB rows.
 *
 * The clock is set per step (`now`). Answers that are objects the web built
 * are their JSON text (the file sorts object members).
 *
 * Since 3642t (second part) these functions are adapters over the core, so
 * writing this file runs the core — the committed file is the web app's
 * behaviour from before the switch (`core/tests/vectors_link_safety.rs`).
 */
import { createHash } from 'node:crypto';
import { FIXED_NOW, installEnv } from './env';

const MIN = 60_000;
const DAY = 24 * 60 * MIN;
const T0 = FIXED_NOW;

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

const HOSTS_IN: string[] = [
  'Boese.Example', 'boese.example.', 'www.boese.example', '[2001:db8::1]', '[2001:db8::1].', ' www.www.x.example. ',
  'WWW.X.EXAMPLE', 'www.', '....', 'www', '', '   ', ' x.example ', '﻿y.example', 'KK.example',
  'İstanbul.example', 'BÖSE.example', 'xn--bse-sna.example', 'x.example:8080', 'x.example/path', '[::1]',
  'wWw.Mixed.Example..', 'ΑΣ.example', 'a..b', 'www.www.', '[x', 'x]',
];

const LINES_IN: string[] = [
  '# Title: Online Malicious Domains', '   ', '||boese.example^', 'boese.example/login.php', 'boese.example',
  '101.126.11.168', 'localhost', '! adblock', '  # spaced comment', 'a.b', 'a..b', '-x.example', 'x_y.example',
  'x.example:8080', '[2001:db8::1]', '2001:db8::1', 'BÖSE.example', 'KK.example', 'İ.example',
  'xn--bse-sna.example', 'www.phish.example', 'phish.example.', 'http://x.example', 'x .example', 'x\t.example',
  `${'a'.repeat(249)}.com`, `${'a'.repeat(250)}.com`, `www.${'b'.repeat(249)}.com`, 'abcd', 'ab.c', '[]', '::::',
  '\r', 'mal.example\r', ' mal2.example', '# ä',
];

const URLS: string[] = [
  'https://boese.example/login?a=1', 'boese.example/login', 'http://www.boese.example', 'mailto:wer@boese.example',
  'javascript:alert(1)', '   ', '', 'ftp://ftp.boese.example/x', 'HTTPS://WWW.BOESE.EXAMPLE./', 'http://101.126.11.168:8080/x',
  'https://user:pw@boese.example', 'https://böse.example', 'https://KK.example', 'https://[2001:db8::1]/x',
  'http://0x65.0x7e.11.168/', 'https://sites.google.com.evil.example', 'https://evil.example\\@sites.google.com',
  'data:text/html,hi', 'https://', 'www.', 'https://www./', 'ws://boese.example', 'https://boese.example%2e',
  'https://phish.example', 'https://mal.example', 'https://x.example:8080', 'tagesschau.de', 'https://a.b',
];

const TABLE_SETS: { name: string; lines: string[]; probes: string[]; big?: boolean }[] = [
  {
    name: 'smoke',
    lines: ['boese.example', 'phish.beispiel.de', 'sites.google.com', '101.126.11.168'],
    probes: ['boese.example', 'tagesschau.de', 'www.boese.example', '101.126.11.168', 'docs.google.com', 'google.com', 'a.sites.google.com', 'beispiel.de', '', 'phish.beispiel.de'],
  },
  { name: 'dup', lines: ['a.example', 'a.example', 'b.example', 'www.a.example', 'A.EXAMPLE.'], probes: ['a.example', 'b.example', 'c.example'] },
  { name: 'empty', lines: ['# nur eine Kopfzeile', ''], probes: ['boese.example', ''] },
  { name: 'eight', lines: Array.from({ length: 8 }, (_, i) => `h${i}.example`), probes: Array.from({ length: 10 }, (_, i) => `h${i}.example`) },
  { name: 'nine', lines: Array.from({ length: 9 }, (_, i) => `h${i}.example`), probes: Array.from({ length: 10 }, (_, i) => `h${i}.example`) },
  {
    name: 'big', big: true,
    lines: Array.from({ length: 3000 }, (_, i) => (i % 11 === 0 ? `www.host-${i}.example` : `host-${i}.gefahr-${i % 97}.example`)),
    probes: [...Array.from({ length: 40 }, (_, i) => `host-${i * 75}.gefahr-${(i * 75) % 97}.example`), ...Array.from({ length: 40 }, (_, i) => `sauber-${i}.example`), 'host-0.example', 'host-11.example'],
  },
];

const SUMMARIES: (string | null)[] = [
  null,
  'kaputt',
  '{}',
  '[]',
  '"x"',
  '[{"id":"phishing-database","entryCount":5,"transferBytes":10,"storedBytes":64,"fetchedAt":1000}]',
  JSON.stringify([
    null, 5, { id: 5, fetchedAt: 1 }, { id: 'x' }, { id: 'y', fetchedAt: '1' },
    { fetchedAt: T0 - 3 * DAY, id: 'urlhaus', extra: { b: 1, a: [2] }, entryCount: 3, transferBytes: 7, storedBytes: 64 },
    { id: 'phishing-database', entryCount: 10, transferBytes: 20, storedBytes: 128, fetchedAt: T0 - 8 * DAY },
  ]),
  JSON.stringify([
    { id: 'a', entryCount: '7', transferBytes: 1, storedBytes: 2, fetchedAt: T0 - DAY },
    { id: 'b', entryCount: 3, transferBytes: null, storedBytes: true, fetchedAt: T0 - 2 * DAY },
  ]),
  JSON.stringify([{ id: 'a', fetchedAt: T0 - 7 * DAY }, { id: 'b', fetchedAt: T0 + DAY, entryCount: 1 }]),
  JSON.stringify([{ id: 'zero', fetchedAt: 0, entryCount: 1, transferBytes: 1, storedBytes: 1 }]),
  JSON.stringify([{ id: 'neg', fetchedAt: -5, entryCount: 1.5, transferBytes: 1e21, storedBytes: -0 }]),
  JSON.stringify([{ id: 'a', fetchedAt: T0 - 7 * DAY - 1, entryCount: 1, transferBytes: 1, storedBytes: 1 }]),
];
const SUMMARY_CLOCKS = [T0, T0 + 7 * DAY, T0 - 10 * DAY];

/** A download source as the stand-in `fetch` answers it. */
interface Answer {
  status?: number;
  chunks?: string[];
  length?: string | null;
  noBody?: boolean;
  big?: boolean;
  hang?: boolean;
}

interface DlStep { op: string; now: number; answers?: Record<string, Answer>; key?: string; value?: string | null }

const P = 'phishing-database';
const U = 'urlhaus';
const DL_STEPS: DlStep[] = [
  { op: 'status', now: T0 },
  { op: 'ensure', now: T0 },
  {
    op: 'download', now: T0 + MIN, answers: {
      [P]: { chunks: ['boese.example\nwww.phi', 'sh.example\n# c\n\nx.example/path\n101.126.11.168\nsites.google.com'], length: '321' },
      [U]: { chunks: ['||adblock^\nmal.example\r\nmal.example\n', 'KK.example\n'], length: null },
    },
  },
  { op: 'ensure', now: T0 + MIN },
  {
    op: 'download', now: T0 + 2 * MIN, answers: {
      [P]: { chunks: ['neu.example\nboese.example\n'], length: '0' },
      [U]: { status: 500 },
    },
  },
  {
    op: 'download', now: T0 + 3 * MIN, answers: {
      [P]: { chunks: ['# leer\n', '\n'], length: '12' },
      [U]: { noBody: true, chunks: ['ohne.example\nstrom.example'], length: 'abc' },
    },
  },
  {
    op: 'download', now: T0 + 4 * MIN, answers: {
      [P]: { big: true },
      [U]: { noBody: true, chunks: ['x.example'], length: String(64 * 1024 * 1024 + 1) },
    },
  },
  { op: 'cancelled', now: T0 + 5 * MIN },
  { op: 'delete', now: T0 + 6 * MIN },
  { op: 'ensure', now: T0 + 6 * MIN },
  { op: 'download', now: T0 + 7 * MIN, answers: { [P]: { status: 404 }, [U]: { status: 0 } } },
  { op: 'raw', now: T0 + 8 * MIN, key: 'aregoland_link_safety_lists', value: JSON.stringify([{ id: P, entryCount: 9, transferBytes: 9, storedBytes: 64, fetchedAt: T0 }]) },
  { op: 'status', now: T0 + 8 * MIN },
  { op: 'delete', now: T0 + 9 * MIN },
  { op: 'raw', now: T0 + 9 * MIN, key: 'aregoland_link_safety_lists', value: JSON.stringify([{ id: P, entryCount: 9, transferBytes: 9, storedBytes: 64, fetchedAt: T0 }, { id: 'fremd', fetchedAt: T0 }]) },
  { op: 'ensure', now: T0 + 9 * MIN },
  { op: 'ensure', now: T0 + 10 * MIN },
  {
    op: 'download', now: T0 + 11 * MIN, answers: {
      [P]: { chunks: ['eins.example\nzwei.example\n'], length: null },
      [U]: { chunks: ['drei.example'], length: '13' },
    },
  },
  { op: 'ensure', now: T0 + 12 * MIN },
  { op: 'delete', now: T0 + 13 * MIN },
];

const sha = (t: Uint32Array) => createHash('sha256').update(Buffer.from(t.buffer, t.byteOffset, t.byteLength)).digest('hex');

/** The hostname the browser's URL parser gives for `hostOfUrl`'s address (the platform's half). */
function hostnameOf(raw: string): string | null {
  const s = raw.trim();
  if (!s) return null;
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(s) ? s : `https://${s}`;
  try {
    const u = new URL(withScheme);
    if (u.protocol !== 'http:' && u.protocol !== 'https:' && u.protocol !== 'ftp:') return null;
    return u.hostname;
  } catch {
    return null;
  }
}

export async function build() {
  const env = installEnv('link-safety-vectors-3642t2');
  const g = globalThis as Record<string, unknown>;
  const hadDispatch = Object.getOwnPropertyDescriptor(g, 'dispatchEvent');
  const hadFetch = Object.getOwnPropertyDescriptor(g, 'fetch');
  const events: string[] = [];
  // Only this module's own events: the store door's own notices
  // (`aregoland-local-store-changed`) are the door's, not the rules'.
  Object.defineProperty(g, 'dispatchEvent', { value: (e: Event) => { if (e.type.startsWith('aregoland-link-safety')) events.push(e.type); return true; }, configurable: true, writable: true });
  const realSet = Storage.prototype.setItem;
  const restoreClock = installClock();
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    // A no-op before the second part (the cards module had no link safety); it is there since.
    await core.whenCards();
    const ls = await import('../../../src/app/lib/link-safety');
    const lists = await import('../../../src/app/lib/link-safety-lists');
    const store = await import('../../../src/app/lib/local-store');
    const setFull = (on: boolean) => {
      Storage.prototype.setItem = on
        ? function () { throw new DOMException('The quota has been exceeded.', 'QuotaExceededError'); }
        : realSet;
      if (!on) store.resetLocalWriteState();
    };

    // ── the switch ────────────────────────────────────────────────────────
    localStorage.clear();
    const switchSteps: Record<string, unknown>[] = [];
    const sw = (op: string, arg: unknown, run: () => unknown) => {
      events.length = 0;
      const ret = run();
      switchSteps.push({ op, arg: arg === undefined ? null : JSON.stringify(arg), ret: ret === undefined ? null : ret, events: [...events], stored: localStorage.getItem('aregoland_link_safety'), enabled: ls.isLinkSafetyEnabled() });
    };
    sw('enabled', undefined, () => ls.isLinkSafetyEnabled());
    for (const v of ['1', 'true', '0', ' 1', '']) sw('raw', v, () => { localStorage.setItem('aregoland_link_safety', v); });
    sw('write', true, () => ls.writeSelfLinkSafety(true));
    sw('write', false, () => ls.writeSelfLinkSafety(false));
    sw('write', false, () => ls.writeSelfLinkSafety(false));
    for (const v of [true, 'true', 1, null, false, true]) sw('apply', v, () => ls.applySelfLinkSafety(v));
    sw('full', true, () => setFull(true));
    sw('write', false, () => ls.writeSelfLinkSafety(false));
    sw('write', true, () => ls.writeSelfLinkSafety(true));
    sw('apply', true, () => ls.applySelfLinkSafety(true));
    sw('full', false, () => setFull(false));
    sw('write', true, () => ls.writeSelfLinkSafety(true));
    sw('full', true, () => setFull(true));
    sw('write', false, () => ls.writeSelfLinkSafety(false));
    sw('full', false, () => setFull(false));

    // ── the rules ─────────────────────────────────────────────────────────
    const hosts = HOSTS_IN.map((h) => ({ in: h, out: lists.normalizeHost(h) }));
    const lines = LINES_IN.map((l) => ({ in: l, out: lists.parseHostLine(l) }));
    const urls = URLS.map((u) => ({ url: u, hostname: hostnameOf(u), host: lists.hostOfUrl(u) }));

    // ── the hash field ────────────────────────────────────────────────────
    const tables = TABLE_SETS.map((set) => {
      const b = lists.createLinkListBuilder();
      const took = set.lines.map((l) => b.addLine(l));
      const countBefore = b.count;
      const idx = b.finish();
      return {
        name: set.name,
        lines: set.big ? null : set.lines,
        took: set.big ? took.filter(Boolean).length : took,
        countBefore,
        count: idx.count,
        size: idx.table.length,
        table: set.big ? sha(idx.table) : Array.from(idx.table),
        probes: set.probes.map((h) => ({ host: h, has: lists.indexHasHost(idx, h) })),
      };
    });
    const odd = [
      { name: 'one-slot', table: [123], probes: ['boese.example', ''] },
      { name: 'none', table: [], probes: ['boese.example'] },
      { name: 'full', table: [1, 2, 3, 4], probes: ['boese.example', 'x.example'] },
    ].map((o) => ({ ...o, has: o.probes.map((h) => lists.indexHasHost({ table: new Uint32Array(o.table), count: o.table.length }, h)) }));

    // ── the overview ──────────────────────────────────────────────────────
    const summaries = [];
    for (const raw of SUMMARIES) {
      localStorage.clear();
      if (raw !== null) localStorage.setItem('aregoland_link_safety_lists', raw);
      const at = SUMMARY_CLOCKS.map((now) => {
        clock = now;
        return { now, status: JSON.stringify(lists.getLinkSafetyStatus()), ageDays: lists.linkSafetyAgeDays(), stale: lists.isLinkSafetyStale() };
      });
      summaries.push({ raw, at });
    }
    clock = T0;
    localStorage.clear();

    // ── downloading ───────────────────────────────────────────────────────
    let answers: Record<string, Answer> = {};
    const fetched: string[] = [];
    (g as { fetch: unknown }).fetch = (url: string, init?: { signal?: AbortSignal }) => {
      const id = String(url).split('/lists/')[1];
      fetched.push(id);
      const a = answers[id] ?? { status: 0 };
      if (a.hang) {
        return new Promise((_resolve, reject) => { init?.signal?.addEventListener('abort', () => reject(new Error('aborted'))); });
      }
      if (a.status === 0) return Promise.reject(new TypeError('network'));
      const status = a.status ?? 200;
      const text = (a.chunks ?? []).join('');
      const enc = new TextEncoder();
      const body = a.noBody ? null : new ReadableStream<Uint8Array>({
        start(c) {
          if (a.big) c.enqueue(new Uint8Array(lists.LINK_SAFETY_MAX_LIST_BYTES + 1));
          for (const ch of a.chunks ?? []) c.enqueue(enc.encode(ch));
          c.close();
        },
      });
      return Promise.resolve({
        ok: status >= 200 && status < 300,
        status,
        headers: { get: (h: string) => (h.toLowerCase() === 'content-length' ? (a.length ?? null) : null) },
        body,
        text: async () => text,
      });
    };
    const idbRows = async () => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const req = indexedDB.open('aregoland-link-safety', 1);
        req.onupgradeneeded = () => { if (!req.result.objectStoreNames.contains('lists')) req.result.createObjectStore('lists', { keyPath: 'id' }); };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      return new Promise<unknown[]>((resolve) => {
        const req = db.transaction('lists', 'readonly').objectStore('lists').getAll();
        req.onsuccess = () => resolve((req.result as { id: string; table: Uint32Array; count: number }[]).map((r) => ({ id: r.id, count: r.count, size: r.table.length, table: r.table.length <= 64 ? Array.from(r.table) : sha(r.table) })));
      });
    };
    const checks = () => URLS.map((u) => lists.isLinkListed(u));
    const download = [];
    for (const step of DL_STEPS) {
      clock = step.now;
      events.length = 0;
      fetched.length = 0;
      let ret: unknown = null;
      switch (step.op) {
        case 'status': ret = JSON.stringify(lists.getLinkSafetyStatus()); break;
        case 'ensure': ret = await lists.ensureLinkSafetyIndexLoaded(); break;
        case 'download': {
          answers = step.answers ?? {};
          const r = await lists.downloadLinkSafetyLists();
          ret = JSON.stringify(r);
          break;
        }
        case 'cancelled': {
          answers = { [P]: { hang: true }, [U]: { hang: true } };
          const running = lists.downloadLinkSafetyLists();
          await new Promise((z) => setTimeout(z, 10));
          lists.cancelLinkSafetyDownload();
          ret = JSON.stringify(await running);
          break;
        }
        case 'delete': await lists.deleteLinkSafetyLists(); break;
        case 'raw':
          if (step.value === null) localStorage.removeItem(step.key!);
          else localStorage.setItem(step.key!, step.value!);
          break;
        default: throw new Error(`link-safety vectors: no op ${step.op}`);
      }
      download.push({
        ...step,
        answers: step.answers ? JSON.stringify(step.answers) : null,
        ret,
        events: [...events],
        fetched: [...fetched],
        after: {
          stored: localStorage.getItem('aregoland_link_safety_lists'),
          status: JSON.stringify(lists.getLinkSafetyStatus()),
          ready: lists.isLinkSafetyIndexReady(),
          listed: checks(),
          idb: await idbRows(),
        },
      });
    }
    await lists.deleteLinkSafetyLists();
    localStorage.clear();
    clock = T0;

    return {
      about: 'the link safety switch, list-line and host rules, the hash field, the overview and the download/load/delete flow (3642t second part, card 7 part links)',
      sources: lists.LINK_SAFETY_SOURCES.map((s) => s.id),
      maxListBytes: lists.LINK_SAFETY_MAX_LIST_BYTES,
      staleMs: lists.LINK_SAFETY_STALE_MS,
      switch: switchSteps,
      hosts,
      lines,
      urls,
      tables,
      odd,
      summaries,
      download,
    };
  } finally {
    restoreClock();
    Storage.prototype.setItem = realSet;
    if (hadDispatch) Object.defineProperty(g, 'dispatchEvent', hadDispatch);
    else delete g.dispatchEvent;
    if (hadFetch) Object.defineProperty(g, 'fetch', hadFetch);
    else delete g.fetch;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const smoke = doc.tables.find((t) => t.name === 'smoke');
  if (!smoke || smoke.probes.filter((p) => p.has).length !== 3) problems.push('link-safety: the smoke table does not find exactly its three plain hosts');
  if (doc.odd.some((o) => o.has.some(Boolean))) problems.push('link-safety: an odd table reported a host');
  const first = doc.download.find((d) => d.op === 'download');
  if (!first || !first.after.ready) problems.push('link-safety: the first download left no table');
  return problems;
}
