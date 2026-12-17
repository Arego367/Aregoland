/**
 * Nest piece reader vectors (N2 follow-up 5200q; card 10 „Nest — pieces",
 * 2916b/c, 4307h): written by the web app's own `nest-piece-client.ts`
 * (`downloadFromNest`, `readNestRange` and the readers below them), beside
 * `cloud-nest-pieces.json` (3835l), which keeps its cases.
 *
 * Recorded: whole contents and byte ranges read from a stand-in Nest that
 * holds them sealed at rest (several pieces, a piece changed, cut short,
 * another content's bytes, a size it does not say) or plain from before (in
 * pieces, a Nest from before 2916b with only the whole route, 416 past the
 * end, an empty piece before the end), without the rest key, a Nest that
 * fails; ranges of every form (negative, not whole, empty, past the end,
 * across a piece boundary, with the size known). Each with what came back
 * (its length and fingerprint) and the requests the Nest saw.
 *
 * Since 5200q the file is an adapter over the core (card 10 part
 * `nestUpload`), so writing this file runs the core — the committed file is
 * the web app's behaviour from before the switch
 * (`core/tests/vectors_nest_piece_readers.rs`).
 */
import { createHash } from 'node:crypto';
import { installEnv, pattern } from './env';
import { doorPieceKey, sealedDoor } from './nest-sealed-door';

const NEST = 'http://192.168.1.90:7443';
const MIB = 1024 * 1024;
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');

type Held = { bytes: Uint8Array; status?: number; size?: string | null; cut?: number; flip?: number; legacyWhole?: boolean };

