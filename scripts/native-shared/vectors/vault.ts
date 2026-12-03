/**
 * Vault vectors: the device vault over `localStorage` (`0 App Module.md` 0.88),
 * its own primitives (`vault/sync-crypto.ts` — a TypeScript ChaCha20-Poly1305,
 * HKDF and HMAC the app carries itself), the dense string encoding, the header
 * MAC, and the password vault's device feed (`13 Passwords Module.md` 13.8).
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import {
  chacha20Poly1305Open, chacha20Poly1305Seal, hkdfSha256, hmacSha256, sha256,
} from '../../../src/app/lib/vault/sync-crypto';
import { bytesToDense, denseToBytes } from '../../../src/app/lib/vault/dense';
import { decryptStringFromSender } from '../../../src/app/lib/cross-owner-crypto';
import { headerMacValid, signHeader, vaultSubkey, type VaultKeyLabel } from '../../../src/app/lib/vault/header';
import {
  deriveVaultChannelId, deriveVaultKeyBytes, sealSnapshot, type VaultSnapshot,
} from '../../../src/app/lib/passwords/vault-material';
// 4460ab: what the vault device reads lives in the extension (it carries no core).
import { keyFromText, openSnapshot, parseVaultFrame } from '../../../extension/src/vault-frames';
import { b64, hex, installEnv, pattern, unhex, utf8 } from './env';

const SEED = 'vault';
const LABELS: VaultKeyLabel[] = ['local-value', 'local-name', 'header', 'idb', 'idb-index'];
const LOCAL_VAULT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../../../src/app/lib/vault/local-vault.ts');

/**
 * The values written through the vault: plain ASCII, other scripts, an empty one, a lone surrogate (UTF-16 flag),
 * and one whose sealed bytes lie in three parts under a head (5393/5394).
 */
const LOCAL_VALUES: Array<{ name: string; value: string }> = [
  { name: 'aregoland_example_ascii', value: '{"hello":"world","n":1}' },
  { name: 'aregoland_example_unicode', value: 'Grüße · مرحبا · 😀' },
  { name: 'aregoland_example_empty', value: '' },
  { name: 'aregoland_example_lone_surrogate', value: 'a\uD800b' },
  { name: 'aregoland_example_long', value: 'lang '.repeat(400) },
];

const utf16hex = (s: string): string => {
  const out = Buffer.alloc(s.length * 2);
  for (let i = 0; i < s.length; i++) out.writeUInt16LE(s.charCodeAt(i), i * 2);
  return out.toString('hex');
};
const fromUtf16hex = (h: string): string => {
  const b = Buffer.from(h, 'hex');
  let s = '';
  for (let i = 0; i < b.length; i += 2) s += String.fromCharCode(b.readUInt16LE(i));
  return s;
};

function primitives() {
  const key = pattern(32, 1);
  const nonce = pattern(12, 2);
  const aad = utf8('aregoland vector aad');
  const seal = [
    { plaintext: new Uint8Array(0), aad: new Uint8Array(0) },
    { plaintext: utf8('vault entry'), aad },
    { plaintext: pattern(300, 3), aad },
  ].map(({ plaintext, aad: a }) => ({
    key: hex(key), nonce: hex(nonce), aad: hex(a), plaintext: hex(plaintext),
    sealed: hex(chacha20Poly1305Seal(key, nonce, plaintext, a)),
  }));
  return {
    sha256: [
      { input: '', digest: hex(sha256(new Uint8Array(0))) },
      { input: hex(utf8('abc')), digest: hex(sha256(utf8('abc'))) },
      { input: hex(pattern(200, 4)), digest: hex(sha256(pattern(200, 4))) },
    ],
    hmacSha256: [{ key: hex(pattern(40, 5)), message: hex(utf8('message')), mac: hex(hmacSha256(pattern(40, 5), utf8('message'))) }],
    hkdfSha256: [{ ikm: hex(pattern(32, 6)), salt: hex(utf8('salt')), info: hex(utf8('info')), length: 42, okm: hex(hkdfSha256(pattern(32, 6), utf8('salt'), utf8('info'), 42)) }],
    chacha20Poly1305: seal,
  };
}

