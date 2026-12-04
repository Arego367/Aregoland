/**
 * The recovery key v:2 (5356n): what the core gives on the web (the cards
 * module, `core/src/wasm_kdf.rs` over `core/src/formats/recovery_key.rs`),
 * replayed by the native core in `core/tests/vectors_recovery_key.rs`:
 *
 *   * two new keys (their words and salt from the seeded stream): words, QR
 *     text, record, public key, fingerprint v:2;
 *   * the same keys opened again from the QR text, the words, the words cut
 *     to 4 letters in capitals with list numbers, and the QR text lowercase;
 *   * refusals: 6 or 8 words, an unknown word, a misread QR text, a QR text
 *     of another version, a weakened record.
 */
import { installEnv } from './env';

export async function build() {
  const env = installEnv('recovery-key-5356n');
  try {
    const core = await import('../../../src/app/lib/core/cards-core').then((m) => m.loadCardsModule());
    const refusal = (f: () => unknown): string => {
      try { f(); return 'no refusal'; } catch (e) { return String((e as { message?: unknown }).message ?? e); }
    };
    const made: Array<{ set: string; key: Record<string, unknown> }> = [];
    for (const set of ['default', 'fallback']) made.push({ set, key: JSON.parse(core.recovery_key_new(set)) as Record<string, unknown> });
    const opened: Array<{ text: string; record: string; answer: string }> = [];
    for (const { key } of made) {
      const words = key.words as string[];
      const record = JSON.stringify(key.record);
      const texts = [
        key.qr as string,
        (key.qr as string).toLowerCase(),
        words.join(' '),
        words.map((w, i) => `${i + 1}. ${(w.length >= 4 ? w.slice(0, 4) : w).toUpperCase()}`).join('\n'),
      ];
      for (const text of texts) opened.push({ text, record, answer: core.recovery_key_open(text, record) });
    }
    const k = made[1].key;
    const words = k.words as string[];
    const qr = k.qr as string;
    const record = JSON.stringify(k.record);
    const flip = (s: string, i: number) => s.slice(0, i) + (s[i] === 'A' ? 'B' : 'A') + s.slice(i + 1);
    const refused = [
      words.slice(0, 6).join(' '),
      [...words, words[0]].join(' '),
      ['xqzw', ...words.slice(1)].join(' '),
      flip(qr, 10),
      qr.replace('ARK1', 'ARK2'),
      qr.slice(0, 23),
    ].map((text) => ({ text, record, refusal: refusal(() => core.recovery_key_open(text, record)) }));
    const weak = JSON.stringify({ ...(k.record as object), m: 8, t: 1, p: 1 });
    refused.push({ text: qr, record: weak, refusal: refusal(() => core.recovery_key_open(qr, weak)) });
    return {
      note: 'Recovery key v:2 (5356n): 7 words from core/src/formats/recovery_words_de.txt, QR text ARK1 + base32(packed 10 bytes + 2-byte checksum), key pair through Argon2id under the record, fingerprint v:2 = SHA-256("aregoland/recovery-pub/v1" + public key raw). Written by the cards module on the web; the native core must open every text to the same public key and refuse the same texts with the same words.',
      sources: ['core/src/formats/recovery_key.rs', 'core/src/wasm_kdf.rs', 'src/app/lib/crypto/recovery-key.ts'],
      made,
      opened,
      refused,
    };
  } finally {
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  for (const m of doc.made) {
    const words = m.key.words as string[];
    if (words.length !== 7) problems.push(`recovery-key: ${words.length} words`);
    if (!/^ARK1[A-Z2-7]{20}$/.test(m.key.qr as string)) problems.push(`recovery-key: QR text ${String(m.key.qr)}`);
    for (const o of doc.opened.filter((x) => x.record === JSON.stringify(m.key.record))) {
      const a = JSON.parse(o.answer) as { publicKey: string; fingerprint: string };
      if (a.publicKey !== m.key.publicKey || a.fingerprint !== m.key.fingerprint) problems.push(`recovery-key: "${o.text}" opens another key`);
    }
  }
  for (const r of doc.refused) if (r.refusal === 'no refusal') problems.push(`recovery-key: not refused: ${r.text}`);
  return problems;
}