export async function build() {
  const env = installEnv('nest-piece-readers-vectors-5200q');
  const realFetch = globalThis.fetch;
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards();
    const pc = await import('../../../src/app/lib/nest/nest-piece-client');
    const nbc = await import('../../../src/app/lib/nest/nest-byte-crypto');
    const rc = await import('../../../src/app/lib/nest/nest-rest-crypto');
    const mat = { ...(await nbc.deriveNestByteMaterial('eudi-5200q', 'secret-5200q-0123456789')), rest: await rc.nestRestKeys('7a'.repeat(32)) };
    doorPieceKey(mat.key);
    const calls: string[] = [];
    let held = new Map<string, Held>();
    const names = new Map<string, string>();
    globalThis.fetch = sealedDoor(mat.authToken, async (url: string) => {
      const u = new URL(url);
      if (u.pathname === '/nest/health') return new Response(JSON.stringify({ ok: true, sig: 1, seal: 1, rest: 1 }), { status: 200 });
      const id = u.pathname.split('/').pop() ?? '';
      const off = u.searchParams.get('offset');
      const len = u.searchParams.get('length');
      calls.push(`${names.get(id) ?? id}${off === null ? ' whole' : ` ${off}+${len}`}`);
      const h = held.get(id);
      if (!h || (off === null && !h.legacyWhole) || (off !== null && h.legacyWhole === true)) return new Response(null, { status: 404 });
      if (h.status) return new Response(null, { status: h.status });
      let all = h.bytes;
      if (h.flip !== undefined) { all = all.slice(); all[h.flip] ^= 1; }
      if (h.cut !== undefined) all = all.subarray(0, h.cut);
      const total = h.size === undefined ? String(all.length) : h.size;
      if (off === null) return new Response(await nbc.sealPiece(mat.key, all) as BodyInit, { status: 200 });
      const o = Number(off);
      if (o >= all.length && h.legacyWhole === false) return new Response(null, { status: 416 });
      const slice = all.subarray(o, Math.min(all.length, o + Number(len)));
      const headers: Record<string, string> = {};
      if (total !== null) headers['x-nest-size'] = total;
      return new Response(await nbc.sealPiece(mat.key, slice) as BodyInit, { status: 200, headers });
    });

    const content = (n: number, size: number) => pattern(size, n);
    const sealedOf = async (bytes: Uint8Array) => (await rc.nestRestSealObject(mat.rest, sha(bytes), bytes)).sealed;
    const at = async (bytes: Uint8Array) => rc.nestRestAddress(mat.rest, sha(bytes));
    const shown = async (b: Blob | Uint8Array | null) => {
      if (b === null) return null;
      const u = b instanceof Blob ? new Uint8Array(await b.arrayBuffer()) : b;
      return { length: u.length, hash: sha(u).slice(0, 16), type: b instanceof Blob ? b.type : undefined };
    };

    const downloads = [];
    const dl = async (name: string, bytes: Uint8Array, lay: () => Promise<void>, opts: { noRest?: boolean; mime?: string } = {}) => {
      held = new Map(); names.clear(); calls.length = 0;
      names.set(await at(bytes), 'addr'); names.set(sha(bytes), 'plain');
      await lay();
      const m = opts.noRest ? { ...mat, rest: null } : mat;
      const r = await pc.downloadFromNest(NEST, m as never, sha(bytes), { mime: opts.mime });
      downloads.push({ name, ret: await shown(r), want: sha(bytes).slice(0, 16), calls: [...calls] });
    };
    const big = content(1, Math.floor(2.5 * MIB));
    await dl('sealed, three pieces', big, async () => { held.set(await at(big), { bytes: await sealedOf(big) }); }, { mime: 'image/jpeg' });
    await dl('sealed, a piece changed', big, async () => { held.set(await at(big), { bytes: await sealedOf(big), flip: MIB + 40 }); });
    await dl('sealed, cut short', big, async () => { held.set(await at(big), { bytes: await sealedOf(big), cut: MIB + 100 }); });
    const other = content(2, 4000);
    const small = content(3, 4000);
    await dl('sealed, another content\'s bytes', small, async () => { held.set(await at(small), { bytes: await sealedOf(other) }); });
    await dl('sealed, no size said', small, async () => { held.set(await at(small), { bytes: await sealedOf(small), size: null }); });
    await dl('sealed, size not a number', small, async () => { held.set(await at(small), { bytes: await sealedOf(small), size: 'viel' }); });
    await dl('sealed, size negative', small, async () => { held.set(await at(small), { bytes: await sealedOf(small), size: '-1' }); });
    await dl('Nest fails', small, async () => { held.set(await at(small), { bytes: small, status: 500 }); });
    await dl('not sealed, plain from before', small, async () => { held.set(sha(small), { bytes: small }); });
    await dl('no rest key: plain from before', small, async () => { held.set(sha(small), { bytes: small }); }, { noRest: true });
    await dl('plain, a Nest from before 2916b', small, async () => { held.set(sha(small), { bytes: small, legacyWhole: true }); }, { noRest: true });
    await dl('plain, another content', small, async () => { held.set(sha(small), { bytes: other }); }, { noRest: true });
    await dl('plain, nothing there', small, async () => {}, { noRest: true });
    await dl('plain, an empty piece before the end', small, async () => { held.set(sha(small), { bytes: small, size: '999999' }); }, { noRest: true });
    await dl('plain, no size said', small, async () => { held.set(sha(small), { bytes: small, size: 'x' }); }, { noRest: true });

    const ranges = [];
    const rg = async (name: string, bytes: Uint8Array, offset: number, length: number, lay: () => Promise<void>, opts: { noRest?: boolean; plainSize?: number } = {}) => {
      held = new Map(); names.clear(); calls.length = 0;
      names.set(await at(bytes), 'addr'); names.set(sha(bytes), 'plain');
      await lay();
      const m = opts.noRest ? { ...mat, rest: null } : mat;
      const r = await pc.readNestRange(NEST, m as never, sha(bytes), offset, length, { plainSize: opts.plainSize });
      const want = Number.isSafeInteger(offset) && offset >= 0 && Number.isSafeInteger(length) && length >= 0 ? sha(bytes.subarray(offset, offset + length)).slice(0, 16) : null;
      ranges.push({ name, offset, length, ret: await shown(r), want, calls: [...calls] });
    };
    const sealedBig = async () => { held.set(await at(big), { bytes: await sealedOf(big) }); };
    await rg('across a piece boundary', big, MIB - 10, 30, sealedBig);
    await rg('with the size known', big, 5, 10, sealedBig, { plainSize: big.length });
    await rg('in the last piece, past its end', big, big.length - 5, 50, sealedBig);
    await rg('length 0', big, 5, 0, sealedBig);
    await rg('past the end', big, big.length, 10, sealedBig);
    for (const [o, l] of [[-1, 5], [1.5, 5], [5, -2], [5, Number.NaN], [2 ** 60, 1]] as Array<[number, number]>) await rg(`no range (${o}, ${l})`, big, o, l, sealedBig);
    await rg('a piece changed', big, MIB - 10, 30, async () => { held.set(await at(big), { bytes: await sealedOf(big), flip: MIB + 40 }); });
    await rg('not sealed: plain from before', small, 100, 50, async () => { held.set(sha(small), { bytes: small }); });
    await rg('no rest key: plain from before', small, 100, 50, async () => { held.set(sha(small), { bytes: small }); }, { noRest: true });
    await rg('plain, past the end (416)', small, 3990, 50, async () => { held.set(sha(small), { bytes: small, legacyWhole: false, size: '999999' }); }, { noRest: true });
    await rg('plain, an empty piece', small, 3990, 50, async () => { held.set(sha(small), { bytes: small, size: '999999' }); }, { noRest: true });
    await rg('plain, Nest fails', small, 100, 50, async () => { held.set(sha(small), { bytes: small, status: 500 }); }, { noRest: true });
    return { about: 'the Nest piece readers (5200q, card 10): whole contents and ranges read from a stand-in Nest, sealed and plain', downloads, ranges };
  } finally {
    globalThis.fetch = realFetch;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  if (!doc.downloads.some((d) => d.ret && d.ret.hash === d.want)) problems.push('nest-piece-readers: no content was read');
  if (doc.downloads.some((d) => d.ret && d.ret.hash !== d.want)) problems.push('nest-piece-readers: a wrong content was taken');
  if (!doc.ranges.some((r) => r.ret && r.ret.length > 0 && r.ret.hash === r.want)) problems.push('nest-piece-readers: no range was read');
  return problems;
}