function dense() {
  return [0, 1, 2, 14, 15, 16, 31].map((n) => {
    const bytes = pattern(n, 7);
    const text = n === 0 ? null : bytesToDense(bytes);
    return { bytes: hex(bytes), denseUtf16le: text === null ? null : utf16hex(text) };
  });
}

function header() {
  const dek = pattern(32, 8);
  const subkeys = Object.fromEntries(LABELS.map((l) => [l, hex(vaultSubkey(dek, l))]));
  const signed = signHeader(dek, {
    v: 1, id: '00112233445566778899aabbccddeeff', created: 1792584000000,
    slots: [{ kind: 'none', dek: b64(dek) }], migrated: { local: true, idb: { 'aregoland-b': true, 'aregoland-a': true } },
  });
  // As a string: the MAC covers JSON.stringify of the slots, so key order matters.
  return { dek: hex(dek), subkeys, headerJson: JSON.stringify(signed) };
}

/** Open a fresh vault in the stand-in browser and write the values through it. */
async function localStore() {
  const env = installEnv(`${SEED}|local`);
  try {
    const proto = env.StorageClass.prototype as unknown as Storage;
    const rawGet = proto.getItem, rawKey = proto.key;
    const rawLength = Object.getOwnPropertyDescriptor(proto, 'length')!.get!;
    const mod = await import(`${pathToFileURL(LOCAL_VAULT).href}?write`) as typeof import('../../../src/app/lib/vault/local-vault');
    const result = await mod.openDeviceVault();
    if (result.state !== 'open') throw new Error(`vectors: vault did not open (${JSON.stringify(result)})`);
    for (const { name, value } of LOCAL_VALUES) localStorage.setItem(name, value);
    const raw: Record<string, string> = {};
    const n = rawLength.call(env.storage) as number;
    for (let i = 0; i < n; i++) {
      const k = rawKey.call(env.storage, i)!;
      raw[k] = rawGet.call(env.storage, k)!;
    }
    const headerText = raw.aregoland_vault;
    const header = JSON.parse(headerText);
    const dek = header.slots[0].dek as string;
    const entries = Object.keys(raw).filter((k) => k !== 'aregoland_vault').sort().map((k) => ({
      storedKeyUtf16le: utf16hex(k),
      storedValueUtf16le: utf16hex(raw[k]),
      storedValueBytes: hex(denseToBytes(raw[k])!),
    }));
    return {
      note: 'A vault created by openDeviceVault() with the `none` slot (no hardware provider in the writer), then the values written through localStorage.setItem. Stored names and values are dense strings (U+0800-based, 15 bits per char) given as UTF-16LE hex; storedValueBytes = format(1) | flags(1) | nonce(12) | ChaCha20-Poly1305(sealed, tag at end). AAD = format | flags | UTF-16LE(stored name). Plaintext = u32le(len(UTF-16LE name)) | UTF-16LE(name) | value (UTF-8, or UTF-16LE when flags & 1). Stored name = "av1." + dense(HMAC-SHA-256(subkey local-name, UTF-16LE(name))[0..16]). Subkeys: HKDF-SHA-256(dek, salt "aregoland/vault/v1", info "aregoland/vault/v1/<label>"). Sealed bytes above 958 lie in parts (5393): the stored name holds a head, dense(format 2 | tag (4) | u32le count), and "<stored name>.<tag hex>.<n>" holds dense(bytes[958n..958(n+1)]); the parts joined are the format-1 bytes. storedValueBytes of a head or a part is its own dense bytes.',
      dek,
      headerJson: headerText,
      values: LOCAL_VALUES.map(({ name, value }) => ({ name, nameUtf16le: utf16hex(name), valueUtf16le: utf16hex(value) })),
      entries,
    };
  } finally {
    env.restore();
  }
}

