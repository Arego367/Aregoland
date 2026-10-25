/**
 * Storage adapter vectors (N2, 3835j, card 10): the rules of the user cloud's
 * storage adapters, written by the web app's own functions
 * (`cloud-storage-adapter.ts`, `s3-endpoint.ts`) —
 *
 *   * S3: the key and query encoding, the AWS Signature V4 of fixed requests,
 *     the config read from a provider config, the endpoint's rules (plain
 *     http, the path prefix), and every request the S3 adapter sends — whole
 *     PUT (with If-None-Match), GET, Range, HEAD, DELETE, the multipart
 *     upload (create, part, complete with an embedded error, abort) — with
 *     the server's answers as stand-ins;
 *   * WebDAV and NextCloud: every request the adapter sends through the
 *     native door (the parent folders first, the Basic auth line, the key's
 *     URL, HEAD with NextCloud's checksum), the DAV address of a user;
 *   * the desktop slot binding.
 *
 * Requests are recorded as the server saw them (`calls`); the URL parse is
 * the browser's (`parsed`). Since 3835j these functions are adapters over the
 * core, so writing this file runs the core — and the committed file is the
 * web app's behaviour from before the switch
 * (`core/tests/vectors_cloud_storage.rs`).
 */
import { FIXED_NOW, installEnv } from './env';

const T0 = FIXED_NOW;

type Step = Record<string, unknown> & { op: string; now: number };
interface Scenario { name: string; steps: Step[] }

let clock = T0;
function installClock(): () => void {
  const RealDate = Date;
  class ClockDate extends RealDate {
    constructor(...args: unknown[]) {
      if (args.length === 0) super(clock);
      else super(...(args as [number]));
    }
    static now(): number { return clock; }
  }
  (globalThis as { Date: DateConstructor }).Date = ClockDate as unknown as DateConstructor;
  return () => { (globalThis as { Date: DateConstructor }).Date = RealDate; };
}

const S3 = { endpoint: 'https://nbg1.your-objectstorage.com/', bucket: 'mein-bucket', accessKey: 'AKIDEXAMPLE', secretKey: 'wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY', region: 'eu-central' };
type Answer = { status: number; headers?: Record<string, string>; body?: string };

