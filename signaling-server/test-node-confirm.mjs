// Test helper (3510al): the NODE's half of a pairing.
//
// Since 3510al `POST /space-node/claim` only proposes a house; the node exists
// once the node itself confirms the proposal with its key (after its owner
// typed Code A at the node). Smokes that set up a node do that step here, the
// way `daemon/pairing.js` does it: sign `confirm|<token>|<space_id>|<ts>` with
// the node's private key (`CryptoKey`) and post it.

/** Posts the node's confirmation; returns the raw `Response`. */
export async function confirmNodeClaim(base, { token, spaceId, nodePrivateKey, timestamp = Date.now(), kind }) {
  const raw = await globalThis.crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    nodePrivateKey,
    new TextEncoder().encode(`confirm|${token}|${spaceId}|${timestamp}`),
  );
  return fetch(`${base}/space-node/confirm`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token, space_id: spaceId, signature: Buffer.from(raw).toString('base64'), timestamp, ...(kind ? { kind } : {}) }),
  });
}
