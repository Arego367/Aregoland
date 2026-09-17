/**
 * 1859 — Did the SERVER build this frame, or did somebody relay it?
 *
 * The receiving half of `signaling-server/server-frame-proof.js`; the reasons
 * stand there. In short: every inbox connection draws its own random key and
 * sends it in its signed `auth`. A frame the server builds for this connection
 * ends in `,"srv":"<HMAC-SHA256 hex>"}` over the exact text before that field.
 * A stranger who relays a frame into `inbox:<id>` does not know the key, so
 * his frame never verifies — whatever it carries.
 *
 * The key lives only in memory, one per connection, and dies with it. A
 * reconnect draws a new one (S3: nothing about it is ever stored).
 */

const DOMAIN = "aregoland-server-frame:v1\n";
const SUFFIX_RE = /,"srv":"([0-9a-f]{64})"\}$/;

/** A fresh key for one connection: 32 random bytes as 64 hex digits. */
export function createFrameKey(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Splits an attested frame into the text the server computed over and the
 * MAC it appended. `null` for every frame without the field — the usual case.
 */
export function splitServerFrame(raw: unknown): { body: string; mac: string } | null {
  if (typeof raw !== "string") return null;
  const m = SUFFIX_RE.exec(raw);
  if (!m) return null;
  return { body: `${raw.slice(0, m.index)}}`, mac: m[1] };
}

function hexToBytes(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

/**
 * The key prepared once per connection. Kept as a promise so that the first
 * frame does not import it twice.
 */
export function importFrameKey(frameKey: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    "raw",
    hexToBytes(frameKey) as BufferSource,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["verify"],
  );
}

/**
 * True only when `raw` carries the appended field AND it verifies under this
 * connection's key. Never throws; any doubt is `false` — an unattested frame
 * is not the server's word (S10).
 */
export async function isServerFrame(raw: unknown, key: Promise<CryptoKey> | null): Promise<boolean> {
  if (!key) return false;
  const parts = splitServerFrame(raw);
  if (!parts) return false;
  try {
    return await crypto.subtle.verify(
      "HMAC",
      await key,
      hexToBytes(parts.mac) as BufferSource,
      new TextEncoder().encode(DOMAIN + parts.body) as BufferSource,
    );
  } catch {
    return false;
  }
}
