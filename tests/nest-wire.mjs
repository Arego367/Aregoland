// A test helper (4308), no run of its own: what a request to the Nest really
// is, when it went inside the sealed envelope (`POST /nest/sealed`, card 10.63).
// A smoke that counts or reads Nest requests on the wire looks through the
// envelope with the account token — as the Nest itself does.
import { sealedKey, openEnvelope } from '../daemon/nest/nest-byte-crypto.js';

function bytesOf(body) {
  if (body == null) return Buffer.alloc(0);
  if (typeof body === 'string') return Buffer.from(body);
  if (body instanceof ArrayBuffer) return Buffer.from(body);
  if (ArrayBuffer.isView(body)) return Buffer.from(body.buffer, body.byteOffset, body.byteLength);
  return null;
}

/** `{ method, url }` of the request inside, or the request itself when it went plain. */
export function innerRequest(url, init, authToken) {
  const u = new URL(String(url));
  if (u.pathname !== '/nest/sealed') return { method: (init?.method ?? 'GET').toUpperCase(), url: String(url), sealed: false };
  const raw = bytesOf(init?.body);
  const opened = raw ? openEnvelope(sealedKey(authToken), raw) : null;
  if (!opened) return { method: 'POST', url: String(url), sealed: true };
  return { method: opened.head.method, url: `${u.origin}${opened.head.path}`, sealed: true };
}

/** The answer's body inside the envelope (a Buffer), or the answer's own bytes when plain. */
export async function innerAnswerBody(url, res, authToken) {
  const bytes = Buffer.from(await res.clone().arrayBuffer());
  if (new URL(String(url)).pathname !== '/nest/sealed' || res.status !== 200) return bytes;
  return openEnvelope(sealedKey(authToken), bytes)?.body ?? null;
}
