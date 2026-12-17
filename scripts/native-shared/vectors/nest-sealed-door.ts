/**
 * 5130: every request to a Nest goes inside the sealed envelope (`POST
 * /nest/sealed`). The vectors' stand-in Nests answer plain routes; this puts
 * the Nest's door in front of them, as `byte-server.js` does, and the inner
 * request goes to the stand-in as if it had come plain — same URL, method,
 * headers and body —, its answer sealed back. Anything else (the open
 * health) goes to the stand-in unchanged.
 *
 * 6116co: the door speaks the envelope v2 as a Nest 1.96 does — a key pair
 * of its own per origin, named to the app when the app first asks the open
 * health (kept in the app's seal2 store as `keepSeal2StandIn` would, without
 * the own-device check a stand-in cannot pass). A v2 head with `plain: 1`
 * carries the body plain: the door seals it with the account's byte key
 * (`pieceKey`) before the stand-in sees it, and opens a sealed answer again —
 * what the Nest's byte-key layer did — so the stand-ins keep their form.
 * Until the app drops v1 (6116co) the door still opens v1 with the token's key.
 */
// @ts-expect-error — the daemon is plain JavaScript without types.
import * as daemon from '../../../daemon/nest/nest-byte-crypto.js';
import { openStandInRequest, sealStandInAnswer, standInNest, type StandInNest } from '../../../src/app/lib/testmode/nest-v2-standin';

type Plain = (url: string, init?: RequestInit) => Promise<Response>;
type Key = Uint8Array | (() => Uint8Array | null) | null;

const SEAL2_STORE = 'aregoland_nest_seal2';

/** The account byte key the door uses for `plain: 1` bodies when a caller names none (set by each vector beside its material). */
let defaultPieceKey: Uint8Array | null = null;
export function doorPieceKey(k: Uint8Array | null): void { defaultPieceKey = k; }

/** The app's seal2 store gets this origin's stand-in key (what a checked health would leave). */
function seed(origin: string, nest: StandInNest): void {
  const ls = (globalThis as { localStorage?: Storage }).localStorage;
  if (!ls) return;
  let all: Record<string, unknown> = {};
  try { all = JSON.parse(ls.getItem(SEAL2_STORE) || '{}') as Record<string, unknown>; } catch { all = {}; }
  const k = nest.key;
  const cur = all[origin] as { x?: string } | undefined;
  if (cur?.x === k.x) return;
  all[origin] = k;
  ls.setItem(SEAL2_STORE, JSON.stringify(all));
}

/** One stand-in identity per Nest origin, shared by every door of the run (the held proof signs with it). */
const nests = new Map<string, StandInNest>();
async function nestOf(origin: string): Promise<StandInNest> {
  let n = nests.get(origin);
  if (!n) { n = await standInNest(`AC-VECTOR-${nests.size + 1}`); nests.set(origin, n); }
  return n;
}

/**
 * 6116co: the held proof v3 a Nest 1.82+ writes — ECDSA P-256/SHA-256, r‖s
 * base64url, with its own key over `nest-held\nv3\n<deviceId>\n<addr>\n<ctHash>\n<nonce>`
 * (daemon byte-server.js `heldProofV3`). A stand-in that holds the object answers it.
 */
export async function heldV3Proof(origin: string, addr: string, ctHash: string, nonce: string): Promise<string> {
  const n = await nestOf(origin);
  const jwk = await crypto.subtle.exportKey('jwk', n.priv);
  const key = await crypto.subtle.importKey('jwk', { ...jwk, key_ops: ['sign'] }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, new TextEncoder().encode(`nest-held\nv3\n${n.key.deviceId}\n${addr}\n${ctHash}\n${nonce}`));
  return Buffer.from(new Uint8Array(sig)).toString('base64url');
}

/** The app knows this origin's door key already — as after an earlier health of a Nest it met before. */
export async function doorKnown(origin: string): Promise<void> {
  seed(origin, await nestOf(origin));
}

/** Every door key met so far back into the app's store — after a vector empties localStorage between scenarios. */
export function doorReseed(): void {
  for (const [origin, n] of nests) seed(origin, n);
}

export function sealedDoor(token: string | (() => string), plain: Plain, pieceKey: Key = null): typeof fetch {
  const keyNow = () => (typeof pieceKey === 'function' ? pieceKey() : pieceKey) ?? defaultPieceKey;
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (typeof input !== 'string' && !(input instanceof URL)) return plain(input as unknown as string, init);
    let u: URL;
    try { u = new URL(url); } catch { return plain(url, init); } // a relative URL is no Nest's
    if (u.pathname === '/nest/health') seed(u.origin, await nestOf(u.origin));
    if (u.pathname !== '/nest/sealed') return plain(url, init);
    const raw = new Uint8Array(init?.body as Uint8Array);
    const v2 = await openStandInRequest(await nestOf(u.origin), raw);
    if (v2) {
      const head = v2.head as { id: unknown; method?: string; path?: string; headers?: Record<string, string>; plain?: unknown };
      const pk = head.plain === 1 ? keyNow() : null;
      let body: Uint8Array = v2.body;
      if (pk && body.length) body = new Uint8Array(await (await import('../../../src/app/lib/nest/nest-byte-crypto')).sealPiece(pk, body));
      const res = await plain(`${u.origin}${head.path ?? '/'}`, {
        method: head.method ?? 'GET',
        headers: Object.fromEntries(Object.entries(head.headers ?? {}).map(([k, v]) => [k === 'authorization' ? 'Authorization' : k, v])),
        signal: init?.signal,
        body: body.length ? body : undefined,
      });
      const outHeaders: Record<string, string> = {};
      res.headers.forEach((v, k) => { outHeaders[k] = v; });
      let out = new Uint8Array(await res.arrayBuffer());
      if (pk && res.ok && out.length && !(head.path ?? '').startsWith('/nest/held/')) {
        const opened = await (await import('../../../src/app/lib/nest/nest-byte-crypto')).openPiece(pk, out);
        if (opened) out = new Uint8Array(opened);
      }
      return new Response(await sealStandInAnswer(v2.answerKey, { id: head.id, status: res.status, headers: outHeaders }, out) as BlobPart as BodyInit, { status: 200 });
    }
    const key = daemon.sealedKey(typeof token === 'function' ? token() : token);
    const opened = daemon.openEnvelope(key, Buffer.from(raw)) as
      { head: { id: string; method: string; path: string; headers: Record<string, string> }; body: Buffer } | null;
    if (!opened) return Response.json({ ok: false, error: 'unauthorized' }, { status: 401 });
    const { id, method, path, headers } = opened.head;
    const inner: Record<string, string> = {};
    for (const [k, v] of Object.entries(headers ?? {})) inner[k === 'authorization' ? 'Authorization' : k] = v;
    const res = await plain(`${u.origin}${path}`, {
      method,
      headers: inner,
      signal: init?.signal,
      body: opened.body.length ? new Uint8Array(opened.body) : undefined,
    });
    const outHeaders: Record<string, string> = {};
    res.headers.forEach((v, k) => { outHeaders[k] = v; });
    const body = Buffer.from(await res.arrayBuffer());
    return new Response(daemon.sealEnvelope(key, { v: 1, id, status: res.status, headers: outHeaders }, body), { status: 200 });
  }) as typeof fetch;
}
