// Daemon-Identität: ECDSA-P-256-Keypair, gleiche Kurve wie der Aregoland-
// Client (siehe verifyEcdsaSignature in signaling-server/server.js). Der
// private Schlüssel landet als JWK in einer Datei mit Mode 0600 unter
// `<dataDir>/identity.json` — Persistenz reicht aus, weil der Daemon
// always-on läuft und nicht im Multi-Device-Pfad steht (Knoten sind nicht an
// einen EUDI-Hash gebunden).

import { readFileSync, writeFileSync, existsSync, mkdirSync, chmodSync } from 'fs';
import { resolve, dirname } from 'path';

async function generateKeyPair() {
  const kp = await globalThis.crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' },
    true,
    ['sign', 'verify']
  );
  const publicJwk = await globalThis.crypto.subtle.exportKey('jwk', kp.publicKey);
  const privateJwk = await globalThis.crypto.subtle.exportKey('jwk', kp.privateKey);
  return {
    publicKeyJwk: { kty: publicJwk.kty, crv: publicJwk.crv, x: publicJwk.x, y: publicJwk.y },
    privateKeyJwk: privateJwk,
  };
}

/** 3510bp: the name the installer seals the node's identity under (systemd credential). */
export const SEALED_IDENTITY_NAME = 'node-identity';

// 5670: `fromCredentials: false` — a Nest guest place has its own identity in
// its own folder; a sealed identity of the machine is never one of its.
export async function loadOrCreateIdentity(dataDir, { fromCredentials = true } = {}) {
  // 3510bp: on a node set up by the installer the identity lies sealed to this
  // machine (`systemd-creds`, LoadCredentialEncrypted=); systemd hands it to the
  // service unsealed under $CREDENTIALS_DIRECTORY — only to it, only in memory.
  const credDir = fromCredentials ? process.env.CREDENTIALS_DIRECTORY : null;
  if (credDir) {
    const sealedPath = resolve(credDir, SEALED_IDENTITY_NAME);
    if (existsSync(sealedPath)) {
      const obj = JSON.parse(readFileSync(sealedPath, 'utf8'));
      if (!obj.privateKeyJwk || !obj.publicKeyJwk) throw new Error(`versiegelte Identität ist kaputt: ${sealedPath}`);
      return { ...obj, path: sealedPath, sealed: true };
    }
  }
  mkdirSync(dataDir, { recursive: true });
  const path = resolve(dataDir, 'identity.json');
  if (existsSync(path)) {
    const raw = readFileSync(path, 'utf8');
    const obj = JSON.parse(raw);
    if (!obj.privateKeyJwk || !obj.publicKeyJwk) {
      throw new Error(`identity.json existiert, ist aber kaputt — entfernen und neu pairen: ${path}`);
    }
    return { ...obj, path };
  }
  const fresh = await generateKeyPair();
  writeFileSync(path, JSON.stringify(fresh, null, 2), { mode: 0o600 });
  try { chmodSync(path, 0o600); } catch {}
  return { ...fresh, path };
}

export async function importPrivateKey(privateKeyJwk) {
  return globalThis.crypto.subtle.importKey(
    'jwk',
    privateKeyJwk,
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign']
  );
}

export async function signWithKey(privateKey, data) {
  const sig = await globalThis.crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    privateKey,
    new TextEncoder().encode(data)
  );
  return Buffer.from(sig).toString('base64');
}

export function generatePairingToken() {
  const bytes = new Uint8Array(32);
  globalThis.crypto.getRandomValues(bytes);
  return Buffer.from(bytes).toString('base64url');
}
