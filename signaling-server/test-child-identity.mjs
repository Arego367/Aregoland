// Test-Helfer: erzeugt eine selbst-zertifizierende Kind-Identität (ECDSA-P-256)
// und signiert eine /child-link-Anfrage genau wie der Client (QRCodeScreen /
// FamilyTab). Die Aregoland-ID ist der SHA-256-Fingerabdruck des Public-Keys —
// Spiegelbild von src/app/auth/crypto.ts und deriveAregolandIdFromJwk in
// server.js. Aufgabe 329a: Standard-Breite ist die bestehende 6-Byte-Form
// (AC-XXXX-XXXXXXXX) — so prüfen alle Bestandstests weiter die Abwärtskompati-
// bilität. `makeIdentityWide()` erzeugt die neue 12-Byte-ID (96 Bit).
import { webcrypto } from 'crypto';

const { subtle } = webcrypto;
const toHex = (bytes) => Array.from(bytes).map((b) => b.toString(16).padStart(2, '0').toUpperCase()).join('');

// Formatiert die ersten `idBytes` des Hashes als Aregoland-ID. 6 Bytes ergeben
// die Alt-Form AC-XXXX-XXXXXXXX (2+4 Bytes); ab 329a gruppiert die volle Form
// in 2-Byte-Blöcke (AC-XXXX-XXXX-…), wie der Client (formatAregolandId).
function formatAregolandId(hash, idBytes) {
  if (idBytes === 6) return `AC-${toHex(hash.slice(0, 2))}-${toHex(hash.slice(2, 6))}`;
  const groups = [];
  for (let i = 0; i < idBytes; i += 2) groups.push(toHex(hash.slice(i, i + 2)));
  return `AC-${groups.join('-')}`;
}

export async function makeChildIdentity({ idBytes = 6 } = {}) {
  const kp = await subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const jwk = await subtle.exportKey('jwk', kp.publicKey);
  const raw = new Uint8Array(await subtle.exportKey('raw', kp.publicKey));
  const hash = new Uint8Array(await subtle.digest('SHA-256', raw));
  const id = formatAregolandId(hash, idBytes);
  return { id, jwk, priv: kp.privateKey };
}

// Generischer Alias — eine selbst-zertifizierende Identität (Erwachsener oder
// Kind) ist kryptografisch dasselbe: ein ECDSA-P-256-Schlüsselpaar, dessen
// Fingerabdruck die Aregoland-ID ist.
export const makeIdentity = makeChildIdentity;

// Aufgabe 329a: neue 12-Byte-ID (96 Bit, 24 Hex) wie sie der Client ab 329a für
// frische Konten erzeugt.
export const makeIdentityWide = () => makeChildIdentity({ idBytes: 12 });

// Aufgabe 280: signiert eine GET /whoami-Anfrage als Eigentümer der ID und
// liefert den Query-String (?sig=&ts=&pubkey=). Spiegelbild von buildWhoamiUrl
// im Client (src/app/auth/identity.ts).
export async function signWhoamiQuery(identity) {
  const ts = Date.now().toString();
  const data = identity.id + 'whoami' + ts;
  const sig = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, identity.priv, new TextEncoder().encode(data));
  const params = new URLSearchParams({
    sig: Buffer.from(sig).toString('base64'),
    ts,
    pubkey: JSON.stringify(identity.jwk),
  });
  return `?${params.toString()}`;
}

// Liefert den fertigen Body für POST /child-link mit gültiger Kind-Signatur.
export async function signChildLink(childIdentity, parentId) {
  const timestamp = new Date().toISOString();
  const data = childIdentity.id + 'child_link' + parentId + timestamp;
  const sig = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, childIdentity.priv, new TextEncoder().encode(data));
  return {
    child_id: childIdentity.id,
    parent_id: parentId,
    child_public_key_jwk: childIdentity.jwk,
    signature: Buffer.from(sig).toString('base64'),
    timestamp,
  };
}

// Aufgabe 287: signiert den WS-auth-Handshake als Eigentümer der ID und liefert
// die Zusatzfelder { signature, timestamp } für die `auth`-Nachricht. Spiegelbild
// von handleOpen im Client (src/app/hooks/use-inbox-listener.ts): Signatur über
// `<id>auth<ts>` — gleiche Bauart wie der /whoami-Nachweis aus 280.
export async function signWsAuth(identity) {
  const ts = Date.now().toString();
  const data = identity.id + 'auth' + ts;
  const sig = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, identity.priv, new TextEncoder().encode(data));
  return { signature: Buffer.from(sig).toString('base64'), timestamp: ts };
}

