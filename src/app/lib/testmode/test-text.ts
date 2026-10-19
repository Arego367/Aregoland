/**
 * The one form of a test text between test devices (3461g):
 * `[Testlauf] <scenario> <nonce>`, answered by `[Testlauf-Quittung] <nonce>`.
 * Pure — held by tests/testmode-peer.smoke.mjs.
 */

export const TEST_PREFIX = '[Testlauf]';
export const RECEIPT_PREFIX = '[Testlauf-Quittung]';

const NONCE_CHARS = 'abcdefghijklmnopqrstuvwxyz0123456789';

/** Eight plain characters, always eight. */
export function newNonce(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return Array.from(bytes, (b) => NONCE_CHARS[b % NONCE_CHARS.length]).join('');
}

export function testText(scenario: string, nonce: string): string {
  return `${TEST_PREFIX} ${scenario} ${nonce}`;
}

/** A test text's scenario and nonce, or null. */
export function readTestText(text: string): { scenario: string; nonce: string } | null {
  const m = /^\[Testlauf\] ([a-z]+\.[a-z0-9-]+) ([a-z0-9]{4,16})$/.exec(text.trim());
  return m ? { scenario: m[1], nonce: m[2] } : null;
}

export function receiptText(nonce: string): string {
  return `${RECEIPT_PREFIX} ${nonce}`;
}

