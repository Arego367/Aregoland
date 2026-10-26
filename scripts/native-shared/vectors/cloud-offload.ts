/**
 * Offload and preview vectors (N2, 3835ak, card 10), written by the web app's
 * own functions:
 *
 *   * a folder's offload filter (`cloud-offload.ts`): extensions normalized
 *     and read off names, a filter read from any shape, when it is empty,
 *     which files it takes (by kind of content and by extension), and the
 *     clean-up plan of a device;
 *   * the preview store's answer for a stored entry (`cloud-preview-store.ts`):
 *     another owner's, made from other content, or taken;
 *   * when an opened preview companion is used (`cloud-preview.ts`);
 *   * under storage pressure (`media-mirror-reduce.ts`): how much has to go,
 *     and the candidates' order, coldest first.
 *
 * Since 3835ak these rules are the core's
 * (`core/src/cards/cloud/offload.rs`); the committed file is the web app's
 * behaviour from before (`core/tests/vectors_cloud_offload.rs`).
 */
import { installEnv } from './env';

const EXTENSIONS = ['RAW', '  .psd ', '...tar.gz', '', ' ', '.', 'Ünï', 'jpg', '.JPEG.'];
const NAMES = ['photo.JPG', 'archive.tar.GZ', '.hidden', 'noext', 'trailing.', 'a.b.c', '', 'ÄRGER.Pdf', '..', 'x.', '.x.y'];
const FILTERS: unknown[] = [
  null, undefined, 5, 'photos', [], {}, { kinds: 'photos' }, { kinds: ['photos', 'photos', 'music', 'videos', null] },
  { extensions: ['RAW', '.raw', ' raw ', 7, '', '..', 'Psd'] }, { kinds: ['documents'], extensions: ['heic'] },
  { kinds: [], extensions: [] }, { kinds: ['videos'], extensions: 'raw' }, { kinds: ['constructor'], extensions: ['__proto__'] },
];
const FILES = [
  { name: 'a.jpg', mime_type: 'image/jpeg' }, { name: 'b.MOV', mime_type: 'VIDEO/quicktime' }, { name: 'c.pdf', mime_type: 'application/pdf' },
  { name: 'd.raw', mime_type: 'application/octet-stream' }, { name: 'e', mime_type: '' }, { name: 'f.heic', mime_type: 'image/heic' },
  { name: '.raw', mime_type: 'application/x-raw' }, { name: 'g.Raw', mime_type: 'text/plain' },
];
const ENTRIES = [
  { fileId: 'a', sizeBytes: 10, cachedLocally: true, inCloud: true },
  { fileId: 'b', sizeBytes: 20, cachedLocally: true, inCloud: false },
  { fileId: 'c', sizeBytes: 30, cachedLocally: false, inCloud: true },
  { fileId: 'd', sizeBytes: 40, cachedLocally: false, inCloud: false },
  { fileId: 'e', sizeBytes: 0, cachedLocally: true, inCloud: true },
  { fileId: 'f', sizeBytes: Number.NaN, cachedLocally: true, inCloud: false },
  { fileId: 'g', sizeBytes: 2.5, cachedLocally: true, inCloud: true },
];

export async function build() {
  const env = installEnv('cloud-offload-vectors-3835');
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards();
    const o = await import('../../../src/app/lib/cloud-offload');
    const ps = await import('../../../src/app/lib/cloud-preview-store');
    const cp = await import('../../../src/app/lib/cloud-preview');
    const mr = await import('../../../src/app/lib/media-mirror-reduce');
    const normalized = EXTENSIONS.map((e) => ({ raw: e, ret: o.normalizeExtension(e) }));
    const extensions = NAMES.map((n) => ({ name: n, ret: o.extensionOf(n) }));
    const filters = FILTERS.map((f) => {
      const n = o.normalizeOffloadFilter(f);
      return { raw: f === undefined ? 'undefined' : JSON.stringify(f), ret: JSON.stringify(n), empty: o.isOffloadFilterEmpty(n), matches: FILES.map((file) => o.fileMatchesOffloadFilter(file, n)) };
    });
    const emptiness = [null, undefined, { kinds: [], extensions: [] }, { kinds: ['photos'], extensions: [] }, { kinds: [], extensions: ['x'] }]
      .map((f) => ({ raw: f === undefined ? 'undefined' : JSON.stringify(f), ret: o.isOffloadFilterEmpty(f as never) }));
    const plan = JSON.stringify(o.planOffloadCleanup(ENTRIES));
    const entries = [
      [null, 'dev', 'k'], [{ ownerDeviceId: 'other' }, 'dev', 'k'], [{ ownerDeviceId: 'dev' }, 'dev', 'k'], [{ ownerDeviceId: 'dev', contentKey: 'k' }, 'dev', 'k'],
      [{ ownerDeviceId: 'dev', contentKey: 'old' }, 'dev', 'k'], [{ ownerDeviceId: 'dev', contentKey: 'old' }, 'dev', undefined], [{ ownerDeviceId: 'dev', contentKey: 'old' }, 'dev', ''],
      [{ ownerDeviceId: 'dev', contentKey: '' }, 'dev', 'k'], [{ contentKey: 'k' }, 'dev', 'k'],
    ].map(([e, owner, key]) => ({ entry: JSON.stringify(e), owner, contentKey: key === undefined ? null : key, ret: ps.previewEntryState(e as never, owner as string, key as string | undefined) }));
    const dataUrls = ['data:image/jpeg;base64,AAA', 'data:', 'Data:x', ' data:x', '', 'https://x'].map((t) => ({ text: t, ret: cp.isPreviewDataUrl(t) }));
    const pressure = [[100, 100], [79, 100], [80, 100], [81, 100], [0, 0], [1e12, 5e11], [10, 0.5]].map(([u, l]) => ({ usage: u, limit: l, ret: mr.pressureToFree(u, l) }));
    const stamps = ['2026-10-21T12:00:00.000Z', 'kaputt', '2026-10-21T11:00:00.000Z', '', '2026-10-21T12:00:00.000+02:00', '2026-01-01', '2026-10-21T12:00:00.000Z', '1970-01-01T00:00:00.000Z'];
    const order = mr.coldestFirst(stamps.map((s, i) => ({ storedAt: s, i }))).map((c) => c.i);
    return { about: 'offload filter and plan, preview store and companion, pressure order (3835ak, card 10)', files: JSON.stringify(FILES), entries: JSON.stringify(ENTRIES), normalized, extensions, filters, emptiness, plan, previewEntries: entries, dataUrls, pressure, stamps, order };
  } finally {
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const bad: string[] = [];
  if (!doc.previewEntries.some((e) => e.ret === 'stale')) bad.push('cloud-offload: no stale preview entry');
  return bad;
}
