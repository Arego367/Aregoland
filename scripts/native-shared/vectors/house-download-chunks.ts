/**
 * House cloud, slice e (N2, 4015e; card 6 part 8e): the pieces of a download
 * entry, written by the web app's own functions in `space-download-chunks.ts`
 * (1215a) — when an entry is cut into pieces (an open one only above 1 GiB, so
 * its public link stays one object; a bound one from its first full piece),
 * how many pieces and where each lies, the room they take, the 48-byte head of
 * a piece (`SDC1`, number, count, length, SHA-256 of its plain bytes) and the
 * checks on reading one back (too small, wrong magic, number, count, the
 * length the record demands, the length after opening, the checksum).
 *
 * Every case names its function (`fn`), its arguments (`args`, each JSON text;
 * bytes as base64) and its answer (`ret`, JSON text — a built piece as base64 —
 * or `throws <name>: <message>`). A read case also carries what opening the
 * piece's body gave (`opened`: its length and SHA-256 in hex, or `error`) — the
 * AES of a bound piece and the hashing stay on the web.
 *
 * Since 4015e these functions are adapters over the core
 * (`core/src/cards/house/download_chunks.rs`), so writing this file runs the
 * core — the committed file is the web app's behaviour from before the switch
 * (`core/tests/vectors_house_download_chunks.rs`). The range rules of the
 * stream are card 10's (`large-stream.json`, 3835aj).
 */
import { installEnv } from './env';

const J = (v: unknown) => (v === undefined ? null : JSON.stringify(v));
const b64 = (u: Uint8Array) => Buffer.from(u).toString('base64');
const hex = (u: Uint8Array) => Buffer.from(u).toString('hex');

