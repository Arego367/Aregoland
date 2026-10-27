/**
 * Large-file streaming vectors (N2, 3835aj, card 10), written by the web
 * app's own `sha256-stream.ts` and `space-download-stream.ts` (its plans,
 * gathered as `streamRules`):
 *
 *   * the SHA-256 that runs along with the pieces: inputs of awkward lengths
 *     (around the 64-byte block and the 56-byte padding edge, and larger), fed
 *     whole, byte by byte and in uneven pieces — always the one value;
 *   * a spent hasher refuses a second value and more bytes;
 *   * how a player's `Range` header is read, which pieces cover a range, what
 *     the service worker's head answer and the native shell's answer carry,
 *     one span's end.
 *
 * Each rule case holds the core call the adapter makes (`call`) and the web's
 * answer as `JSON.stringify` gives it (`ret`). Since 3835aj the rules are the
 * core's (`core/src/cards/cloud/stream.rs`); the committed file is the web
 * app's behaviour from before (`core/tests/vectors_large_stream.rs`).
 */
import { installEnv } from './env';

const MiB = 1024 * 1024;
/** Deterministic bytes: i * 31 + 7 over 251 (no zero runs, every value). */
const bytesOf = (n: number) => Uint8Array.from({ length: n }, (_, i) => (i * 31 + 7) % 251);

export async function build() {
  const env = installEnv('large-stream-vectors-3835');
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards();
    const { Sha256Stream } = await import('../../../src/app/lib/sha256-stream');
    const { streamRules: R } = await import('../../../src/app/lib/space-download-stream');
    const J = (v: unknown) => (v === undefined ? null : JSON.stringify(v));

    // ── the running hash ──
    const hashes: Array<{ length: number; pieces: number[]; hex: string; bytesRead: number }> = [];
    const feed = (length: number, pieces: number[]) => {
      const bytes = bytesOf(length);
      const s = new Sha256Stream();
      let off = 0;
      for (const p of pieces) { s.update(bytes.subarray(off, off + p)); off += p; }
      if (off < length) s.update(bytes.subarray(off));
      const bytesRead = s.bytesRead;
      hashes.push({ length, pieces, hex: s.digestHex(), bytesRead });
    };
    for (const length of [0, 1, 3, 55, 56, 57, 63, 64, 65, 119, 120, 128, 1000]) {
      feed(length, []);
      if (length > 0 && length <= 128) feed(length, Array.from({ length }, () => 1));
      if (length >= 64) feed(length, [3, 61, 1, 63, 64]);
    }
    feed(300_000, [70_000, 1, 129_999, 64]);
    feed(MiB + 17, [MiB]);
    const spent = new Sha256Stream();
    spent.update(bytesOf(5));
    const spentHex = spent.digestHex();
    const refused = (f: () => unknown) => { try { f(); return null; } catch (e) { return String((e as Error).message ?? e); } };
    const afterSpent = { second: refused(() => spent.digestHex()), more: refused(() => spent.update(new Uint8Array(1))), hex: spentHex };

    // ── ranges ──
    const cases: Array<{ name: string; call: Record<string, unknown>; ret: string | null }> = [];
    const c = (name: string, call: Record<string, unknown>, ret: unknown) => cases.push({ name, call, ret: J(ret) });
    const headers: Array<string | null> = [
      null, '', 'bytes=0-99', 'bytes=500-', 'bytes=-200', 'bytes=2000-', 'Zeilen=1-2', 'bytes=-0', 'bytes=-', 'bytes=5-3',
      ' bytes=1-2 ', '\tbytes=0-0\n', 'bytes=0-99999', 'bytes=1-2,4-5', 'bytes=00-01', 'bytes=1e3-', 'bytes=-99999', 'bytes=999-', 'bytes=1000-', 'BYTES=0-1',
      'bytes=٣-', 'bytes = 0-1', 'bytes=0-' + '9'.repeat(400),
    ];
    for (const size of [1000, 1, 0]) {
      for (const h of headers) c(`range ${J(h)} of ${size}`, { q: 'range', header: J(h), size }, R.range(h, size));
    }
    const spans: Array<[number, number, number, number]> = [
      [0, 99, 1000, 10_000], [900, 1100, 1000, 10_000], [5000, 5000, 1000, 10_000], [9500, 99_999, 1000, 10_000], [0, 10, 0, 1000], [0, 10, 1000, 0],
      [-5, 3, 4, 10], [7, 2, 4, 10], [0, 9, 4, 10], [8, 9, 4, 10], [0, 8 * MiB - 1, 8 * MiB, 20 * MiB], [8 * MiB - 1, 8 * MiB, 8 * MiB, 20 * MiB],
    ];
    for (const [s, e, ch, z] of spans) c(`chunks ${s}-${e} by ${ch} of ${z}`, { q: 'chunks', start: s, end: e, chunkBytes: ch, size: z }, R.chunks(s, e, ch, z));
    const planHeaders: Array<string | null> = [null, 'bytes=0-', 'bytes=0-99', 'bytes=-1000', 'bytes=999999999-', 'bytes=x'];
    for (const size of [10_000, 64 * MiB, 64 * MiB + 1, 100 * MiB, 0]) {
      for (const h of planHeaders) {
        c(`head plan ${J(h)} of ${size}`, { q: 'headPlan', header: J(h), size }, R.headPlan(h, size));
        c(`native plan ${J(h)} of ${size}`, { q: 'nativePlan', header: J(h), size }, R.nativePlan(h, size));
      }
    }
    for (const [s, e] of [[0, 10], [0, 8 * MiB], [5, 8 * MiB + 10], [100, 50]]) c(`span end ${s}-${e}`, { q: 'spanEnd', start: s, end: e }, R.spanEnd(s, e));

    return {
      about: 'large-file streaming: the running SHA-256 and the player\'s ranges (3835aj, card 10)',
      sources: ['src/app/lib/sha256-stream.ts', 'src/app/lib/space-download-stream.ts'],
      note: 'Hash inputs are byte i = (i * 31 + 7) % 251; `pieces` are the update sizes in order, the rest goes in one last update. `ret` is JSON.stringify of the web\'s answer.',
      hashes, afterSpent, cases,
    };
  } finally {
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const bad: string[] = [];
  const empty = doc.hashes.find((h) => h.length === 0);
  if (empty?.hex !== 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855') bad.push('large-stream: the empty input has the wrong hash');
  if (doc.afterSpent.second === null) bad.push('large-stream: a spent hasher gave a second value');
  const lengths = new Set(doc.hashes.map((h) => h.length));
  for (const l of lengths) if (new Set(doc.hashes.filter((h) => h.length === l).map((h) => h.hex)).size !== 1) bad.push(`large-stream: pieces changed the hash of ${l} bytes`);
  return bad;
}
