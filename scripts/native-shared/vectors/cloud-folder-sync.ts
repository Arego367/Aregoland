/**
 * Folder sync vectors (4236, was 4225ag; CEO 4225af; card 10 10.61): the
 * core's two questions of part `folderSync` (`core/src/cards/cloud/
 * folder_sync.rs`), asked the way `src/app/lib/nest/folder-sync.ts` asks them
 * (`{folderSync: {q, input: <JSON text>}}`).
 *
 * There is no older web behaviour here — the rule was born in the core. So
 * this file is an EXPLICIT EXPECTATION TABLE: every case states by hand what
 * the plan must be (`want`), the writer asks the core, and `check` fails when
 * the core's answer (`ret`) is not the table's. The CEO's rules it pins:
 *
 *   * a local copy goes („Nur im Nest", `dropLocal`) only for a file whose
 *     fingerprint the Nest proved and that did not change since; no proof
 *     (a failed or partial upload) keeps the file;
 *   * deletions mirror both ways only under „Behalten" (`keep`); under „Nur im
 *     Nest" a file missing here is no deletion, a file missing in the Nest
 *     deletes nothing here;
 *   * a conflict loses nothing: the Nest's version is listed (and, under
 *     `keep`, written here) as „<Name> (Konflikt).<Endung>", the local one
 *     goes up under its own name;
 *   * a path outside the folder is left alone and named in `refused`.
 *
 * `core/tests/vectors_cloud_folder_sync.rs` asks the same of the core natively.
 */
import { installEnv } from './env';

const H = (c: string) => c.repeat(64);
const A = H('a');
const B = H('b');
const C = H('c');
const D = H('d');

type E = { path: string; size?: number; mtime?: number; hash?: string | null };
const f = (path: string, hash: string | null, size = 10, mtime = 100): E => ({ path, hash, size, mtime });

type PlanWant = {
  upload?: Array<[string, string]>;
  download?: Array<[string, string]>;
  deleteLocal?: string[];
  deleteNest?: string[];
  dropLocal?: string[];
  alias?: Array<{ path: string; hash: string | null; size: number; mtime: number }>;
  refused?: string[];
};

interface PlanCase {
  name: string;
  mode: string;
  local?: E[];
  nest?: E[];
  state?: E[];
  proved?: unknown[];
  want: PlanWant | 'throws';
}