export async function build() {
  const env = installEnv('house-download-chunks-4015e');
  try {
    const ch = await import('../../../src/app/lib/space-download-chunks');
    const { decryptFolderKeyBytes } = await import('../../../src/app/lib/space-cloud-folder-key');
    const cases: Array<Record<string, unknown>> = [];
    const answer = async (run: () => unknown): Promise<string | null> => {
      try {
        const v = await run();
        if (v instanceof Blob) return J(b64(new Uint8Array(await v.arrayBuffer())));
        if (v instanceof Uint8Array) return J(b64(v));
        return J(v);
      } catch (e) {
        return `throws ${(e as Error).name}: ${(e as Error).message}`;
      }
    };
    const add = async (name: string, fn: string, args: Record<string, unknown>, run: () => unknown, extra: Record<string, unknown> = {}) => {
      const argText = Object.fromEntries(Object.entries(args).filter(([, v]) => v !== undefined).map(([k, v]) => [k, JSON.stringify(v)]));
      cases.push({ name, fn, args: argText, ret: await answer(run), ...extra });
    };

    // ── the plan ──
    const MiB = 1024 * 1024;
    for (const access of ['open', 'bound', 'other']) {
      for (const size of [0, 1, 8 * MiB - 1, 8 * MiB, 8 * MiB + 1, 256 * MiB, 1024 * MiB, 1024 * MiB + 1, 5 * 1024 * MiB, -5, 1.5, Number.MAX_SAFE_INTEGER]) {
        await add(`plan ${access} ${size}`, 'chunkBytesFor', { access, sizeBytes: size }, () => ch.chunkBytesFor(access as never, size));
      }
    }
    for (const [size, cb] of [[0, 8], [1, 8], [8, 8], [9, 8], [20, 8], [10, 0], [10, -1], [10, 3.5], [1e15, 8 * MiB]] as Array<[number, number]>) {
      await add(`count ${size}/${cb}`, 'chunkCountFor', { sizeBytes: size, chunkBytes: cb }, () => ch.chunkCountFor(size, cb));
      await add(`stored ${size}/${cb}`, 'storedSizeFor', { sizeBytes: size, chunkBytes: cb }, () => ch.storedSizeFor(size, cb));
    }
    for (const [base, i] of [['space-downloads/s/e', 0], ['k', 12], ['', 3], ['a.b', 1.5], ['ä/ü', -1]] as Array<[string, number]>) {
      await add(`key ${base} ${i}`, 'chunkStorageKey', { baseKey: base, index: i }, () => ch.chunkStorageKey(base, i));
    }
    for (const n of ['DOWNLOAD_CHUNK_BYTES', 'OPEN_SINGLE_MAX_BYTES', 'OPEN_SINGLE_WARN_BYTES', 'CHUNK_HEADER_BYTES', 'CHUNK_OVERHEAD_BYTES'] as const) {
      // 5201i: the web's constants are the core's `downloadLimits` now (same values).
      const field = { DOWNLOAD_CHUNK_BYTES: 'chunkBytes', OPEN_SINGLE_MAX_BYTES: 'openSingleMaxBytes', OPEN_SINGLE_WARN_BYTES: 'openSingleWarnBytes', CHUNK_HEADER_BYTES: 'chunkHeaderBytes', CHUNK_OVERHEAD_BYTES: 'chunkOverheadBytes' } as const;
      await add(`constant ${n}`, 'constant', { name: n }, () => (ch as unknown as Record<string, number>)[n] ?? ch.downloadLimits()[field[n]]);
    }

    // ── building pieces ──
    const KEY = { keyId: 'key-1', keyBytes: new Uint8Array(Array.from({ length: 32 }, (_, i) => i + 3)) };
    const keyArg = { keyId: KEY.keyId, keyB64: b64(KEY.keyBytes) };
    const plains: Array<[string, Uint8Array]> = [
      ['empty', new Uint8Array(0)], ['three bytes', new Uint8Array([1, 2, 3])],
      ['a kilobyte', new Uint8Array(Array.from({ length: 1024 }, (_, i) => (i * 7) & 0xff))],
    ];
    const built: Record<string, Uint8Array> = {};
    for (const [label, plain] of plains) {
      for (const [index, count] of [[0, 1], [2, 5], [4294967295, 4294967295], [-1, 1], [1.5, 2]]) {
        for (const bound of [false, true]) {
          const name = `build ${label} ${index}/${count} ${bound ? 'bound' : 'open'}`;
          await add(name, 'buildChunkFrame', { index, count, plainB64: b64(plain), entryKey: bound ? keyArg : null },
            async () => {
              const blob = await ch.buildChunkFrame({ index, count, plain, entryKey: bound ? KEY : null });
              const bytes = new Uint8Array(await blob.arrayBuffer());
              built[name] = bytes;
              return blob;
            }, { plainSha: hex(new Uint8Array(await crypto.subtle.digest('SHA-256', plain as BufferSource))) });
        }
      }
    }

    // ── reading pieces back ──
    const opened = async (frame: Uint8Array, bound: boolean) => {
      if (frame.length < 48) return { error: 'too small to open' };
      const body = frame.subarray(48);
      try {
        const plain = bound ? new Uint8Array(await decryptFolderKeyBytes(KEY, body, frame.subarray(0, 48))) : body;
        return { length: plain.length, sha: hex(new Uint8Array(await crypto.subtle.digest('SHA-256', plain as BufferSource))) };
      } catch (e) {
        return { error: (e as Error).name };
      }
    };
    const read = async (name: string, frame: Uint8Array, index: number, count: number, bound: boolean, expectedLength?: number) => {
      await add(`read ${name}`, 'readChunkFrame', { frameB64: b64(frame), index, count, entryKey: bound ? keyArg : null, expectedLength },
        () => ch.readChunkFrame({ frame, index, count, entryKey: bound ? KEY : null, expectedLength }), { opened: await opened(frame, bound) });
    };
    for (const bound of [false, true]) {
      const kind = bound ? 'bound' : 'open';
      const good = built[`build a kilobyte 2/5 ${kind}`];
      const empty = built[`build empty 0/1 ${kind}`];
      await read(`${kind}: the piece`, good, 2, 5, bound, 1024);
      await read(`${kind}: no length demanded`, good, 2, 5, bound);
      await read(`${kind}: an empty piece`, empty, 0, 1, bound, 0);
      await read(`${kind}: another number`, good, 3, 5, bound, 1024);
      await read(`${kind}: another count`, good, 2, 6, bound, 1024);
      await read(`${kind}: a shorter length demanded`, good, 2, 5, bound, 1000);
      await read(`${kind}: too small`, good.subarray(0, 47), 2, 5, bound);
      const magic = good.slice(); magic[0] = 0x54;
      await read(`${kind}: bad magic`, magic, 2, 5, bound, 1024);
      const lenHead = good.slice(); lenHead[15] = 0x01; // the head claims 1025 bytes
      await read(`${kind}: the head claims another length`, lenHead, 2, 5, bound);
      const hashBad = good.slice(); hashBad[20] ^= 0xff;
      await read(`${kind}: the checksum changed`, hashBad, 2, 5, bound, 1024);
      const bodyBad = good.slice(); bodyBad[good.length - 1] ^= 0xff;
      await read(`${kind}: a body byte changed`, bodyBad, 2, 5, bound, 1024);
      const cut = good.subarray(0, good.length - 10);
      await read(`${kind}: the body cut short`, cut, 2, 5, bound, 1024);
      await read(`${kind}: read as the other kind`, good, 2, 5, !bound, 1024);
      await read(`${kind}: a fractional number`, good, 2.5, 5, bound);
    }
    return {
      note: 'Card 6 house cloud, slice e (4015e): every case is one web function of space-download-chunks.ts with its arguments (args, each JSON text; bytes as base64) and its answer (ret, JSON text or "throws <name>: <message>"); built pieces as base64 with their plain bytes\' SHA-256 (plainSha), read cases with what opening the body gave (opened).',
      cases,
    };
  } finally {
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const cases = doc.cases as Array<{ fn: string; ret: string | null }>;
  for (const reason of ['too_small', 'bad_magic', 'wrong_index', 'wrong_count', 'wrong_length', 'hash_mismatch']) {
    if (!cases.some((c) => c.fn === 'readChunkFrame' && (c.ret ?? '').includes(`space_download_chunk_${reason}`))) problems.push(`house-download-chunks: no read refused for ${reason}`);
  }
  if (!cases.some((c) => c.fn === 'readChunkFrame' && !(c.ret ?? '').startsWith('throws'))) problems.push('house-download-chunks: no piece read back');
  if (cases.length < 100) problems.push(`house-download-chunks: only ${cases.length} cases`);
  return problems;
}