// Aufgabe 282: Liefert den fertigen Body für POST /directory mit gültiger
// Inhaber-Signatur. Spiegelbild von signDirectoryRegistration im Client
// (src/app/auth/identity.ts): Signatur über `<id>directory<ts>`.
export async function signDirectory(identity, extra = {}) {
  const timestamp = new Date().toISOString();
  const data = identity.id + 'directory' + timestamp;
  const sig = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, identity.priv, new TextEncoder().encode(data));
  return {
    aregolandId: identity.id,
    publicKeyJwk: identity.jwk,
    signature: Buffer.from(sig).toString('base64'),
    timestamp,
    ...extra,
  };
}

// Aufgabe 366l: Liefert den fertigen Body für DELETE /directory mit gültiger
// Inhaber-Signatur. Spiegelbild von signDirectoryRemoval im Client
// (src/app/auth/identity.ts): Signatur über `<id>directory-delete<ts>`.
export async function signDirectoryRemoval(identity, extra = {}) {
  const timestamp = new Date().toISOString();
  const data = identity.id + 'directory-delete' + timestamp;
  const sig = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, identity.priv, new TextEncoder().encode(data));
  return {
    aregolandId: identity.id,
    publicKeyJwk: identity.jwk,
    signature: Buffer.from(sig).toString('base64'),
    timestamp,
    ...extra,
  };
}

// Aufgabe 344d: signiert eine GET /directory-Personensuche als Inhaber der ID
// und liefert den Query-String (?q=&id=&sig=&ts=&pubkey=). Spiegelbild von
// buildDirectorySearchUrl im Client: Signatur über `<id>directory-search<ts>`.
export async function signDirectorySearchQuery(identity, query) {
  const ts = Date.now().toString();
  const data = identity.id + 'directory-search' + ts;
  const sig = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, identity.priv, new TextEncoder().encode(data));
  const params = new URLSearchParams({
    q: query,
    id: identity.id,
    sig: Buffer.from(sig).toString('base64'),
    ts,
    pubkey: JSON.stringify(identity.jwk),
  });
  return `?${params.toString()}`;
}

// Aufgabe 284: Liefert den fertigen Body für POST /fsk/eudi-upgrade mit
// gültiger Kontoinhaber-Signatur. Spiegelbild des Clients (FskTab.tsx).
export async function signEudiUpgrade(identity, verifiedAge) {
  const timestamp = new Date().toISOString();
  const data = identity.id + 'eudi_upgrade' + verifiedAge + timestamp;
  const sig = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, identity.priv, new TextEncoder().encode(data));
  return {
    aregoland_id: identity.id,
    verified_age: verifiedAge,
    public_key_jwk: identity.jwk,
    signature: Buffer.from(sig).toString('base64'),
    timestamp,
  };
}

// Aufgabe 289: Liefert den fertigen Body für POST /eudi/register mit gültiger
// Inhaber-Signatur. Spiegelbild von signEudiRegistration im Client
// (src/app/auth/identity.ts): Signatur über `<id>eudi_register<hash><ts>`.
export async function signEudiRegister(identity, eudiHash, extra = {}) {
  const timestamp = new Date().toISOString();
  const data = identity.id + 'eudi_register' + eudiHash + timestamp;
  const sig = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, identity.priv, new TextEncoder().encode(data));
  return {
    aregoland_id: identity.id,
    eudi_hash: eudiHash,
    public_key_jwk: identity.jwk,
    signature: Buffer.from(sig).toString('base64'),
    timestamp,
    ...extra,
  };
}

// Aufgabe 289: Liefert den fertigen Body für POST /identity/link mit gültiger
// Geräte-Inhaber-Signatur. Spiegelbild von signIdentityLink im Client
// (src/app/auth/identity.ts): Signatur über `<id>identity_link<hash><ts>`.
// Das verknüpfte Gerät signiert seine eigene Verknüpfung.
export async function signIdentityLink(identity, eudiHash, extra = {}) {
  const timestamp = new Date().toISOString();
  const data = identity.id + 'identity_link' + eudiHash + timestamp;
  const sig = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, identity.priv, new TextEncoder().encode(data));
  return {
    eudi_hash: eudiHash,
    aregoland_id: identity.id,
    public_key_jwk: identity.jwk,
    signature: Buffer.from(sig).toString('base64'),
    timestamp,
    ...extra,
  };
}
