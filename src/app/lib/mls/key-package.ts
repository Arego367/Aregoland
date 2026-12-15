// 1216 / 379e / 381: MLS-KeyPackage-Verwaltung pro Gerät.
//
// Jedes Gerät erzeugt KeyPackages (RFC 9420 §10) und behält die privaten Hälften
// lokal. 379e: Der Server hält KEINEN KeyPackage-Vorrat mehr (`/mls/keypackages*`
// entfernt). Stattdessen schickt jedes Gerät seine öffentlichen KeyPackages
// direkt P2P im id-Handshake mit; die Gegenseite legt sie lokal ab
// (learned-Store) und nutzt sie beim MLS-Add. Ist für ein Gerät noch kein
// KeyPackage gelernt (nie live verbunden), wird es beim Bootstrap übersprungen.
//
// 381: KeyPackages sind einmal-verwendbar (jeder Beitritt verbraucht eine private
// Hälfte). Damit ein Gerät MEHREREN Gruppen nacheinander beitreten kann
// (Familien-, Schul-, Vereins-Haus), bietet es nicht eines, sondern einen POOL
// frischer KeyPackages an und füllt ihn nach jedem Beitritt nach. Details unten
// am Pool-Abschnitt.

import { writeLocal, localKey, localKeyFamily } from "@/app/lib/local-store";
import { IDENTITY_MLS_POOL_PREFIX, furtherIdentityOfDevice } from "@/app/lib/identities/keys";
import { CoreCard, queryCard } from "@/app/lib/core/app-core";

/*
 * 4930d: what this module decides on its stored texts is the core's (card App
 * part `kp`, `core/src/cards/app/key_packages.rs`, card 0 0.134.8): the
 * private halves' bag (found, taken once, stored), the own pool (its texts,
 * the 379e single package, only packages with their half, how many to make),
 * the public form leaving every own pool, and the learned store (merged, the
 * newest 32, unchanged not written, the oldest taken). Here stay the storage
 * reads and writes, the MLS module that makes the packages, and the identity
 * lookup of a further identity's pool.
 */
function kpAsk<T>(q: string, a: Record<string, unknown>): T {
  try {
    return queryCard<T>(CoreCard.App, { kp: { q, a: JSON.stringify(a) } });
  } catch (err) {
    // The web's own TypeErrors (a stored `null`, a list that is none) as the web threw them.
    const m = err instanceof Error ? /\bTypeError: (.*)$/s.exec(err.message) : null;
    if (m) throw new TypeError(m[1]);
    throw err;
  }
}

/** Wie viele KeyPackages das Gerät auf einmal erzeugt (lokaler Vorrat) — the
 *  core's number (`key_packages.rs` BATCH_SIZE, 5986b; no web copy). */
export function keyPackageBatchSize(): number {
  return kpAsk<{ batch: number }>('caps', {}).batch;
}

export interface GeneratedKeyPackage {
  /** Wire-Form (Base64 der `MLSMessage` key_package). */
  encodedPublic: string;
  /** The private half as the bag keeps it: base64 of the core's client state
   *  with this one package and its own signature key (3901a). A bag value of
   *  the ts-mls days (base64 JSON of the three private keys) still opens
   *  (`mls_private_open`, card 0.132). */
  encodedPrivate: string;
}

/** Erzeugt einen Batch KeyPackages für die Default-Ciphersuite — on the
 *  core's MLS module (3901a): basic credential = device id, one signature key
 *  per package, as ts-mls made them. */
export async function generateKeyPackageBatch(
  identity: string,
  count: number = keyPackageBatchSize(),
): Promise<GeneratedKeyPackage[]> {
  if (count <= 0) return [];
  const { mlsCore } = await import('./group-manager');
  const m = await mlsCore();
  const made = JSON.parse(m.mls_key_packages(identity, count)) as { public: string; private: string }[];
  return made.map((k) => ({ encodedPublic: k.public, encodedPrivate: k.private }));
}

// ── Lokale Speicherung der PrivateKeyPackages ────────────────────────────────
// IndexedDB ist für Group-States reserviert (siehe group-store.ts). Hier
// localStorage, weil PrivateKeyPackages klein sind (since 3901a a few KB: the
// core's client state with the one package) und sich beim Konsum einzeln
// entfernen lassen.

const PRIV_PACKAGES_KEY = localKey("aregoland_mls_private_packages", {
  stays: "secret",
  why: "Private Hälften der MLS-Pakete dieses Geräts; sie verlassen es nie.",
});

function bagText(): string | null {
  try {
    return localStorage.getItem(PRIV_PACKAGES_KEY);
  } catch {
    return null;
  }
}

export function storePrivatePackages(packages: GeneratedKeyPackage[]): void {
  writeLocal(PRIV_PACKAGES_KEY, kpAsk<string>('store', { bag: bagText(), packages }));
}

