/**
 * 2955cq: the proof of a signed GET travels in request headers, not in the
 * address. A signature in the URL lands in every access log and proxy on the
 * way (the leak /whoami closed in 2955e). The server reads them with
 * `proofField` (signaling-server/server.js); the names follow 2957 B1.
 */
export function proofHeaders(proof: {
  signature: string;
  timestamp: string | number;
  publicKeyJwk?: JsonWebKey | null;
}): Record<string, string> {
  return {
    'x-aregoland-signature': proof.signature,
    'x-aregoland-timestamp': String(proof.timestamp),
    ...(proof.publicKeyJwk ? { 'x-aregoland-pubkey': JSON.stringify(proof.publicKeyJwk) } : {}),
  };
}
