/**
 * Nest folder round vectors (N2 follow-up 5200i; card 10 10.61 „Synced
 * folders", 4225z/A, 4236): written by the web app's own `folder-sync.ts`
 * (`syncFolderOnce`), beside `cloud-folder-sync.json` (the plan's table).
 *
 * Recorded: folder rounds against a stand-in shell and stand-in Nest hands —
 * which files of a „Nur im Nest" folder are asked for the Nest's proof (a
 * hash from this round or from the agreed state, one that does not match
 * the Nest's, the same content under two paths, a proof refused), the type
 * each upload goes with (by its extension), and the new agreed state after
 * the round (what both sides hold, a file changed meanwhile, „Nur im Nest"
 * entries not here). Each with the Nest calls and the stored state.
 *
 * Since 5200i the file is an adapter over the core (card 10 part
 * `folderSync`), so writing this file runs the core — the committed file is
 * the web app's behaviour from before the switch
 * (`core/tests/vectors_nest_folder_round.rs`).
 */
import { installEnv } from './env';

const _H = (n: number) => n.toString(16).padStart(2, '0').repeat(32);
type Files = Record<string, { size: number; mtime: number; n: number }>;
interface Round {
  name: string; mode: 'keep' | 'nestOnly';
  here: Files; nest: Array<{ path: string; n: number }>; state?: Array<{ path: string; n: number; size: number; mtime: number }>;
  proves?: number[]; after?: Array<{ path: string; n: number }>; hereAfter?: Files;
}

const ROUNDS: Round[] = [
  { name: 'keep: new files go up with their type', mode: 'keep', here: { 'a.JPG': { size: 3, mtime: 1, n: 1 }, 'b/c.mov': { size: 4, mtime: 2, n: 2 }, 'd.pdf': { size: 5, mtime: 3, n: 3 }, 'e.tar.gz': { size: 6, mtime: 4, n: 4 }, 'noext': { size: 7, mtime: 5, n: 5 }, 'f.heic': { size: 1, mtime: 1, n: 6 }, 'g.txt': { size: 1, mtime: 1, n: 7 }, 'h.jpeg': { size: 1, mtime: 1, n: 8 }, 'i.png': { size: 1, mtime: 1, n: 9 }, 'j.mp4': { size: 1, mtime: 1, n: 10 }, '.hidden': { size: 1, mtime: 1, n: 11 } }, nest: [] },
  { name: 'nestOnly: hashed files with the Nest\'s hash are asked', mode: 'nestOnly', here: { 'a.jpg': { size: 3, mtime: 1, n: 1 }, 'b.jpg': { size: 3, mtime: 1, n: 2 } }, nest: [{ path: 'a.jpg', n: 1 }, { path: 'b.jpg', n: 9 }], proves: [1] },
  { name: 'nestOnly: a hash from the state is asked too', mode: 'nestOnly', here: { 'a.jpg': { size: 3, mtime: 1, n: 1 } }, nest: [{ path: 'a.jpg', n: 1 }], state: [{ path: 'a.jpg', n: 1, size: 3, mtime: 1 }], proves: [1] },
  { name: 'nestOnly: a state of another size is not used', mode: 'nestOnly', here: { 'a.jpg': { size: 4, mtime: 1, n: 1 } }, nest: [{ path: 'a.jpg', n: 1 }], state: [{ path: 'a.jpg', n: 1, size: 3, mtime: 1 }], proves: [1] },
  { name: 'nestOnly: the same content twice is asked once when proven', mode: 'nestOnly', here: { 'a.jpg': { size: 3, mtime: 1, n: 1 }, 'b.jpg': { size: 3, mtime: 1, n: 1 } }, nest: [{ path: 'a.jpg', n: 1 }, { path: 'b.jpg', n: 1 }], proves: [1] },
  { name: 'nestOnly: a refused proof is asked again for the next path', mode: 'nestOnly', here: { 'a.jpg': { size: 3, mtime: 1, n: 1 }, 'b.jpg': { size: 3, mtime: 1, n: 1 } }, nest: [{ path: 'a.jpg', n: 1 }, { path: 'b.jpg', n: 1 }], proves: [] },
  { name: 'keep: no proof is asked', mode: 'keep', here: { 'a.jpg': { size: 3, mtime: 1, n: 1 } }, nest: [{ path: 'a.jpg', n: 1 }] },
  { name: 'state after: agreed, changed meanwhile, gone', mode: 'keep', here: { 'a.jpg': { size: 3, mtime: 1, n: 1 }, 'b.jpg': { size: 3, mtime: 1, n: 2 } }, nest: [{ path: 'a.jpg', n: 1 }, { path: 'b.jpg', n: 2 }], after: [{ path: 'a.jpg', n: 1 }, { path: 'b.jpg', n: 3 }, { path: 'c.jpg', n: 4 }], hereAfter: { 'a.jpg': { size: 30, mtime: 10, n: 1 }, 'b.jpg': { size: 3, mtime: 1, n: 2 } } },
  { name: 'state after: nestOnly keeps entries not here', mode: 'nestOnly', here: {}, nest: [{ path: 'x.jpg', n: 5 }], after: [{ path: 'x.jpg', n: 5 }, { path: 'y.jpg', n: 6 }], hereAfter: {} },
  { name: 'state after: a download counts with its hash', mode: 'keep', here: {}, nest: [{ path: 'd.jpg', n: 7 }], after: [{ path: 'd.jpg', n: 7 }], hereAfter: { 'd.jpg': { size: 9, mtime: 9, n: 7 } } },
  { name: 'state after: from the old state when not hashed now', mode: 'keep', here: { 'a.jpg': { size: 3, mtime: 1, n: 1 } }, nest: [{ path: 'a.jpg', n: 1 }], state: [{ path: 'a.jpg', n: 1, size: 3, mtime: 1 }], after: [{ path: 'a.jpg', n: 1 }], hereAfter: { 'a.jpg': { size: 3, mtime: 1, n: 1 } } },
];

