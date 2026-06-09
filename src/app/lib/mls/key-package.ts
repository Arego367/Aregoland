// 1216 / 379e: MLS-KeyPackage-Verwaltung pro Gerät.
//
// Jedes Gerät erzeugt KeyPackages (RFC 9420 §10) und behält die privaten Hälften
// lokal. 379e: Der Server hält KEINEN KeyPackage-Vorrat mehr (`/mls/keypackages*`
// entfernt). Stattdessen schickt jedes Gerät EIN öffentliches KeyPackage direkt
// P2P im id-Handshake mit; die Gegenseite legt es lokal ab (learned-Store) und
// nutzt es beim MLS-Add. Ist für ein Gerät noch kein KeyPackage gelernt (nie live
// verbunden), wird es beim Bootstrap übersprungen — wie früher ein Gerät ohne
// veröffentlichtes KeyPackage.

import { loadMls } from './index';
import { bytesToBase64, base64ToBytes } from './group-store';

/** Wie viele KeyPackages das Gerät auf einmal erzeugt (lokaler Vorrat). */
export const KEY_PACKAGE_BATCH_SIZE = 20;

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

// ── Live-P2P-Austausch (379e) ────────────────────────────────────────────────
// Statt Server-Vorrat: ein eigenes öffentliches KeyPackage geht im id-Handshake
// raus (lazy erzeugt + gecacht), gelernte fremde KeyPackages liegen pro Geräte-ID
// lokal. Beides in localStorage, weil klein und einzeln konsumierbar.

const HANDSHAKE_KP_KEY = 'aregoland_mls_handshake_keypackage';
const LEARNED_KP_KEY = 'aregoland_mls_learned_keypackages';

/** Erzeugt (einmalig, gecacht) das eigene öffentliche KeyPackage für den
 *  id-Handshake und behält die private Hälfte lokal. Liefert die Wire-Form
 *  (Base64). loadMls (WASM) läuft nur beim ersten Aufruf je Gerät. */
export async function getOrCreateHandshakeKeyPackage(identity: string): Promise<string> {
  try {
    const cached = localStorage.getItem(HANDSHAKE_KP_KEY);
    if (cached) return cached;
  } catch { /* quota/none */ }
  const batch = await generateKeyPackageBatch(identity, 1);
  storePrivatePackages(batch);
  const encodedPublic = batch[0]?.encodedPublic ?? '';
  try { if (encodedPublic) localStorage.setItem(HANDSHAKE_KP_KEY, encodedPublic); } catch { /* quota */ }
  return encodedPublic;
}

function readLearned(): Record<string, string> {
  try { return JSON.parse(localStorage.getItem(LEARNED_KP_KEY) ?? '{}') as Record<string, string>; }
  catch { return {}; }
}

/** Legt ein im id-Handshake empfangenes KeyPackage einer Geräte-ID ab. */
export function storeLearnedKeyPackage(peerDeviceId: string, encodedPublic: string): void {
  if (!peerDeviceId || !encodedPublic) return;
  try {
    const map = readLearned();
    map[peerDeviceId] = encodedPublic;
    localStorage.setItem(LEARNED_KP_KEY, JSON.stringify(map));
  } catch { /* quota */ }
}

/** Liefert das direkt P2P gelernte KeyPackage einer Geräte-ID (= ein Gerät,
 *  Aufgabe 340b) oder `null`, wenn noch keins gelernt wurde. Ersetzt den
 *  früheren Server-Abruf (379e). */
export async function fetchKeyPackageForUser(deviceId: string): Promise<string | null> {
  return readLearned()[deviceId] ?? null;
}