async function feed() {
  const env = installEnv(`${SEED}|feed`);
  try {
    const eudiHash = 'ab'.repeat(32);
    const accountSecret = 'vector-account-secret-0001';
    const keyBytes = await deriveVaultKeyBytes(accountSecret);
    const snapshot: VaultSnapshot = {
      v: 1, at: 1792584000000,
      items: [{ id: 'e1', title: 'Beispiel', username: 'mia', password: 'geheim', url: 'https://example.org' } as never],
      filters: [{ id: 'f1', name: 'Arbeit', entryIds: ['e1'] }],
    };
    const frame = await sealSnapshot(keyBytes, snapshot);
    return {
      eudiHash, accountSecret,
      channelId: await deriveVaultChannelId(eudiHash),
      vaultKey: hex(keyBytes),
      snapshotJson: JSON.stringify(snapshot),
      frame,
    };
  } finally {
    env.restore();
  }
}

export async function build() {
  return {
    format: 'vault',
    sources: [
      'src/app/lib/vault/sync-crypto.ts', 'src/app/lib/vault/dense.ts', 'src/app/lib/vault/header.ts',
      'src/app/lib/vault/local-vault.ts', 'src/app/lib/passwords/vault-material.ts',
    ],
    primitives: primitives(),
    dense: dense(),
    header: header(),
    localStore: await localStore(),
    feed: await feed(),
  };
}

type Doc = Awaited<ReturnType<typeof build>>;

/** `instance` names the fresh module instance the stored vault is reopened in (one per document checked). */
export async function check(doc: Doc, instance = 'reopen'): Promise<string[]> {
  const bad: string[] = [];
  for (const v of doc.primitives.chacha20Poly1305) {
    const open = chacha20Poly1305Open(unhex(v.key), unhex(v.nonce), unhex(v.sealed), unhex(v.aad));
    if (!open || hex(open) !== v.plaintext) bad.push('vault: chacha20Poly1305Open does not give the plaintext back');
  }
  for (const d of doc.dense) {
    if (d.denseUtf16le === null) continue;
    const back = denseToBytes(fromUtf16hex(d.denseUtf16le));
    if (!back || hex(back) !== d.bytes) bad.push('vault: denseToBytes does not invert bytesToDense');
  }
  if (!headerMacValid(unhex(doc.header.dek), JSON.parse(doc.header.headerJson))) bad.push('vault: header MAC does not verify');

  // Re-open the stored vault in a fresh module instance and read every value back.
  const env = installEnv(`${SEED}|reopen`);
  try {
    const proto = env.StorageClass.prototype as unknown as Storage;
    proto.setItem.call(env.storage, 'aregoland_vault', doc.localStore.headerJson);
    for (const e of doc.localStore.entries) proto.setItem.call(env.storage, fromUtf16hex(e.storedKeyUtf16le), fromUtf16hex(e.storedValueUtf16le));
    const mod = await import(`${pathToFileURL(LOCAL_VAULT).href}?${instance}`) as typeof import('../../../src/app/lib/vault/local-vault');
    const result = await mod.openDeviceVault();
    if (result.state !== 'open' || result.unreadable !== 0) bad.push(`vault: the stored vault does not reopen cleanly (${JSON.stringify(result)})`);
    for (const v of doc.localStore.values) {
      if (localStorage.getItem(fromUtf16hex(v.nameUtf16le)) !== fromUtf16hex(v.valueUtf16le)) bad.push(`vault: ${fromUtf16hex(v.nameUtf16le)} does not read back`);
    }
  } finally {
    env.restore();
  }

  const snap = await openSnapshot(unhex(doc.feed.vaultKey), doc.feed.frame as { iv: string; ct: string });
  if (!snap || JSON.stringify(snap) !== doc.feed.snapshotJson) bad.push('vault: openSnapshot does not give the snapshot back');
  return bad;
}

/**
 * The other way (3642k): `vault-core.json`, written by the native core
 * (`cargo run --example vault_vectors` in `core/`, same layout as this file's
 * own; the core draws its keys and nonces from the system, so it is committed
 * once and passed through). Every value is opened, and every derived value
 * recomputed, with the web app's own functions.
 */
export const core = {
  async build() {
    return JSON.parse(readFileSync(new URL('../../../native/shared/generated/vectors/vault-core.json', import.meta.url), 'utf-8'));
  },
  check: (doc: never) => checkCore(doc),
};