export function takePrivatePackage(encodedPublic: string): string | null {
  const got = kpAsk<{ half: string | null; bag: string | null }>('take', { bag: bagText(), public: encodedPublic });
  if (got.bag !== null) {
    writeLocal(PRIV_PACKAGES_KEY, got.bag);
    // 381: Die private Hälfte ist jetzt verbraucht (Gruppen-Beitritt/-Bootstrap).
    // Das zugehörige öffentliche KeyPackage darf nicht weiter im Handshake-Pool
    // angeboten werden — sonst adressierte ein zweiter Add dieselbe, schon
    // verbrauchte Hälfte und der Beitritt schlüge fehl.
    pruneFromHandshakePool(encodedPublic);
  }
  return got.half;
}

export function peekPrivatePackage(encodedPublic: string): string | null {
  return kpAsk<string | null>('peek', { bag: bagText(), public: encodedPublic });
}

// ── Live-P2P-Austausch (379e / 381-Pool) ─────────────────────────────────────
// Statt Server-Vorrat: ein POOL eigener öffentlicher KeyPackages geht im
// id-Handshake raus (lazy erzeugt + gecacht), gelernte fremde KeyPackages liegen
// als Pool pro Geräte-ID lokal. Beides in localStorage, weil klein und einzeln
// konsumierbar.
//
// 381 — warum ein Pool statt eines Einzel-KP: MLS-KeyPackages sind
// einmal-verwendbar — der Gruppen-Beitritt verbraucht die private Hälfte
// (`takePrivatePackage`). Aregoland ist auf Mehrfach-Mitgliedschaft ausgelegt
// (ein Kind gleichzeitig im Familien-, Schul- und Vereins-Haus). Ein einzelnes
// gecachtes KeyPackage trüge nur den ERSTEN Beitritt; jeder weitere scheiterte
// an der schon verbrauchten privaten Hälfte. Darum:
//   * Anbieter-Seite: HANDSHAKE_POOL_TARGET frische KeyPackages vorrätig, im
//     Handshake als Array (`mlsKeyPackages`) angeboten, nach jedem Beitritt
//     nachgefüllt (replenishHandshakeKeyPackages).
//   * Add-Seite: fetchKeyPackageForUser KONSUMIERT je Add eines aus dem
//     gelernten Pool, sodass zweiter/dritter Add ein noch unverbrauchtes
//     KeyPackage nutzt.
// Greifen zwei Gründer dasselbe gelernte KP (Welcome-Kollision), heilt das über
// die reconcile-Schleife: das betroffene Gerät bleibt „fehlend" und wird im
// nächsten Tick mit dem nächsten Pool-KP erneut ge-addet.

/** Zielgröße des lokalen Handshake-Pools — so viele unverbrauchte eigene
 *  KeyPackages bietet das Gerät gleichzeitig im id-Handshake an. */
export const HANDSHAKE_POOL_TARGET = 8;

const HANDSHAKE_POOL_KEY = localKey("aregoland_mls_handshake_pool", {
  stays: "secret",
  why: "Öffentliche Hälften der eigenen MLS-Pakete, nur mit den privaten Hälften dieses Geräts nutzbar.",
});
/** 379e-Einzel-Key — nur noch zur Migration in den Pool gelesen. */
const LEGACY_HANDSHAKE_KP_KEY = 'aregoland_mls_handshake_keypackage';
const LEARNED_KP_KEY = localKey("aregoland_mls_learned_keypackages", {
  stays: "cache",
  why: "Gelernte MLS-Pakete fremder Geräte; jeder neue Handschlag füllt sie wieder auf.",
});

// 3301 (H2): a further identity of this device (a profile in a Haus) offers
// its OWN pool — its key packages name its device id (the MLS credential). One
// pool for both would put packages of two names side by side wherever one of
// them is offered. The page's identity keeps the pool it always had.
const identityPoolKey = localKeyFamily(IDENTITY_MLS_POOL_PREFIX, {
  stays: "secret",
  why: "Öffentliche Hälften der MLS-Pakete einer weiteren eigenen Identität, nur mit den privaten Hälften dieses Geräts nutzbar.",
});

/** The pool key for the own device id `deviceId` (omitted = the page's). */
function poolKeyFor(deviceId?: string): typeof HANDSHAKE_POOL_KEY {
  const further = furtherIdentityOfDevice(deviceId);
  return further ? identityPoolKey(further) : HANDSHAKE_POOL_KEY;
}

/** The pool's stored texts as the core reads them. */
function poolTexts(deviceId?: string): { raw: string | null; legacy: string | null; main: boolean } {
  const key = poolKeyFor(deviceId);
  try {
    return { raw: localStorage.getItem(key), legacy: localStorage.getItem(LEGACY_HANDSHAKE_KP_KEY), main: key === HANDSHAKE_POOL_KEY };
  } catch {
    return { raw: null, legacy: null, main: false };
  }
}

function writeHandshakePool(pool: string[], deviceId?: string): void {
  writeLocal(poolKeyFor(deviceId), JSON.stringify(pool));
}