const PLANS: PlanCase[] = [
  // ── „Behalten" ─────────────────────────────────────────────────────────────
  { name: 'keep: a new file here goes up', mode: 'keep', local: [f('a.txt', A)], want: { upload: [['a.txt', A]] } },
  { name: 'keep: the same on both sides, no state — nothing', mode: 'keep', local: [f('a.txt', A)], nest: [f('a.txt', A)], want: {} },
  { name: 'keep: changed here since the last step goes up', mode: 'keep', local: [f('a.txt', B)], nest: [f('a.txt', A)], state: [f('a.txt', A)], want: { upload: [['a.txt', B]] } },
  { name: 'keep: changed in the Nest comes down', mode: 'keep', local: [f('a.txt', A)], nest: [f('a.txt', B)], state: [f('a.txt', A)], want: { download: [['a.txt', B]] } },
  {
    name: 'keep: both changed — the Nest copy comes down beside, the local goes up',
    mode: 'keep',
    local: [f('Bericht.pdf', B)],
    nest: [f('Bericht.pdf', C, 33, 777)],
    state: [f('Bericht.pdf', A)],
    want: { upload: [['Bericht.pdf', B]], download: [['Bericht (Konflikt).pdf', C]], alias: [{ path: 'Bericht (Konflikt).pdf', hash: C, size: 33, mtime: 777 }] },
  },
  {
    name: 'keep: both changed, never synced — a conflict too',
    mode: 'keep',
    local: [f('x/notiz', B)],
    nest: [f('x/notiz', C, 5, 9)],
    want: { upload: [['x/notiz', B]], download: [['x/notiz (Konflikt)', C]], alias: [{ path: 'x/notiz (Konflikt)', hash: C, size: 5, mtime: 9 }] },
  },
  { name: 'keep: synced, unchanged, gone from the Nest — deleted here', mode: 'keep', local: [f('a.txt', A)], state: [f('a.txt', A)], want: { deleteLocal: ['a.txt'] } },
  { name: 'keep: changed here, gone from the Nest — goes up again', mode: 'keep', local: [f('a.txt', B)], state: [f('a.txt', A)], want: { upload: [['a.txt', B]] } },
  { name: 'keep: synced, deleted here — taken out of the Nest', mode: 'keep', nest: [f('a.txt', A)], state: [f('a.txt', A)], want: { deleteNest: ['a.txt'] } },
  { name: 'keep: deleted here but changed in the Nest — comes down', mode: 'keep', nest: [f('a.txt', B)], state: [f('a.txt', A)], want: { download: [['a.txt', B]] } },
  { name: 'keep: new in the Nest comes down', mode: 'keep', nest: [f('neu/foto.jpg', D)], want: { download: [['neu/foto.jpg', D]] } },
  { name: 'keep: a proof never drops a copy', mode: 'keep', local: [f('a.txt', A)], nest: [f('a.txt', A)], state: [f('a.txt', A)], proved: [A], want: {} },
  { name: 'keep: only in the state — gone on both sides, nothing', mode: 'keep', state: [f('a.txt', A)], want: {} },
  // ── „Nur im Nest" ──────────────────────────────────────────────────────────
  { name: 'nestOnly: a new file here goes up', mode: 'nestOnly', local: [f('v.mp4', A)], want: { upload: [['v.mp4', A]] } },
  { name: 'nestOnly: in the Nest and proved — the local copy may go', mode: 'nestOnly', local: [f('v.mp4', A)], nest: [f('v.mp4', A)], proved: [A], want: { dropLocal: ['v.mp4'] } },
  { name: 'nestOnly: in the Nest but not proved (failed or partial upload) — the file stays', mode: 'nestOnly', local: [f('v.mp4', A)], nest: [f('v.mp4', A)], want: {} },
  { name: 'nestOnly: proved another file only — the file stays', mode: 'nestOnly', local: [f('v.mp4', A)], nest: [f('v.mp4', A)], proved: [B], want: {} },
  { name: 'nestOnly: changed here since — goes up, not dropped though the old is proved', mode: 'nestOnly', local: [f('v.mp4', B)], nest: [f('v.mp4', A)], state: [f('v.mp4', A)], proved: [A], want: { upload: [['v.mp4', B]] } },
  { name: 'nestOnly: missing here is no deletion', mode: 'nestOnly', nest: [f('v.mp4', A)], state: [f('v.mp4', A)], want: {} },
  { name: 'nestOnly: new in the Nest does not come down', mode: 'nestOnly', nest: [f('v.mp4', A)], want: {} },
  { name: 'nestOnly: gone from the Nest deletes nothing here — goes up again', mode: 'nestOnly', local: [f('v.mp4', A)], state: [f('v.mp4', A)], want: { upload: [['v.mp4', A]] } },
  { name: 'nestOnly: changed in the Nest — the older copy here stays as it is', mode: 'nestOnly', local: [f('v.mp4', A)], nest: [f('v.mp4', B)], state: [f('v.mp4', A)], proved: [A, B], want: {} },
  {
    name: 'nestOnly: both changed — listed beside, not written here',
    mode: 'nestOnly',
    local: [f('.env', B)],
    nest: [f('.env', C, 1, 2)],
    state: [f('.env', A)],
    want: { upload: [['.env', B]], alias: [{ path: '.env (Konflikt)', hash: C, size: 1, mtime: 2 }] },
  },
  { name: 'nestOnly: a broken fingerprint in the proof counts for nothing', mode: 'nestOnly', local: [f('v.mp4', A)], nest: [f('v.mp4', A)], proved: ['A'.repeat(64), 'a'.repeat(63), 5, null], want: {} },
  // ── Hashes not given ───────────────────────────────────────────────────────
  { name: 'not hashed, size and mtime as in the state — the state\'s hash counts', mode: 'nestOnly', local: [f('v.mp4', null)], nest: [f('v.mp4', A)], state: [f('v.mp4', A)], proved: [A], want: { dropLocal: ['v.mp4'] } },
  { name: 'not hashed and touched since — left for the next round', mode: 'nestOnly', local: [f('v.mp4', null, 10, 200)], nest: [f('v.mp4', A)], state: [f('v.mp4', A)], proved: [A], want: {} },
  { name: 'not hashed, new — left for the next round', mode: 'keep', local: [f('a.txt', null)], want: {} },
  { name: 'a hash that is no fingerprint counts as not hashed', mode: 'keep', local: [f('a.txt', 'abc')], want: {} },
  // ── Paths ──────────────────────────────────────────────────────────────────
  {
    name: 'paths outside the folder are refused, the rest goes on',
    mode: 'keep',
    local: [f('../raus.txt', A), f('/etc/passwd', A), f('a//b', A), f('a\\b', A), f('./x', A), f('x/..', A), f('zeile\nzwei', A), f('', A), f('ok/datei.txt', A)],
    nest: [f('../../nest', B)],
    want: { upload: [['ok/datei.txt', A]], refused: ['', '../../nest', '../raus.txt', './x', '/etc/passwd', 'a//b', 'a\\b', 'x/..', 'zeile\nzwei'] },
  },
  { name: 'a path of 1025 characters is refused', mode: 'keep', local: [f('p'.repeat(1025), A)], want: { refused: ['p'.repeat(1025)] } },
  { name: 'broken entries are dropped', mode: 'keep', local: [{ path: 5 as unknown as string, hash: A }, { hash: A } as E, f('a.txt', A, -1, Number.NaN)], want: { upload: [['a.txt', A]] } },
  // ── Order and the mode ─────────────────────────────────────────────────────
  {
    name: 'several files, in path order',
    mode: 'keep',
    local: [f('z.txt', A), f('m/b.txt', B), f('a.txt', C)],
    nest: [f('n.txt', D), f('gone.txt', A)],
    state: [f('gone.txt', A), f('m/b.txt', B)],
    want: { upload: [['a.txt', C], ['z.txt', A]], download: [['n.txt', D]], deleteNest: ['gone.txt'], deleteLocal: ['m/b.txt'] },
  },
  { name: 'an unknown mode is refused', mode: 'mirror', local: [f('a.txt', A)], want: 'throws' },
  { name: 'no mode is refused', mode: '', want: 'throws' },
];

