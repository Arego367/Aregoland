/**
 * Backup transfer vectors (N2, 3835az, card 10): the rules of the backup's
 * byte transfer to the user's own cloud, written by the web app's own
 * `cloud-backup-transfer.ts`:
 *
 *   * the listing (ListObjectsV2) read from XML — keys with entities, sizes
 *     the way `parseInt` reads them, broken blocks, the next page's token and
 *     when it counts;
 *   * every request on the wire, from the outside: a listing over three pages
 *     (signed bucket-level GETs with the continuation token), a package put,
 *     fetched and deleted (signed object requests, an empty key and keys that
 *     need encoding, a 404 on delete), a path prefix, refused status codes and
 *     their messages;
 *   * which provider the transfer reaches, the refusals for an incomplete
 *     access and for WebDAV, and which messages count as a network error.
 *
 * Since 3835az these rules are the core's
 * (`core/src/cards/cloud/backup_transfer.rs`); the committed file is the web
 * app's behaviour from before (`core/tests/vectors_cloud_backup_transfer.rs`).
 */
import { FIXED_NOW, installEnv } from './env';

type Answer = { status: number; body?: string };

const S3 = { endpoint: 'https://nbg1.your-objectstorage.com/', bucket: 'mein-bucket', accessKey: 'AKIDEXAMPLE', secretKey: 'wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY', region: 'eu-central' };
const PREFIXED = { endpoint: 'https://minio.example.org/minio', bucket: 'b', accessKey: 'AK', secretKey: 'SK', endpointPrefixSeen: true };

const XMLS = [
  '',
  '<ListBucketResult></ListBucketResult>',
  '<ListBucketResult><Contents><Key>Aregoland/Konto/account.ZA.bkv1</Key><LastModified>2026-10-21T12:00:00.000Z</LastModified><Size>1234</Size></Contents><IsTruncated>false</IsTruncated></ListBucketResult>',
  '<Contents><Key>a&amp;lt;b&amp;amp;c&lt;&gt;&quot;&#39;&amp;</Key><Size>  42abc</Size></Contents><Contents><Key></Key><Size>1</Size></Contents><Contents><Size>7</Size></Contents><Contents><Key>x</Key><Size>-0</Size></Contents><Contents><Key>y</Key><Size>abc</Size></Contents><Contents><Key>z</Key><Size>99999999999999999999999</Size><LastModified></LastModified></Contents>',
  '<Contents><Key>first</Key><Key>second</Key></Contents><Contents><Key>open-only</Contents><Contents><Key>after</Key>',
  '<IsTruncated>true</IsTruncated><NextContinuationToken>tok&amp;1</NextContinuationToken>',
  '<istruncated> \n TRUE\t</ISTRUNCATED><NextContinuationToken>t2</NextContinuationToken>',
  '<IsTruncated>true</IsTruncated><NextContinuationToken></NextContinuationToken>',
  '<IsTruncated>true</IsTruncated>',
  '<IsTruncated>false</IsTruncated><NextContinuationToken>t3</NextContinuationToken>',
  '<IsTruncated> true﻿</IsTruncated><NextContinuationToken>t4</NextContinuationToken>',
  '<IsTruncated>\u0085true</IsTruncated><NextContinuationToken>t5</NextContinuationToken>',
  '<ısTruncated>true</ıSTruncated><NextContinuationToken>t6</NextContinuationToken>',
  '<Contents><Key>ümlaut/ß/日本</Key><Size>+5</Size></Contents>',
];

const MESSAGES = ['backup_transfer_network: Failed to fetch', 'x backup_transfer_network', 'backup_transfer_timeout', '', 'BACKUP_TRANSFER_NETWORK'];
const PROVIDERS = ['custom-s3', 's3', 'webdav', 'nextcloud', 'google-drive', '', 'S3'];

