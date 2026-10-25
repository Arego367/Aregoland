/**
 * Backup keys and ranking vectors (N2, 3835ax, card 10): the backup engine's
 * path and version rules, written by the web app's own functions in
 * `cloud-backup-engine.ts` —
 *
 *   * the visible object paths: a category's package (`.bkv1`), a single
 *     element (`.bbv1`) and a chunked element's marker (`.bcv1`), built and
 *     read back (base64url ids, the change time in milliseconds, the media
 *     kind segment, broken paths and broken ids);
 *   * the two time windows that only the provider's stamp answers (packages
 *     without the sealed note, unsealed elements) and the listing's meta;
 *   * the sealed note inside a package (read from every shape) and the verdict
 *     on a package: no note after the rollout, a note for another place, a
 *     stand strictly older than the one already seen;
 *   * the ranking per category (newest first) and of element candidates
 *     (newest path time, sealed before unsealed, then by path);
 *   * the object paths of a version (marker first, then its parts).
 *
 * Since 3835ax these rules are the core's
 * (`core/src/cards/cloud/backup_keys.rs`); the committed file is the web
 * app's behaviour from before (`core/tests/vectors_cloud_backup_keys.rs`).
 */
import { installEnv } from './env';

const DEVICES = ['AC-DEV-0001', 'Gerät ü/ä.x', '', '😀'];
const PACKAGE_KEYS = [
  'Aregoland/Konto/profile.QUMtREVWLTAwMDE.bkv1', 'Aregoland/Konto/profile.QUMtREVWLTAwMDE', 'Aregoland/x/.QUM.bkv1', 'Aregoland/x/profileQUM.bkv1',
  'profile.!!!.bkv1', 'a.Q.bkv1', 'a._w.bkv1', 'a.R2Vyw6R0.bkv1', 'cat.dev.x.bkv1', 'a/b/c.d.bkv1', 'a.QQ==.bkv1', 'a.QQ.bkv1', '.bkv1', 'x.y.bkv1/',
];
const ITEMS: Array<[string, string, string, string, string, string | undefined]> = [
  ['Fotos', 'chatMedia', 'msg/1.jpg', '2026-10-21T12:00:00.000Z', 'AC-DEV-0001', 'photo'],
  ['Tagebuch', 'diary', 'eintrag ü', '2026-10-21T12:00:00Z', 'Gerät', 'voice'],
  ['Wolke', 'cloudFiles', 'f', '2026-10-21', 'd', 'file'],
  ['Wolke', 'cloudFiles', 'alt', '2026-10-21T12:00:00.123Z', 'd', undefined],
  ['Wolke', 'cloudFiles', 'bad', 'gestern', 'd', 'photo'],
];
const BINARY_KEYS = [
  'Aregoland-Dateien/Chats/chatMedia/photo/bXNnLzEuanBn.1792584000000.QUMtREVWLTAwMDE.bbv1',
  'Aregoland-Dateien/Chats/chatMedia/bXNnLzEuanBn.1792584000000.QUMtREVWLTAwMDE.bbv1',
  'Aregoland-Dateien/Chats/chatMedia/voice/bXNn.1792584000000.ZA.bcv1',
  'Aregoland-Dateien/Chats/chatMedia/video/bXNn.1792584000000.ZA.bbv1',
  'x/bXNn.abc.ZA.bbv1', 'x/bXNn.1.ZA.bpv1', 'x/bXNn.1.ZA.x.bbv1', 'x/!!.1.ZA.bbv1', 'x/bXNn.1e3.ZA.bbv1', 'x/bXNn.-5.ZA.bbv1',
  'x/bXNn..ZA.bbv1', 'x/bXNn. 7 .ZA.bbv1', 'x/bXNn.8640000000000001.ZA.bbv1', 'photo/bXNn.1.ZA.bbv1', 'bXNn.1.ZA.bbv1', 'x/_w.1.ZA.bbv1',
];
const STAMPS = [null, '', 'kaputt', '2026-09-06T19:17:06.999Z', '2026-09-06T19:17:07.000Z', '2026-09-16T18:55:59.999Z', '2026-09-16T18:56:00.000Z', '2026-07-31', '2026-10-21T12:00:00Z', '2026-09-06T21:17:06+02:00'];
const PAYLOADS = [
  {}, { __aregoland_backup_meta: null }, { __aregoland_backup_meta: 'x' },
  { __aregoland_backup_meta: { v: 1, writtenAt: '2026-10-21T12:00:00.000Z', deviceId: 'd', category: 'people' } },
  { __aregoland_backup_meta: { v: 2, writtenAt: '2026-10-21T12:00:00.000Z', deviceId: 'd', category: 'people' } },
  { __aregoland_backup_meta: { v: 1, writtenAt: 'gestern', deviceId: 'd', category: 'people' } },
  { __aregoland_backup_meta: { v: 1, writtenAt: '2026-10-21', deviceId: 5, category: 'people' } },
  { __aregoland_backup_meta: { v: 1, writtenAt: '2026-10-21', deviceId: 'd', category: 'people', extra: 1 } },
  { __aregoland_backup_meta: [1] },
];

