/**
 * The sealed recovery copy (5356av): what the core gives on the web (the
 * cards module, `core/src/wasm_kdf.rs` over `core/src/formats/
 * recovery_copy.rs`), replayed by the native core in `core/tests/
 * vectors_recovery_copy.rs`:
 *
 *   * the reference blob made by Python `cryptography` (independent of our
 *     Rust; `core/src/formats/recovery_copy_vectors.json`, part `web`),
 *     sealed to the first key of `recovery-key.json`, opened with its words,
 *     its words cut to 4 letters and its QR text;
 *   * the same for a form-2 blob (16 KiB, 5931d; part `web2`) — form 1
 *     still opens;
 *   * refusals: another key's words, a changed byte, a cut blob, the blob of
 *     another recipient, a blob of another version, a form-2 blob with the
 *     form-1 byte.
 *
 * A fresh seal is random (ephemeral key, iv), so it is only checked here
 * (it opens again and has the one size), not written.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { installEnv } from './env';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

export async function build() {
  const env = installEnv('recovery-copy-5356av');
  try {
    const core = await import('../../../src/app/lib/core/cards-core').then((m) => m.loadCardsModule());
    const fx = JSON.parse(readFileSync(path.join(ROOT, 'core/src/formats/recovery_copy_vectors.json'), 'utf8')) as {
      unit: { blobHex: string };
      web: { words: string[]; record: Record<string, unknown>; publicKey: string; content: string; blob: string };
      web2: { publicKey: string; content: string; blob: string };
    };
    const keys = JSON.parse(readFileSync(path.join(ROOT, 'native/shared/generated/vectors/recovery-key.json'), 'utf8')) as {
      made: Array<{ key: { words: string[]; qr: string; record: Record<string, unknown>; publicKey: string } }>;
    };
    const mine = keys.made[0].key;
    if (mine.publicKey !== fx.web.publicKey || mine.publicKey !== fx.web2.publicKey) throw new Error('recovery-copy: the fixture is sealed to another key than recovery-key.json made[0]');
    const record = JSON.stringify(fx.web.record);
    const refusal = (f: () => unknown): string => {
      try { f(); return 'no refusal'; } catch (e) { return String((e as { message?: unknown }).message ?? e); }
    };
    const opened = [mine.qr, fx.web.words.join(' '), fx.web.words.map((w) => w.slice(0, 4)).join('-')]
      .map((text) => ({ text, record, blob: fx.web.blob, content: core.recovery_copy_open(text, record, fx.web.blob) }));
    opened.push({ text: mine.qr, record, blob: fx.web2.blob, content: core.recovery_copy_open(mine.qr, record, fx.web2.blob) });
    if (opened[3].content !== fx.web2.content) throw new Error('recovery-copy: the form-2 reference opened to another content');
    const b2 = fx.web2.blob;
    const b = fx.web.blob;
    const flip = (s: string, i: number) => s.slice(0, i) + (s[i] === 'A' ? 'B' : 'A') + s.slice(i + 1);
    const hexToB64u = (h: string) => Buffer.from(h, 'hex').toString('base64url');
    const other = keys.made[1].key;
    const refused = [
      { text: other.qr, record: JSON.stringify(other.record), blob: b },
      { text: mine.qr, record, blob: flip(b, 200) },
      { text: mine.qr, record, blob: flip(b, b.length - 3) },
      { text: mine.qr, record, blob: b.slice(0, b.length - 8) },
      { text: mine.qr, record, blob: hexToB64u(fx.unit.blobHex) },
      { text: mine.qr, record, blob: 'Ag' + b.slice(2) },
      { text: mine.qr, record, blob: 'AQ' + b2.slice(2) },
    ].map((r) => ({ ...r, refusal: refusal(() => core.recovery_copy_open(r.text, r.record, r.blob)) }));
    // A fresh seal: random, so checked, not written.
    const fresh = core.recovery_copy_seal(mine.publicKey, '{"v":1}');
    const freshOk = core.recovery_copy_open(mine.qr, record, fresh) === '{"v":1}'
      && Buffer.from(fresh, 'base64url').length === Buffer.from(b2, 'base64url').length;
    if (!freshOk) throw new Error('recovery-copy: a fresh seal does not open again or has another size');
    return {
      note: 'Sealed recovery copy (5356av; form 2 = version byte 0x02 and pad to 16384, 5931d; form 1 still opens): blob = 0x01 | ephemeral P-256 (65) | iv (12) | AES-256-GCM over u32be length | content | zero pad to 4096, key = HKDF-SHA-256(ECDH, salt eph|recipient, info "aregoland/recovery-copy/v1"). The reference blobs (form 1 and form 2) were made by Python cryptography; the web opens it with the key of recovery-key.json made[0], the native core must give the same content and refuse the same blobs with the same words.',
      sources: ['core/src/formats/recovery_copy.rs', 'core/src/formats/recovery_copy_vectors.json', 'core/src/wasm_kdf.rs', 'src/app/lib/crypto/recovery-key.ts'],
      opened,
      refused,
    };
  } finally {
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  for (const o of doc.opened) if (!o.content.includes('"account_secret"')) problems.push(`recovery-copy: "${o.text}" opened to ${o.content.slice(0, 40)}`);
  for (const r of doc.refused) if (r.refusal === 'no refusal') problems.push(`recovery-copy: not refused (${r.blob.slice(0, 12)}…)`);
  return problems;
}
