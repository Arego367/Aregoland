/**
 * 5130: every request to a Nest goes inside the sealed envelope (`POST
 * /nest/sealed`). The vectors' stand-in Nests answer plain routes; this puts
 * the Nest's door in front of them, as `byte-server.js` does: the envelope is
 * opened with the account token's key (the daemon's own `openEnvelope`), the
 * inner request goes to the stand-in as if it had come plain — same URL,
 * method, `Authorization` line and body —, and its answer is sealed back.
 * Anything else (the open health) goes to the stand-in unchanged.
 */
// @ts-expect-error — the daemon is plain JavaScript without types.
import * as daemon from '../../../daemon/nest/nest-byte-crypto.js';

type Plain = (url: string, init?: RequestInit) => Promise<Response>;

export function sealedDoor(token: string | (() => string), plain: Plain): typeof fetch {
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (typeof input !== 'string' && !(input instanceof URL)) return plain(input as unknown as string, init);
    let u: URL;
    try { u = new URL(url); } catch { return plain(url, init); } // a relative URL is no Nest's
    if (u.pathname !== '/nest/sealed') return plain(url, init);
    const key = daemon.sealedKey(typeof token === 'function' ? token() : token);
    const opened = daemon.openEnvelope(key, Buffer.from(init?.body as Uint8Array)) as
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
