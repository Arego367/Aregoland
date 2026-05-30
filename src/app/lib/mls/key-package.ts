// 1216: MLS-KeyPackage-Verwaltung pro Gerät.
//
// Jedes Gerät erzeugt einen Vorrat an KeyPackages (RFC 9420 §10), legt sie
// auf dem Server unter `(aregolandId, deviceId)` ab und konsumiert genau
// einen pro neuem Beitritt. Analog zu den 1175a/1213-PreKey-Bundles, nur
// dass MLS-KeyPackages eine eigene Wire-Form haben (`encodeMlsMessage` mit
// Wireformat `mls_key_package`).

import { loadMls } from './index';
import { bytesToBase64, base64ToBytes } from './group-store';
import { signData, type SigningKey } from '@/app/auth/crypto';

const SIGNALING_BASE_URL =
  (import.meta as unknown as { env?: { VITE_SIGNALING_HTTP_URL?: string } }).env?.VITE_SIGNALING_HTTP_URL ?? '';

const JSON_HEADERS = { 'Content-Type': 'application/json' } as const;

/** Wie viele KeyPackages das Gerät beim Erst-Upload bereitstellt. */
export const KEY_PACKAGE_BATCH_SIZE = 20;

/** Server-Restmenge, unter der der Pool nachgefüllt wird. */
export const KEY_PACKAGE_REPLENISH_THRESHOLD = 5;

export interface GeneratedKeyPackage {
  /** Wire-Form (Base64 von encodeMlsMessage({wireformat:'mls_key_package',...})). */
  encodedPublic: string;
  /** PrivateKeyPackage als TLS-Encoded-Bytes-Bag (Base64, JSON-Wrapper). */
  encodedPrivate: string;
}

interface PrivateKeyPackageDescriptor {
  initPrivateKey: string;
  hpkePrivateKey: string;
  signaturePrivateKey: string;
}

/** Erzeugt einen Batch KeyPackages für die Default-Ciphersuite. */
export async function generateKeyPackageBatch(
  identity: string,
  count: number = KEY_PACKAGE_BATCH_SIZE,
): Promise<GeneratedKeyPackage[]> {
  const mls = await loadMls();
  const impl = await mls.getCiphersuiteImpl(
    mls.getCiphersuiteFromName('MLS_128_DHKEMX25519_AES128GCM_SHA256_Ed25519'),
  );
  const out: GeneratedKeyPackage[] = [];
  for (let i = 0; i < count; i++) {
    const credential = {
      credentialType: 'basic' as const,
      identity: new TextEncoder().encode(identity),
    };
    const pkg = await mls.generateKeyPackage(
      credential,
      mls.defaultCapabilities(),
      mls.defaultLifetime,
      [],
      impl,
    );
    const encodedPublic = bytesToBase64(
      mls.encodeMlsMessage({
        keyPackage: pkg.publicPackage,
        wireformat: 'mls_key_package',
        version: 'mls10',
      }),
    );
    const priv: PrivateKeyPackageDescriptor = {
      initPrivateKey: bytesToBase64(pkg.privatePackage.initPrivateKey),
      hpkePrivateKey: bytesToBase64(pkg.privatePackage.hpkePrivateKey),
      signaturePrivateKey: bytesToBase64(pkg.privatePackage.signaturePrivateKey),
    };
    out.push({
      encodedPublic,
      encodedPrivate: btoa(JSON.stringify(priv)),
    });
  }
  return out;
}

export function decodePrivatePackage(encodedPrivate: string): {
  initPrivateKey: Uint8Array;
  hpkePrivateKey: Uint8Array;
  signaturePrivateKey: Uint8Array;
} {
  const desc = JSON.parse(atob(encodedPrivate)) as PrivateKeyPackageDescriptor;
  return {
    initPrivateKey: base64ToBytes(desc.initPrivateKey),
    hpkePrivateKey: base64ToBytes(desc.hpkePrivateKey),
    signaturePrivateKey: base64ToBytes(desc.signaturePrivateKey),
  };
}

// ── Lokale Speicherung der PrivateKeyPackages ────────────────────────────────
// IndexedDB ist für Group-States reserviert (siehe group-store.ts). Hier
// localStorage, weil PrivateKeyPackages klein sind und sich beim Konsum
// einzeln entfernen lassen.

const PRIV_PACKAGES_KEY = 'aregoland_mls_private_packages';

interface PrivateBag {
  /** Map: encodedPublic (Wire-Form, Base64) → encodedPrivate. */
  byPublic: Record<string, string>;
}

function readBag(): PrivateBag {
  try {
    return JSON.parse(localStorage.getItem(PRIV_PACKAGES_KEY) ?? '{}') as PrivateBag;
  } catch {
    return { byPublic: {} };
  }
}

function writeBag(bag: PrivateBag): void {
  try { localStorage.setItem(PRIV_PACKAGES_KEY, JSON.stringify(bag)); } catch { /* quota */ }
}

export function storePrivatePackages(packages: GeneratedKeyPackage[]): void {
  const bag = readBag();
  if (!bag.byPublic) bag.byPublic = {};
  for (const p of packages) bag.byPublic[p.encodedPublic] = p.encodedPrivate;
  writeBag(bag);
}