export async function build() {
  const env = installEnv('nest-folder-round-vectors-5200i');
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards();
    const fs = await import('../../../src/app/lib/nest/folder-sync');
    const t = (await import('../../../src/app/lib/nest/nest-byte-transport')).getNestByteTransport() as unknown as Record<string, unknown>;
    const out = [];
    for (const r of ROUNDS) {
      const calls: string[] = [];
      let here: Files = r.here;
      let listed = 0;
      const blobOf = (n: number) => new Blob([`content-${n}`]);
      // The file's bytes are its content number; the hash the writer names is the real one.
      const realHash = new Map<number, string>();
      for (const n of new Set([...Object.values(r.here), ...Object.values(r.hereAfter ?? {})].map((f) => f.n).concat(r.nest.map((e) => e.n), (r.after ?? []).map((e) => e.n), (r.state ?? []).map((e) => e.n)))) {
        const { sha256HexOfBlob } = await import('../../../src/app/lib/sha256-stream');
        realHash.set(n, await sha256HexOfBlob(blobOf(n)));
      }
      const hashName = new Map([...realHash].map(([n, h]) => [h, `h${n}`]));
      const named = (h: string) => hashName.get(h) ?? h;
      const shell = {
        list: async () => { listed++; const f = listed > 1 && r.hereAfter ? r.hereAfter : here; return Object.entries(f).map(([path, v]) => ({ path, size: v.size, mtime: v.mtime })); },
        read: async (_root: string, path: string) => blobOf((listed > 1 && r.hereAfter ? r.hereAfter : here)[path].n),
        write: async (_root: string, path: string) => { calls.push(`write ${path}`); },
        remove: async (_root: string, path: string) => { calls.push(`remove ${path}`); },
        freeSpace: async () => null,
        pick: async () => null,
      };
      let entriesAsked = 0;
      const nestNow = r.nest.map((e) => ({ path: e.path, hash: realHash.get(e.n)!, size: 3, mtime: 1 }));
      const nestAfter = (r.after ?? r.nest).map((e) => ({ path: e.path, hash: realHash.get(e.n)!, size: 3, mtime: 1 }));
      t.folderEntries = async () => { entriesAsked++; return entriesAsked > 1 ? nestAfter : nestNow; };
      t.folderProves = async (_url: string, h: string) => { calls.push(`prove ${named(h)}`); return (r.proves ?? []).some((n) => realHash.get(n) === h); };
      t.folderUpload = async (_url: string, job: { hash: string; name: string; mime: string }) => { calls.push(`upload ${job.name} ${job.mime} ${named(job.hash)}`); return true; };
      t.folderChange = async () => ({ put: 1, removed: 0, missing: [], refused: [] });
      t.folderDownload = async (_url: string, h: string) => { calls.push(`download ${named(h)}`); return blobOf([...realHash].find(([, x]) => x === h)![0]); };
      const id = `F-${out.length}`;
      if (r.state) localStorage.setItem(`aregoland_folder_sync_state.${id}`, JSON.stringify(r.state.map((s) => ({ path: s.path, hash: realHash.get(s.n), size: s.size, mtime: s.mtime }))));
      else localStorage.removeItem(`aregoland_folder_sync_state.${id}`);
      const res = await fs.syncFolderOnce({ id, name: 'F', root: '/r', mode: r.mode, on: true, nestUrl: 'http://192.168.1.70:1' }, shell as never, 'dev');
      const state = JSON.parse(localStorage.getItem(`aregoland_folder_sync_state.${id}`) ?? 'null') as Array<{ hash: string }> | null;
      out.push({ name: r.name, mode: r.mode, ret: res, calls, state: state && state.map((s) => ({ ...s, hash: named(s.hash) })) });
      here = {};
    }
    return { about: 'the Nest folder round (5200i, card 10 10.61): the proof asks of a „Nur im Nest" folder, the upload types, the agreed state after a round', rounds: out };
  } finally {
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  if (!doc.rounds.some((r) => r.calls.some((c) => c.startsWith('prove')))) problems.push('nest-folder-round: no proof was asked');
  if (!doc.rounds.some((r) => r.calls.some((c) => c.includes('image/jpeg')))) problems.push('nest-folder-round: no type was named');
  if (!doc.rounds.some((r) => (r.state ?? []).length > 0)) problems.push('nest-folder-round: no state was agreed');
  return problems;
}