const SCENARIOS: Scenario[] = [
  {
    name: 's3-rules',
    steps: [
      { op: 'encodeKey', now: T0, values: ['a/b c/ä.jpg', "x!*'()~_.-/y", '', '/lead/trail/', 'emoji 😀', '%2F'] },
      { op: 'canonicalQuery', now: T0, values: [{ uploads: '' }, { uploadId: 'a b+c', partNumber: '10' }, { b: '1', a: '2', A: '3', 'ä': '4' }] },
      { op: 'sign', now: T0, cfg: { ...S3, endpoint: 'https://nbg1.your-objectstorage.com', pathPrefix: '' }, method: 'PUT', key: 'Aregoland/x y.bin', payloadHash: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855' },
      { op: 'sign', now: T0 + 1234, cfg: { ...S3, endpoint: 'http://192.168.1.5:9000', region: 'us-east-1', pathPrefix: '/minio' }, method: 'POST', key: 'k', query: { uploadId: 'u/1', partNumber: '2' }, payloadHash: 'abc' },
      { op: 'sign', now: T0, cfg: { ...S3, endpoint: 'https://s3.example.com', pathPrefix: '' }, method: 'GET', key: '', query: { 'list-type': '2' }, payloadHash: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855' },
      { op: 'readConfig', now: T0, configs: [
        S3, { ...S3, region: '' }, { ...S3, region: null }, { ...S3, secretKey: '' }, { endpoint: 'https://x///', bucket: 7, accessKey: true, secretKey: 'k' },
        { ...S3, endpoint: 'https://host.de/minio/', endpointPrefixSeen: true }, { ...S3, endpoint: 'https://host.de/mein-bucket', endpointPrefixSeen: true },
        { ...S3, endpoint: 'https://host.de/a%20b/c', endpointPrefixSeen: true }, { ...S3, endpoint: 'https://host.de/minio/', endpointPrefixSeen: 'true' },
        { ...S3, endpoint: 'https://host.de/%E0%A4%A', endpointPrefixSeen: true },
      ] },
      { op: 'inspect', now: T0, pairs: [
        ['https://s3.example.com', 'b'], ['http://localhost:9000/', 'b'], ['http://192.168.1.2:9000/minio/', 'b'], ['http://s3.example.com/b', 'b'],
        ['  https://h.de/b/  ', 'b'], ['ftp://h.de', 'b'], ['kein url', 'b'], ['https://h.de/b', ''], ['http://nas', 'b'], ['', 'b'],
      ] },
    ],
  },
  {
    name: 's3-adapter',
    steps: [
      { op: 's3', now: T0, call: 'putWhole', key: 'Aregoland/a.bin', body: 'hallo', contentType: 'image/jpeg', answer: { status: 200 } },
      { op: 's3', now: T0, call: 'putWhole', key: 'Aregoland/a.bin', body: 'hallo', contentType: '', cond: true, answer: { status: 412, body: '<Error>PreconditionFailed</Error>' } },
      { op: 's3', now: T0, call: 'getWhole', key: 'k/ä', answer: { status: 200, body: 'bytes' } },
      { op: 's3', now: T0, call: 'getRange', key: 'k', start: 10, end: 19, answer: { status: 206, body: '0123456789' } },
      { op: 's3', now: T0, call: 'getRange', key: 'k', start: 0, end: 1, answer: { status: 416 } },
      { op: 's3', now: T0, call: 'head', key: 'k', answer: { status: 200, headers: { ETag: '"abc"', 'Content-Length': '42' } } },
      { op: 's3', now: T0, call: 'head', key: 'k', answer: { status: 404 } },
      { op: 's3', now: T0, call: 'head', key: 'k', answer: { status: 403 } },
      { op: 's3', now: T0, call: 'delete', key: 'k', answer: { status: 404 } },
      { op: 's3', now: T0, call: 'delete', key: 'k', answer: { status: 500 } },
      { op: 's3', now: T0, call: 'createMultipart', key: 'big', contentType: '', answer: { status: 200, body: '<InitiateMultipartUploadResult><Bucket>b</Bucket><UploadId>up-77</UploadId></InitiateMultipartUploadResult>' } },
      { op: 's3', now: T0, call: 'createMultipart', key: 'big', contentType: 'video/mp4', answer: { status: 200, body: '<NoId/>' } },
      { op: 's3', now: T0, call: 'uploadPart', key: 'big', partNumber: 2, body: 'teil zwei', answer: { status: 200, headers: { ETag: '"e2"' } } },
      { op: 's3', now: T0, call: 'uploadPart', key: 'big', partNumber: 3, body: 'x', answer: { status: 200 } },
      { op: 's3', now: T0, call: 'completeMultipart', key: 'big', parts: [{ partNumber: 10, etag: '"e10"' }, { partNumber: 2, etag: '"e2"' }, { partNumber: 1, etag: '"e1"' }], cond: true, answer: { status: 200, body: '<CompleteMultipartUploadResult/>' } },
      { op: 's3', now: T0, call: 'completeMultipart', key: 'big', parts: [{ partNumber: 1, etag: '"e1"' }], answer: { status: 200, body: '<Error><Code>InternalError</Code></Error>' } },
      { op: 's3', now: T0, call: 'abortMultipart', key: 'big', answer: { status: 204 } },
    ],
  },
  {
    name: 'webdav-adapter',
    steps: [
      { op: 'dav', now: T0, provider: 'webdav', config: { url: 'https://dav.example.com/remote/', username: 'üser', password: 'pä:ss' }, call: 'putWhole', key: 'Aregoland/Fotos 2026/b(1).jpg', body: 'x', contentType: 'image/jpeg', cond: true, answers: [{ status: 201 }, { status: 405 }, { status: 201 }] },
      { op: 'dav', now: T0, provider: 'webdav', config: { url: 'https://dav.example.com', username: 'u', password: '' }, call: 'putWhole', key: 'a/b', body: 'x', contentType: '', answers: [{ status: 403 }] },
      { op: 'dav', now: T0, provider: 'webdav', config: { url: 'https://dav.example.com', username: 'u', password: 'p' }, call: 'getRange', key: '/x', start: 5, end: 9, answers: [{ status: 206, body: 'abcde' }] },
      { op: 'dav', now: T0, provider: 'nextcloud', config: { url: 'https://cloud.example.org/', username: 'me@x.de', password: 'np' }, call: 'head', key: 'k', answers: [{ status: 200, headers: { 'OC-Checksum': 'SHA1:00 MD5:0123456789abcdef0123456789ABCDEF', ETag: 'e', 'Content-Length': '7' } }] },
      { op: 'dav', now: T0, provider: 'nextcloud', config: { url: 'https://cloud.example.org', username: 'me', password: 'np' }, call: 'head', key: 'k', answers: [{ status: 200, headers: { 'OC-Checksum': 'MD5:zz MD5:ffffffffffffffffffffffffffffffff' } }] },
      { op: 'dav', now: T0, provider: 'webdav', config: { url: 'https://dav.example.com', username: 'u', password: 'p' }, call: 'delete', key: 'k', answers: [{ status: 404 }] },
      { op: 'dav', now: T0, provider: 'webdav', config: { url: '', username: 'u', password: 'p' }, call: 'getWhole', key: 'k', answers: [] },
      { op: 'dav', now: T0, provider: 'webdav', config: { url: 'http://dav.example.com', username: 'u', password: 'p' }, call: 'getWhole', key: 'k', answers: [{ status: 200 }] },
    ],
  },
  {
    name: 'desktop-slot',
    steps: [
      { op: 'slotDevice', now: T0, configs: [null, {}, { desktop_device_id: 'pc-1' }, { desktop_device_id: '' }, { desktop_device_id: 5 }, 'x', [1]] },
      { op: 'slotFor', now: T0, pairs: [[null, 'pc-1'], [{ desktop_device_id: 'pc-1' }, 'pc-1'], [{ desktop_device_id: 'pc-2' }, 'pc-1'], [{ desktop_device_id: '' }, 'pc-1']] },
      { op: 'resolveBinding', now: T0, cases: [
        { incoming: 'pc-9', existing: 'pc-1', myDeviceId: 'me', isDesktopShell: true },
        { incoming: null, existing: 'pc-1', myDeviceId: 'me', isDesktopShell: true },
        { incoming: null, existing: null, myDeviceId: 'me', isDesktopShell: true },
        { incoming: null, existing: null, myDeviceId: 'me', isDesktopShell: false },
        { incoming: '', existing: '', myDeviceId: '', isDesktopShell: true },
      ] },
    ],
  },
];

export async function build() {
  const env = installEnv('cloud-storage-vectors-3835');
  const g = globalThis as Record<string, unknown>;
  const realFetch = globalThis.fetch;
  const calls: string[] = [];
  let answers: Answer[] = [];
  const next = (): Answer => answers.shift() ?? { status: 599 };
  const bodyText = (b: unknown) => (b === null || b === undefined ? null : new TextDecoder().decode(b as Uint8Array));
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    calls.push(JSON.stringify({ via: 'fetch', method: init?.method ?? 'GET', url, headers: init?.headers ?? {}, body: bodyText(init?.body) }));
    const a = next();
    return new Response(a.status === 204 || a.status === 304 ? null : (a.body ?? ''), { status: a.status, headers: a.headers ?? {} });
  }) as typeof fetch;
  const w = (g.window ?? g) as Record<string, unknown>;
  const restoreClock = installClock();
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards();
    const st = await import('../../../src/app/lib/cloud-storage-adapter');
    const ep = await import('../../../src/app/lib/s3-endpoint');
    const parse = (text: string) => {
      try {
        const u = new URL(text);
        return { protocol: u.protocol, host: u.host, hostname: u.hostname, pathname: u.pathname };
      } catch { return null; }
    };
    const guarded = async (fn: () => unknown) => {
      try { return await fn(); } catch (e) { return (e as Error).name === 'TypeError' ? { throws: 'TypeError' } : { throws: (e as Error).name, message: (e as Error).message, status: (e as { status?: number }).status ?? null }; }
    };
    const run = async (adapter: Record<string, (...a: never[]) => Promise<unknown>>, s: Record<string, never>) => {
      const enc = new TextEncoder();
      switch (s.call as string) {
        case 'putWhole': return adapter.putWhole(s.key, enc.encode(s.body) as never, s.contentType, undefined as never, (s.cond ? { ifNoneMatch: true } : undefined) as never);
        case 'getWhole': return bodyText(await adapter.getWhole(s.key));
        case 'getRange': return bodyText(await adapter.getRange(s.key, s.start, s.end));
        case 'head': return JSON.stringify(await adapter.head(s.key));
        case 'delete': return adapter.delete(s.key);
        case 'createMultipart': return JSON.stringify(await adapter.createMultipart(s.key, s.contentType));
        case 'uploadPart': return JSON.stringify(await adapter.uploadPart(s.key, { uploadId: 'up-77', parts: [] } as never, s.partNumber, enc.encode(s.body) as never));
        case 'completeMultipart': return adapter.completeMultipart(s.key, { uploadId: 'up-77', parts: s.parts } as never, undefined as never, (s.cond ? { ifNoneMatch: true } : undefined) as never);
        case 'abortMultipart': return adapter.abortMultipart(s.key, { uploadId: 'up-77', parts: [] } as never);
        default: throw new Error(`no call ${s.call}`);
      }
    };
    const scenarios = [];
    for (const sc of SCENARIOS) {
      const out = [];
      for (const step of sc.steps) {
        clock = step.now;
        calls.length = 0;
        const s = step as Record<string, never>;
        let ret: unknown;
        let parsed: unknown;
        switch (step.op) {
          case 'encodeKey': ret = (s.values as string[]).map((v) => st.__test.encodeS3Key(v)); break;
          case 'canonicalQuery': ret = (s.values as Record<string, string>[]).map((v) => st.__test.canonicalQuery(v)); break;
          case 'sign': {
            const cfg = s.cfg as { endpoint: string };
            parsed = parse(cfg.endpoint);
            const r = await st.__test.signS3({ cfg: s.cfg, method: s.method, objectKey: s.key, query: s.query, payloadHash: s.payloadHash, now: new Date(clock) } as never);
            ret = JSON.stringify(r);
            break;
          }
          case 'readConfig':
            parsed = (s.configs as Record<string, unknown>[]).map((c) => parse(String(c.endpoint ?? '').trim()));
            ret = await Promise.all((s.configs as Record<string, unknown>[]).map((c) => guarded(() => JSON.stringify(st.readS3Config(c)))));
            break;
          case 'inspect':
            parsed = (s.pairs as [string, string][]).map(([e]) => parse(e.trim()));
            ret = (s.pairs as [string, string][]).map(([e, b]) => ({ info: ep.inspectS3Endpoint(e, b), problem: ep.s3EndpointProblem(e, b) }));
            break;
          case 's3': {
            answers = [s.answer as Answer];
            const cfg = { ...S3 };
            parsed = parse(cfg.endpoint.replace(/\/+$/, ''));
            ret = await guarded(async () => (await run(st.resolveStorageAdapter('custom-s3', cfg) as never, s)) ?? null);
            break;
          }
          case 'dav': {
            answers = [...(s.answers as Answer[])];
            const tauriCalls = calls;
            w.__TAURI_INTERNALS__ = {
              invoke: async (cmd: string, args: { request: { method: string; url: string; headers: Record<string, string>; bodyB64: string | null } }) => {
                if (cmd !== 'native_http_request') throw new Error(`no command ${cmd}`);
                const rq = args.request;
                tauriCalls.push(JSON.stringify({ via: 'native', method: rq.method, url: rq.url, headers: rq.headers, body: rq.bodyB64 === null ? null : atob(rq.bodyB64) }));
                const a = next();
                return { status: a.status, headers: a.headers ?? {}, bodyB64: btoa(a.body ?? '') };
              },
              transformCallback: () => 0,
            };
            try {
              ret = await guarded(async () => {
                const adapter = st.resolveStorageAdapter(s.provider, s.config);
                return (await run(adapter as never, s)) ?? null;
              });
            } finally {
              delete w.__TAURI_INTERNALS__;
            }
            break;
          }
          case 'slotDevice': ret = (s.configs as unknown[]).map((c) => st.desktopSlotDeviceId(c as never)); break;
          case 'slotFor': ret = (s.pairs as [unknown, string][]).map(([c, me]) => st.isDesktopSlotForDevice(c as never, me)); break;
          case 'resolveBinding': ret = (s.cases as never[]).map((c) => st.resolveDesktopSlotBinding(c)); break;
          default: throw new Error(`cloud-storage vectors: no op ${step.op}`);
        }
        out.push({ ...step, ...(parsed === undefined ? {} : { parsed }), ret: ret === undefined ? null : ret, calls: [...calls] });
      }
      scenarios.push({ name: sc.name, steps: out });
    }
    clock = T0;
    return { about: "the storage adapters' rules of the user cloud: S3 signing and answers, WebDAV/NextCloud requests, the desktop slot binding (3835j, card 10)", scenarios };
  } finally {
    restoreClock();
    globalThis.fetch = realFetch;
    delete w.__TAURI_INTERNALS__;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  if (doc.scenarios.length !== SCENARIOS.length) problems.push('cloud-storage: a scenario is missing');
  const sent = JSON.stringify(doc.scenarios.map((sc) => sc.steps.map((s) => s.calls)));
  if (sent.includes('wJalrXUtnFEMI')) problems.push('cloud-storage: the S3 secret key went out in a request');
  return problems;
}