interface HashCase { name: string; local?: E[]; state?: E[]; want: string[] }

const HASHES: HashCase[] = [
  { name: 'new without a hash — hash it', local: [f('a.txt', null)], want: ['a.txt'] },
  { name: 'new with a hash — nothing', local: [f('a.txt', A)], want: [] },
  { name: 'as in the state — nothing', local: [f('a.txt', null)], state: [f('a.txt', A)], want: [] },
  { name: 'size differs — hash it', local: [f('a.txt', null, 11)], state: [f('a.txt', A)], want: ['a.txt'] },
  { name: 'mtime differs — hash it', local: [f('a.txt', null, 10, 101)], state: [f('a.txt', A)], want: ['a.txt'] },
  { name: 'the state knows no hash — hash it', local: [f('a.txt', null)], state: [f('a.txt', null)], want: ['a.txt'] },
  { name: 'a bad path is never hashed', local: [f('../a', null), f('b/c', null)], want: ['b/c'] },
  { name: 'in path order', local: [f('z', null), f('a', null), f('m/x', A)], want: ['a', 'z'] },
];

const fullPlan = (w: PlanWant) => ({
  upload: (w.upload ?? []).map(([path, hash]) => ({ path, hash })),
  download: (w.download ?? []).map(([path, hash]) => ({ path, hash })),
  deleteLocal: w.deleteLocal ?? [],
  deleteNest: w.deleteNest ?? [],
  dropLocal: w.dropLocal ?? [],
  alias: w.alias ?? [],
  refused: w.refused ?? [],
});

export async function build() {
  const env = installEnv('cloud-folder-sync-vectors-4236');
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards();
    const ask = (q: string, input: unknown): string => {
      try {
        return core.queryCard<string>(core.CoreCard.Cloud, { folderSync: { q, input: JSON.stringify(input) } });
      } catch {
        return 'throws';
      }
    };
    const plans = PLANS.map((c) => {
      const input = { mode: c.mode, local: c.local ?? [], nest: c.nest ?? [], state: c.state ?? [], proved: c.proved ?? [] };
      return { name: c.name, input: JSON.stringify(input), want: c.want === 'throws' ? 'throws' : JSON.stringify(fullPlan(c.want)), ret: ask('plan', input) };
    });
    const hashes = HASHES.map((c) => {
      const input = { local: c.local ?? [], state: c.state ?? [] };
      return { name: c.name, input: JSON.stringify(input), want: JSON.stringify(c.want), ret: ask('needsHash', input) };
    });
    return { about: 'the folder sync plan (4236, card 10 10.61): an explicit expectation table — no older web behaviour', plans, hashes };
  } finally {
    env.restore();
  }
}

/** The core's answer must be the table's, member for member. */
export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const bad: string[] = [];
  const same = (a: string, b: string) => {
    if (a === 'throws' || b === 'throws') return a === b;
    try { return JSON.stringify(JSON.parse(a)) === JSON.stringify(JSON.parse(b)); } catch { return false; }
  };
  for (const c of [...doc.plans, ...doc.hashes]) {
    if (!same(c.ret, c.want)) bad.push(`cloud-folder-sync: ${c.name}: core ${c.ret}, table ${c.want}`);
  }
  if (!doc.plans.some((c) => c.want.includes('"dropLocal":["'))) bad.push('cloud-folder-sync: no dropLocal case');
  return bad;
}