export function takePrivatePackage(encodedPublic: string): string | null {
  const bag = readBag();
  const priv = bag.byPublic?.[encodedPublic] ?? null;
  if (priv) {
    delete bag.byPublic[encodedPublic];
    writeBag(bag);
  }
  return priv;
}

export function peekPrivatePackage(encodedPublic: string): string | null {
  return readBag().byPublic?.[encodedPublic] ?? null;
}

// ── Server-API: Publish + Fetch + Status ────────────────────────────────────

export interface MlsKeyPackagePublishResult {
  delivered: number;
  remaining: number;
}

export async function publishKeyPackages(args: {
  aregolandId: string;
  deviceId: number;
  identityKey: string;
  signingKey: SigningKey;
  packages: GeneratedKeyPackage[];
  /** ECDSA-P-256-Public-Key des Nutzers. Wird mitgeschickt, damit der Server
   *  Konten OHNE Verzeichnis-Eintrag (Kinder, Audit 135 B5 / Aufgabe 325)
   *  selbst-zertifizierend prüfen kann (Mechanik wie /prekeys, Aufgabe 283).
   *  Ohne diesen Key fällt die Prüfung auf den Verzeichnis-Schlüssel zurück —
   *  der bei Kindern fehlt → 403 → kein MLS-Gruppen-Chat. */
  publicKeyJwk?: JsonWebKey;
}): Promise<MlsKeyPackagePublishResult> {
  const timestamp = new Date().toISOString();
  const encodedList = args.packages.map(p => p.encodedPublic);
  const dataToSign = args.aregolandId + ':mls:' + args.deviceId + ':' + timestamp;
  const signature = await signData(args.signingKey, dataToSign);
  const res = await fetch(`${SIGNALING_BASE_URL}/mls/keypackages`, {
    method: 'POST',
    headers: JSON_HEADERS,
    body: JSON.stringify({
      aregoland_id: args.aregolandId,
      device_id: args.deviceId,
      identity_key: args.identityKey,
      key_packages: encodedList,
      public_key_jwk: args.publicKeyJwk,
      signature,
      timestamp,
    }),
  });
  if (!res.ok) {
    let err = '';
    try { err = (await res.json())?.error ?? ''; } catch { /* ignore */ }
    throw new Error(`mls/keypackages publish failed: ${res.status} ${err}`);
  }
  const json = await res.json();
  return {
    delivered: encodedList.length,
    remaining: Number(json?.remaining ?? encodedList.length),
  };
}

export interface FetchedDeviceKeyPackage {
  deviceId: number;
  /** Wire-Form Base64. */
  encodedPublic: string;
}

export async function fetchKeyPackagesForUser(aregolandId: string): Promise<FetchedDeviceKeyPackage[]> {
  const res = await fetch(`${SIGNALING_BASE_URL}/mls/keypackages/${encodeURIComponent(aregolandId)}`);
  if (res.status === 404) return [];
  if (!res.ok) throw new Error(`mls/keypackages fetch failed: ${res.status}`);
  const json = await res.json();
  const list = Array.isArray(json?.devices) ? json.devices : [];
  return list.map((d: { device_id: number; key_package: string }) => ({
    deviceId: Number(d.device_id),
    encodedPublic: String(d.key_package),
  }));
}

export interface KeyPackageStatus {
  /** Pro Gerät: wie viele KeyPackages liegen noch auf dem Server. */
  remainingPerDevice: Record<number, number>;
  /** Eigene Restmenge auf dem Server (für Refill-Trigger). */
  totalForUser: number;
}

export async function getKeyPackageStatus(aregolandId: string): Promise<KeyPackageStatus> {
  const res = await fetch(`${SIGNALING_BASE_URL}/mls/keypackages/${encodeURIComponent(aregolandId)}/status`);
  if (!res.ok) return { remainingPerDevice: {}, totalForUser: 0 };
  const json = await res.json();
  const map: Record<number, number> = {};
  let total = 0;
  if (json?.devices && typeof json.devices === 'object') {
    for (const [dev, count] of Object.entries(json.devices)) {
      const n = Number(count) || 0;
      map[Number(dev)] = n;
      total += n;
    }
  }
  return { remainingPerDevice: map, totalForUser: total };
}

export async function deleteOwnKeyPackages(args: {
  aregolandId: string;
  deviceId: number;
  signingKey: SigningKey;
  /** Selbst-zertifizierender Public-Key, siehe publishKeyPackages (Aufgabe 325). */
  publicKeyJwk?: JsonWebKey;
}): Promise<boolean> {
  const timestamp = new Date().toISOString();
  const dataToSign = args.aregolandId + ':mls-delete:' + args.deviceId + ':' + timestamp;
  let signature: string;
  try { signature = await signData(args.signingKey, dataToSign); } catch { return false; }
  try {
    const res = await fetch(
      `${SIGNALING_BASE_URL}/mls/keypackages/${encodeURIComponent(args.aregolandId)}/${args.deviceId}`,
      {
        method: 'DELETE',
        headers: JSON_HEADERS,
        body: JSON.stringify({ signature, timestamp, public_key_jwk: args.publicKeyJwk }),
      },
    );
    return res.ok;
  } catch {
    return false;
  }
}
