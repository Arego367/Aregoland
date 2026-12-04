/**
 * Argon2id and BLAKE2b (5356b): what the core's own build gives on the web
 * — the cards module as WebAssembly (`core/src/wasm_kdf.rs` over
 * `core/src/crypto/argon2.rs` and `blake2b.rs`) — so the native core proves
 * it gives the same bytes (`core/tests/vectors_kdf.rs`):
 *
 *   * BLAKE2b: RFC 7693's „abc", unkeyed and keyed, output lengths 1–64,
 *     inputs around the 128-byte block edge;
 *   * Argon2id raw: RFC 9106 §5.3, small sets over lanes, passes and tag
 *     lengths (H' beyond 64 bytes), and the C reference's rows at our two
 *     sets (`core/src/crypto/argon2id_vectors.json`, 5356c);
 *   * records: two fresh records (their salt from the seeded stream) and what
 *     they derive; hostile records and the answers that refuse them.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { installEnv } from './env';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE = path.join(HERE, '../../../core/src/crypto/argon2id_vectors.json');

const hex = (b: Uint8Array) => Buffer.from(b).toString('hex');
const unhex = (h: string) => new Uint8Array(Buffer.from(h, 'hex'));
const pattern = (n: number, salt: number) => Uint8Array.from({ length: n }, (_, i) => (i * 31 + salt) % 251);

interface Fixture { set: string; passwordHex: string; saltHex: string; secretHex: string; adHex: string; m: number; t: number; p: number; tagLen: number; tagHex: string }

export async function build() {
  const env = installEnv('argon2-5356b');
  try {
    const core = await import('../../../src/app/lib/core/cards-core').then((m) => m.loadCardsModule());
    const refusal = (f: () => unknown): string => {
      try {
        f();
        return 'no refusal';
      } catch (e) {
        return String((e as { message?: unknown }).message ?? e);
      }
    };

    const blake2b: Array<{ outLen: number; keyHex: string; dataHex: string; outHex: string }> = [];
    const b2 = (outLen: number, key: Uint8Array, data: Uint8Array) =>
      blake2b.push({ outLen, keyHex: hex(key), dataHex: hex(data), outHex: hex(core.blake2b_hash(outLen, key, data)) });
    b2(64, new Uint8Array(0), new TextEncoder().encode('abc'));
    for (const n of [0, 1, 127, 128, 129, 256, 300]) {
      for (const k of [0, 16, 64]) {
        for (const out of [1, 32, 64]) b2(out, pattern(k, 7), pattern(n, n % 251));
      }
    }

    const raw: Array<Fixture & { from: string }> = [];
    const run = (from: string, set: string, password: Uint8Array, salt: Uint8Array, secret: Uint8Array, ad: Uint8Array, m: number, t: number, p: number, tagLen: number) =>
      raw.push({
        from, set, passwordHex: hex(password), saltHex: hex(salt), secretHex: hex(secret), adHex: hex(ad), m, t, p, tagLen,
        tagHex: hex(core.argon2id_raw(password, salt, secret, ad, m, t, p, tagLen)),
      });
    const fixtures = (JSON.parse(readFileSync(FIXTURE, 'utf-8')) as { vectors: Fixture[] }).vectors;
    for (const f of fixtures) run('fixture', f.set, unhex(f.passwordHex), unhex(f.saltHex), unhex(f.secretHex), unhex(f.adHex), f.m, f.t, f.p, f.tagLen);
    const none = new Uint8Array(0);
    const small: Array<[number, number, number, number]> = [
      [8, 1, 1, 32], [16, 2, 2, 4], [64, 1, 8, 64], [64, 3, 2, 65], [100, 2, 3, 100], [256, 1, 1, 1024], [513, 2, 4, 48], [1024, 1, 4, 32],
    ];
    for (const [m, t, p, len] of small) run('own', `m${m}-t${t}-p${p}-l${len}`, pattern(20, m), pattern(16, t), pattern(m % 9, p), pattern(len % 13, 3), m, t, p, len);
    run('own', 'empty-password', none, pattern(8, 1), none, none, 32, 1, 1, 32);

    const records: Array<{ record: string; inputHex: string; len: number; outHex: string }> = [];
    for (const set of ['default', 'fallback'] as const) {
      const record = core.argon2id_record(set);
      const input = new TextEncoder().encode(`Haus Apfel Wolke Brücke Sonne Garten Licht ${set}`);
      records.push({ record, inputHex: hex(input), len: 32, outHex: hex(core.argon2id_derive(record, input, 32)) });
    }

    const base = JSON.parse(records[0].record) as Record<string, unknown>;
    const hostile: Array<{ record: string; refusal: string }> = [];
    const variants: Array<Record<string, unknown>> = [
      { alg: 'argon2i' }, { v: 16 }, { m: 8 }, { m: 65535 }, { t: 1 }, { p: 1 }, { m: 32768, t: 3 },
      { salt: '' }, { salt: 'BwcHBwcHBwc' }, { salt: 'not base64!' }, { m: -1 }, { salt: undefined },
    ];
    for (const v of variants) {
      const record = JSON.stringify({ ...base, ...v });
      hostile.push({ record, refusal: refusal(() => core.argon2id_derive(record, new Uint8Array([1]), 32)) });
    }
    const rawRefusals = [
      { what: 'salt of 7 bytes', refusal: refusal(() => core.argon2id_raw(none, pattern(7, 1), none, none, 32, 3, 4, 32)) },
      { what: 'tag of 3 bytes', refusal: refusal(() => core.argon2id_raw(none, pattern(8, 1), none, none, 32, 3, 4, 3)) },
      { what: 'memory below 8p', refusal: refusal(() => core.argon2id_raw(none, pattern(8, 1), none, none, 31, 3, 4, 32)) },
      { what: 'no pass', refusal: refusal(() => core.argon2id_raw(none, pattern(8, 1), none, none, 32, 0, 4, 32)) },
      { what: 'memory over 1 GiB', refusal: refusal(() => core.argon2id_raw(none, pattern(8, 1), none, none, (1 << 20) + 1, 1, 1, 32)) },
      { what: 'unknown set name', refusal: refusal(() => core.argon2id_record('strong')) },
      { what: 'blake2b output 65', refusal: refusal(() => core.blake2b_hash(65, none, none)) },
      { what: 'blake2b key 65', refusal: refusal(() => core.blake2b_hash(32, pattern(65, 1), none)) },
    ];

    return {
      note: 'Argon2id (RFC 9106) and BLAKE2b (RFC 7693), our own build in the core (5356b), as the web runs it (the cards module, core/src/wasm_kdf.rs). The native core must give the same bytes and refuse the same records (core/tests/vectors_kdf.rs). Fixture rows come from core/src/crypto/argon2id_vectors.json (RFC 9106 §5.3 and the C reference at our sets, 5356c). pattern(n, s): byte i = (i*31 + s) mod 251. Records carry {alg, v, m, t, p, salt}.',
      sources: ['core/src/crypto/argon2.rs', 'core/src/crypto/blake2b.rs', 'core/src/wasm_kdf.rs', 'src/app/lib/crypto/argon2.ts'],
      blake2b,
      raw,
      records,
      hostile,
      rawRefusals,
    };
  } finally {
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const fixtures = (JSON.parse(readFileSync(FIXTURE, 'utf-8')) as { vectors: Fixture[] }).vectors;
  for (const f of fixtures) {
    const got = doc.raw.find((r) => r.from === 'fixture' && r.set === f.set && r.passwordHex === f.passwordHex && r.saltHex === f.saltHex && r.tagLen === f.tagLen);
    if (!got || got.tagHex !== f.tagHex) problems.push(`argon2: the web does not give the fixture's tag for ${f.set} (${f.tagLen} bytes)`);
  }
  if (doc.blake2b[0]?.outHex !== 'ba80a53f981c4d0d6a2797b69f12f6e94c212f14685ac4b74b12bb6fdbffa2d17d87c5392aab792dc252d5de4533cc9518d38aa8dbf1925ab92386edd4009923') {
    problems.push('argon2: BLAKE2b("abc") is not RFC 7693 Appendix A');
  }
  for (const h of doc.hostile) if (h.refusal === 'no refusal') problems.push(`argon2: hostile record accepted: ${h.record}`);
  for (const r of doc.rawRefusals) if (r.refusal === 'no refusal') problems.push(`argon2: not refused: ${r.what}`);
  for (const r of doc.records) {
    const rec = JSON.parse(r.record) as Record<string, unknown>;
    if (Object.keys(rec).sort().join(',') !== 'alg,m,p,salt,t,v') problems.push(`argon2: record fields ${Object.keys(rec).join(',')}`);
  }
  return problems;
}