export async function build() {
  const env = installEnv('cloud-backup-transfer-vectors-3835');
  const realFetch = globalThis.fetch;
  const calls: string[] = [];
  let answers: Answer[] = [];
  const bodyText = (b: unknown) => (b === null || b === undefined ? null : Buffer.from(b as ArrayBuffer).toString('hex'));
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    calls.push(JSON.stringify({ method: init?.method ?? 'GET', url, headers: init?.headers ?? {}, body: bodyText(init?.body) }));
    const a = answers.shift() ?? { status: 599 };
    return new Response(a.status === 204 ? null : (a.body ?? ''), { status: a.status });
  }) as typeof fetch;
  const RealDate = Date;
  class ClockDate extends RealDate {
    constructor(...args: unknown[]) {
      if (args.length === 0) super(FIXED_NOW);
      else super(...(args as [number]));
    }
    static now(): number { return FIXED_NOW; }
  }
  (globalThis as { Date: DateConstructor }).Date = ClockDate as unknown as DateConstructor;
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards();
    const t = await import('../../../src/app/lib/cloud-backup-transfer');
    const caught = async (f: () => Promise<unknown>) => {
      try { return { ok: JSON.stringify(await f() ?? null) }; } catch (e) { return { throws: `${(e as Error).name}: ${(e as Error).message}` }; }
    };
    const listings = XMLS.map((xml) => ({ xml, ret: JSON.stringify(t.parseListObjectsXml(xml)) }));

    const run = async (name: string, access: unknown, given: Answer[], op: string, arg: string, f: (a: never) => Promise<unknown>) => {
      calls.length = 0;
      answers = [...given];
      const ret = await caught(() => f(access as never));
      return { name, op, arg, access: JSON.stringify(access), answers: given, ret, calls: [...calls] };
    };
    const s3 = { provider: 'custom-s3', config: S3 };
    const pages = [
      { status: 200, body: '<Contents><Key>Aregoland/a.bkv1</Key><Size>1</Size><LastModified>2026-10-01T00:00:00.000Z</LastModified></Contents><IsTruncated>true</IsTruncated><NextContinuationToken>1/2+3=</NextContinuationToken>' },
      { status: 200, body: '<Contents><Key>Aregoland/b c.bkv1</Key><Size>2</Size></Contents><IsTruncated>true</IsTruncated><NextContinuationToken>p3</NextContinuationToken>' },
      { status: 200, body: '<Contents><Key>Aregoland/c.bkv1</Key><Size>3</Size></Contents>' },
    ];
    const blob = new Blob([new Uint8Array([1, 2, 3, 250])]);
    const requests = [
      await run('list three pages', s3, pages, 'list', 'Aregoland/', (a) => t.listBackupObjects('Aregoland/', a)),
      await run('list, prefixed endpoint', { provider: 's3', config: PREFIXED }, [{ status: 200, body: '' }], 'list', "Aregoland-Dateien/x y/!*'()", (a) => t.listBackupObjects("Aregoland-Dateien/x y/!*'()", a)),
      await run('list refused', s3, [{ status: 403, body: 'AccessDenied'.repeat(30) }], 'list', 'Aregoland/', (a) => t.listBackupObjects('Aregoland/', a)),
      await run('put', s3, [{ status: 200 }], 'put', 'Aregoland/Profil/profile.QUMtREVW.bkv1', (a) => t.uploadBackupObject('Aregoland/Profil/profile.QUMtREVW.bkv1', blob, a)),
      await run('put, key to encode', s3, [{ status: 200 }], 'put', "Aregoland/Haus/ä b!*'()~.bkv1", (a) => t.uploadBackupObject("Aregoland/Haus/ä b!*'()~.bkv1", new Blob([]), a)),
      await run('put refused', s3, [{ status: 500, body: 'oops' }], 'put', 'k', (a) => t.uploadBackupObject('k', blob, a)),
      await run('get', s3, [{ status: 200, body: 'bytes' }], 'get', 'Aregoland/x.bkv1', async (a) => (await t.downloadBackupObject('Aregoland/x.bkv1', a)).text()),
      await run('get, empty key', s3, [{ status: 200, body: '' }], 'get', '', async (a) => (await t.downloadBackupObject('', a)).text()),
      await run('get refused', s3, [{ status: 404, body: 'NoSuchKey' }], 'get', 'k', (a) => t.downloadBackupObject('k', a)),
      await run('delete', s3, [{ status: 204 }], 'delete', 'Aregoland/x.bkv1', (a) => t.deleteBackupObject('Aregoland/x.bkv1', a)),
      await run('delete, already gone', s3, [{ status: 404 }], 'delete', 'k', (a) => t.deleteBackupObject('k', a)),
      await run('delete refused', s3, [{ status: 403, body: 'no' }], 'delete', 'k', (a) => t.deleteBackupObject('k', a)),
      await run('webdav', { provider: 'webdav', config: S3 }, [], 'list', 'p', (a) => t.listBackupObjects('p', a)),
      await run('unknown provider', { provider: 'nextcloud', config: S3 }, [], 'get', 'k', (a) => t.downloadBackupObject('k', a)),
      await run('incomplete access', { provider: 's3', config: { endpoint: 'https://e.example/', bucket: 'b', accessKey: 'a' } }, [], 'delete', 'k', (a) => t.deleteBackupObject('k', a)),
      await run('access with region and slashes', { provider: 's3', config: { ...S3, endpoint: 'https://e.example:8443///', region: '' } }, [{ status: 200 }], 'delete', 'k/', (a) => t.deleteBackupObject('k/', a)),
    ];
    const reach = PROVIDERS.map((p) => ({ provider: p, ret: t.isBackupTransferAvailable({ provider: p, config: {} }) }));
    const network = [...MESSAGES.map((m) => ({ message: m, ret: t.isBackupTransferNetworkError(new Error(m)) })), { message: 'string backup_transfer_network', ret: t.isBackupTransferNetworkError('string backup_transfer_network') }];
    const signed = JSON.stringify(await t.signS3Request({ endpoint: 'https://nbg1.your-objectstorage.com', region: 'eu-central', bucket: 'mein-bucket', accessKey: 'AKIDEXAMPLE', secretKey: 'wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY', pathPrefix: '/p' }, 'PUT', 'a/b c', 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855', new RealDate(FIXED_NOW)));
    return { about: 'the backup transfer: listing, signed requests, providers and errors (3835az, card 10)', now: FIXED_NOW, listings, requests, reach, network, signed };
  } finally {
    (globalThis as { Date: DateConstructor }).Date = RealDate;
    globalThis.fetch = realFetch;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const bad: string[] = [];
  if (!doc.requests.some((r) => r.calls.length === 3)) bad.push('cloud-backup-transfer: the listing did not follow its pages');
  return bad;
}