/** Out of every own pool — a private half is spent once, whoever offered it. */
function pruneFromHandshakePool(encodedPublic: string): void {
  const others: { key: string; text: string | null }[] = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(IDENTITY_MLS_POOL_PREFIX)) others.push({ key: k, text: localStorage.getItem(k) });
    }
  } catch { /* storage not readable — the pool filter drops it on the next read */ }
  const own = poolTexts();
  const out = kpAsk<{ main: string | null; others: { key: string; text: string }[] }>('prune', { raw: own.raw, legacy: own.legacy, public: encodedPublic, others });
  if (out.main !== null) writeLocal(HANDSHAKE_POOL_KEY, out.main);
  for (const w of out.others) writeLocal(identityPoolKey(w.key.slice(IDENTITY_MLS_POOL_PREFIX.length)), w.text);
}

/** The own pool's packages that still have their half, and how many to make. */
function offer(deviceId?: string): { pool: string[]; missing: number } {
  return kpAsk<{ pool: string[]; missing: number }>('offer', { ...poolTexts(deviceId), bag: bagText() });
}

/** Liefert den aktuell gecachten Handshake-Pool synchron (öffentliche
 *  KeyPackages, Wire-Form Base64), gefiltert auf solche mit noch vorhandener
 *  privater Hälfte — für den id-Handshake-Versand, ohne WASM. */
export function getHandshakeKeyPackages(deviceId?: string): string[] {
  return offer(deviceId).pool;
}

/** Stellt sicher, dass der Handshake-Pool HANDSHAKE_POOL_TARGET unverbrauchte
 *  eigene KeyPackages enthält: verbrauchte/verwaiste (private Hälfte weg) raus,
 *  fehlende via frischem Batch auffüllen, private Hälften lokal ablegen. WASM
 *  läuft nur beim tatsächlichen Nachlegen. Beim App-Start und nach jedem
 *  Beitritt/Bootstrap aufrufen (fire-and-forget genügt). */
export async function replenishHandshakeKeyPackages(identity: string): Promise<string[]> {
  // Verbrauchte oder verwaiste Einträge entfernen — eine private Hälfte MUSS
  // existieren, sonst kann das Gerät den Beitritt mit diesem KP nicht abschließen.
  // 3301 (H2): `identity` is the own device id the packages name — its pool.
  const got = offer(identity);
  let pool = got.pool;
  const missing = got.missing;
  if (missing > 0) {
    const batch = await generateKeyPackageBatch(identity, missing);
    storePrivatePackages(batch);
    pool = pool.concat(batch.map(b => b.encodedPublic));
  }
  writeHandshakePool(pool, identity);
  // Legacy-Einzel-Key aufräumen, falls noch vorhanden (einmalige Migration).
  try { localStorage.removeItem(LEGACY_HANDSHAKE_KP_KEY); } catch { /* egal */ }
  return pool;
}

// 4407: every id handshake of a peer brings its pool again — mostly the very
// packages already learned. The core keeps its last parse by the stored text
// (another tab writes the same key: a different text parses afresh) and says
// when a pool did not change, so nothing is written then.

function learnedText(): string | null {
  try {
    return localStorage.getItem(LEARNED_KP_KEY);
  } catch {
    return null;
  }
}

/** Legt im id-Handshake empfangene KeyPackages einer Geräte-ID als Pool ab
 *  (Vereinigung mit schon Gelerntem, dedupliziert, auf LEARNED_POOL_CAP
 *  gedeckelt — älteste fliegen bei Überlauf raus). Ändert sich der Pool
 *  dadurch nicht, wird nichts geschrieben (4407). */
export function storeLearnedKeyPackages(peerDeviceId: string, encodedPublics: string[]): void {
  const next = kpAsk<string | null>('learn', { text: learnedText(), peer: peerDeviceId, add: encodedPublics });
  if (next !== null) writeLocal(LEARNED_KP_KEY, next);
}

/** Rückwärtskompatibler Einzel-Eintrag (delegiert an den Pool-Pfad). */
export function storeLearnedKeyPackage(peerDeviceId: string, encodedPublic: string): void {
  if (encodedPublic) storeLearnedKeyPackages(peerDeviceId, [encodedPublic]);
}

/** Konsumiert (entnimmt) EIN gelerntes KeyPackage der Geräte-ID für einen
 *  MLS-Add — je Add ein noch unverbrauchtes (381). FIFO. Liefert `null`, wenn
 *  der Pool leer ist; das Gerät wird dann im nächsten reconcile-Tick (nach
 *  frischem Handshake-Nachschub) nachgezogen. Ersetzt den früheren
 *  Server-Abruf (379e) und das Einzel-KP (381). */
export async function fetchKeyPackageForUser(deviceId: string): Promise<string | null> {
  const got = kpAsk<{ kp: string | null; text: string | null }>('takeLearned', { text: learnedText(), device: deviceId });
  if (got.text !== null) writeLocal(LEARNED_KP_KEY, got.text);
  return got.kp;
}