type CoreDoc = Doc & {
  feed: Doc['feed'] & { frameText: string; keyFrame: { deviceId: string; privateJwk: JsonWebKey; frameText: string } };
};

export async function checkCore(doc: CoreDoc): Promise<string[]> {
  const bad = (await check(doc, 'reopen-core')).map((s) => s.replace(/^vault:/, 'vault-core:'));
  const p = doc.primitives;
  for (const v of p.sha256) if (hex(sha256(unhex(v.input))) !== v.digest) bad.push('vault-core: sha256 differs from the core');
  for (const v of p.hmacSha256) if (hex(hmacSha256(unhex(v.key), unhex(v.message))) !== v.mac) bad.push('vault-core: hmacSha256 differs from the core');
  for (const v of p.hkdfSha256) {
    if (hex(hkdfSha256(unhex(v.ikm), unhex(v.salt), unhex(v.info), v.length)) !== v.okm) bad.push('vault-core: hkdfSha256 differs from the core');
  }
  for (const v of p.chacha20Poly1305) {
    if (hex(chacha20Poly1305Seal(unhex(v.key), unhex(v.nonce), unhex(v.plaintext), unhex(v.aad))) !== v.sealed) bad.push('vault-core: chacha20Poly1305Seal differs from the core');
  }
  for (const d of doc.dense) {
    if (d.denseUtf16le === null || bytesToDense(unhex(d.bytes)) !== fromUtf16hex(d.denseUtf16le)) bad.push(`vault-core: bytesToDense differs from the core (${d.bytes.length / 2} bytes)`);
  }
  for (const e of doc.localStore.entries) {
    const bytes = denseToBytes(fromUtf16hex(e.storedValueUtf16le));
    if (!bytes || hex(bytes) !== e.storedValueBytes) bad.push('vault-core: a stored value is not the dense form of its bytes');
  }
  for (const l of LABELS) {
    if (hex(vaultSubkey(unhex(doc.header.dek), l)) !== (doc.header.subkeys as Record<string, string>)[l]) bad.push(`vault-core: subkey ${l} differs from the core`);
  }
  if (JSON.stringify(JSON.parse(doc.header.headerJson)) !== doc.header.headerJson) bad.push('vault-core: the header text is not what JSON.stringify writes');
  if (JSON.stringify(JSON.parse(doc.localStore.headerJson)) !== doc.localStore.headerJson) bad.push('vault-core: the store header text is not what JSON.stringify writes');
  const f = doc.feed;
  if (await deriveVaultChannelId(f.eudiHash) !== f.channelId) bad.push('vault-core: channel id differs from the core');
  if (hex(await deriveVaultKeyBytes(f.accountSecret)) !== f.vaultKey) bad.push('vault-core: vault key differs from the core');
  const sent = f.frame as { iv: string; ct: string };
  const frame = parseVaultFrame(f.frameText);
  if (!frame || frame.t !== 'snap' || frame.iv !== sent.iv || frame.ct !== sent.ct) bad.push('vault-core: the frame text does not parse to the frame');
  if (f.frameText !== JSON.stringify({ v: 1, t: 'snap', iv: sent.iv, ct: sent.ct })) bad.push('vault-core: the frame text is not what the app sends');
  // The `key` frame: the vault key sealed enc:pw1: for the vault device, opened as the extension opens it.
  const k = f.keyFrame;
  const keyFrame = parseVaultFrame(k.frameText);
  if (!keyFrame || keyFrame.t !== 'key') bad.push('vault-core: the key frame does not parse');
  else {
    const env = installEnv(`${SEED}|core-key`);
    try {
      const key = keyFromText(await decryptStringFromSender(k.privateJwk, k.deviceId, keyFrame.env));
      if (!key || hex(key) !== f.vaultKey) bad.push('vault-core: the key frame does not give the vault key');
    } catch (e) {
      bad.push(`vault-core: the key frame does not open — ${String(e)}`);
    } finally {
      env.restore();
    }
    if (k.frameText !== JSON.stringify({ v: 1, t: 'key', env: keyFrame.env })) bad.push('vault-core: the key frame text is not what the app sends');
  }
  return bad;
}