export async function build() {
  const env = installEnv('cloud-backup-keys-vectors-3835');
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards();
    const e = await import('../../../src/app/lib/cloud-backup-engine');
    const guarded = (fn: () => unknown) => { try { return fn(); } catch (err) { return { throws: (err as Error).message }; } };
    const packageKeys = DEVICES.flatMap((d) => ['profile', 'people'].map((c) => ({ folder: 'Konto', category: c, device: d, ret: e.backupObjectKey('Konto', c, d) })));
    const packageParses = [...PACKAGE_KEYS, ...packageKeys.map((k) => k.ret)].map((k) => ({ key: k, ret: JSON.stringify(e.parseBackupObjectKey(k)) }));
    const items = ITEMS.map(([f, c, id, at, d, kind]) => ({
      args: JSON.stringify([f, c, id, at, d, kind ?? null]),
      single: guarded(() => e.binaryObjectKey(f, c, id, at, d, kind as never)),
      chunked: guarded(() => e.chunkedBinaryObjectKey(f, c, id, at, d, kind as never)),
    }));
    const prefixes = [['Fotos', 'chatMedia'], ['', '']].map(([f, c]) => ({ folder: f, category: c, ret: e.binaryObjectPrefix(f, c) }));
    const binaryParses = [...BINARY_KEYS, ...items.flatMap((i) => [i.single, i.chunked].filter((x): x is string => typeof x === 'string'))]
      .map((k) => ({ key: k, ret: JSON.stringify(e.parseBinaryObjectKey(k)) }));
    const windows = STAMPS.map((s) => ({ stamp: s, preNote: e.isPreZettelWindow(s), preBinding: e.isPreElementBindingWindow(s) }));
    const listingMetas = [
      { storageKey: 'Aregoland/Konto/profile.QUMtREVWLTAwMDE.bkv1', lastModified: '2026-07-31T00:00:00.000Z', sizeBytes: 10 },
      { storageKey: 'Aregoland/Konto/profile.QUMtREVWLTAwMDE.bkv1', lastModified: '2026-10-21T00:00:00.000Z', sizeBytes: 0 },
      { storageKey: 'Aregoland/Konto/profile.bkv1', lastModified: '2026-10-21T00:00:00.000Z', sizeBytes: 1 },
    ].map((o) => ({ obj: JSON.stringify(o), ret: JSON.stringify(e.backupObjectMetaFromListing(o)) }));
    const notes = PAYLOADS.map((p) => ({ payload: JSON.stringify(p), ret: JSON.stringify(e.readPacketMeta(p as never)) }));
    const note = { v: 1 as const, writtenAt: '2026-10-21T12:00:00.000Z', deviceId: 'd', category: 'people' };
    const verdicts = ([
      [null, { deviceId: 'd' }, 'people', undefined], [null, { deviceId: 'd', preZettelEligible: true }, 'people', undefined],
      [null, { deviceId: 'd', preZettelEligible: true }, 'people', '2030-01-01T00:00:00.000Z'],
      [note, { deviceId: 'd' }, 'people', undefined], [note, { deviceId: 'e' }, 'people', undefined], [note, { deviceId: 'd' }, 'contacts', undefined],
      [note, { deviceId: 'd' }, 'people', '2026-10-21T12:00:00.000Z'], [note, { deviceId: 'd' }, 'people', '2026-10-21T12:00:00.001Z'],
      [note, { deviceId: 'd' }, 'people', '2026-10-21T11:59:59.999Z'], [note, { deviceId: 'd' }, 'people', 'kaputt'], [note, { deviceId: 'd' }, 'people', ''],
      [{ ...note, writtenAt: '2026-10-21' }, { deviceId: 'd' }, 'people', '2026-10-21T00:00:00.001Z'],
    ] as Array<[unknown, { deviceId: string; preZettelEligible?: boolean }, string, string | undefined]>).map(([p, m, c, seen]) => ({
      packet: JSON.stringify(p), meta: JSON.stringify(m), contentType: c, seen: seen ?? null, ret: JSON.stringify(e.packetVerdict(p as never, m, c, seen)),
    }));
    const metas = [
      { storageKey: 'a', category: 'people', deviceId: 'x', updatedAt: '2026-10-20T00:00:00.000Z', sizeBytes: 1 },
      { storageKey: 'b', category: 'people', deviceId: 'y', updatedAt: '2026-10-21T00:00:00.000Z', sizeBytes: 1 },
      { storageKey: 'c', category: 'calendar', deviceId: 'x', updatedAt: 'kaputt', sizeBytes: 1 },
      { storageKey: 'd', category: 'people', deviceId: 'z', updatedAt: '2026-10-21T00:00:00.000Z', sizeBytes: 1 },
      { storageKey: 'e', category: 'calendar', deviceId: 'y', updatedAt: '2026-10-19T00:00:00.000Z', sizeBytes: 1 },
      { storageKey: 'f', category: 'calendar', deviceId: 'z', updatedAt: '', sizeBytes: 1 },
    ];
    const ranking = { metas: JSON.stringify(metas), ranked: JSON.stringify([...e.rankPerContentType(metas as never)].map(([c, l]) => [c, l.map((m) => m.storageKey)])), newest: JSON.stringify([...e.pickNewestPerContentType(metas as never)].map(([c, m]) => [c, m.storageKey])) };
    const listing = [
      { storageKey: 'D/x/chatMedia/photo/aXRlbQ.1792584000000.ZA.bbv1', lastModified: '2026-09-01T00:00:00.000Z' },
      { storageKey: 'D/x/chatMedia/photo/aXRlbQ.1792584000000.ZQ.bcv1', lastModified: '2026-10-01T00:00:00.000Z' },
      { storageKey: 'D/x/chatMedia/voice/b3RoZXI.1792584000001.ZA.bbv1', lastModified: '2026-10-01T00:00:00.000Z' },
      { storageKey: 'D/x/chatMedia/aXRlbQ.1792583000000.ZA.bbv1', lastModified: '2026-08-01T00:00:00.000Z' },
      { storageKey: 'D/x/chatMedia/photo/aXRlbQ.1792584000000.ZA.bcv1', lastModified: '2026-10-02T00:00:00.000Z' },
      { storageKey: 'D/x/chatMedia/photo/aXRlbQ.1892584000000.ZA.bbv1', lastModified: '2026-10-03T00:00:00.000Z' },
      { storageKey: 'D/x/chatMedia/kaputt.bbv1', lastModified: '2026-10-03T00:00:00.000Z' },
      { storageKey: 'D/x/chatMedia/voice/b3RoZXI.1792584000000.ZA.bbv1', lastModified: '2026-10-01T00:00:00.000Z' },
    ];
    const accepted: string[] = [];
    const binaryRanks = [
      { accept: 'all', ret: JSON.stringify([...e.rankBinaryCandidates(listing, (p) => { accepted.push(p.itemId); return true; })]) },
      { accept: 'noVoice', ret: JSON.stringify([...e.rankBinaryCandidates(listing, (p) => p.kind !== 'voice')]) },
      { accept: 'onlyOther', ret: JSON.stringify([...e.rankBinaryCandidates(listing, (p) => p.itemId === 'other')]) },
    ];
    const objectKeys = [['M/a.bcv1', 0], ['Aregoland-Dateien/Chats/chatMedia/photo/aXRlbQ.1.ZA.bcv1', 3], ['x.bbv1', undefined]].map(([k, n]) => ({ key: k, parts: n ?? null, ret: e.objectKeysOf(k as string, n as number | undefined) }));
    return { about: "the backup engine's paths, windows, sealed note and rankings (3835ax, card 10)", packageKeys, packageParses, items, prefixes, binaryParses, windows, listingMetas, notes, verdicts, ranking, listing: JSON.stringify(listing), acceptOrder: accepted, binaryRanks, objectKeys };
  } finally {
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const bad: string[] = [];
  if (!doc.verdicts.some((v) => v.ret.includes('stand_schon_dagewesen'))) bad.push('cloud-backup-keys: an older stand was not refused');
  return bad;
}
