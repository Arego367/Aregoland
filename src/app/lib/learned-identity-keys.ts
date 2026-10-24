/**
 * Aregoland — gelernte Identitäts-Public-Keys (Aufgabe 374, Punkt A).
 *
 * Beim Live-P2P-Verbinden tauschen zwei Geräte im id-Handshake ihre
 * öffentlichen Identitäts-Schlüssel (P-256-ECDSA, `publicKeyJwk`) aus. Bisher
 * wurde der Schlüssel der Gegenseite nur behalten, wenn sie schon ein Kontakt
 * war — sonst sofort verworfen. Für die Cross-Owner-Cloud (1226b) braucht der
 * Haus-Verwalter aber den P-256-Schlüssel eines Haus-MITGLIEDS (kein Kontakt),
 * um eine Datei verschlüsselt für genau dieses Mitglied abzulegen.
 *
 * Statt diesen Schlüssel wie früher aus dem (inzwischen entfallenen)
 * Server-Verzeichnis (`/directory/public-key`) zu ziehen, lernt und speichert die App ihn hier
 * lokal aus dem id-Handshake — rein P2P, nichts auf dem Server. Prinzip
 * „irgendwann beide online → dann gelernt": ist der Schlüssel eines Mitglieds
 * noch nicht gelernt, wartet die Cross-Owner-Freigabe, bis das Mitglied einmal
 * gleichzeitig online war.
 *
 * Der gespeicherte Schlüssel ist self-zertifizierend an die Geräte-ID gebunden
 * (sein Fingerabdruck ergibt die ID, siehe `deriveDeviceIdFromJwk`); die
 * Schreibseite prüft das, bevor sie speichert. Damit kann kein fremder
 * Schlüssel untergeschoben werden.
 */

import { writeLocal, localKey } from "@/app/lib/local-store";
const STORAGE_KEY = localKey("aregoland_learned_identity_keys", {
  stays: "cache",
  why: "Gelernte öffentliche Schlüssel anderer; bei jedem Treffen neu lernbar.",
});

interface LearnedEntry {
  /** Öffentlicher P-256-ECDSA-Schlüssel der Gegenseite (id-Handshake). */
  jwk: JsonWebKey;
  /** Zuletzt gesehener Anzeigename — nur als Komfort-Cache, nicht autoritativ. */
  name?: string;
  /** Zeitpunkt des letzten Lernens (ms). */
  ts: number;
  /**
   * 2952: geprüfter Siegel-Schlüssel eines Hardware-Geräts (`device-seal-key.ts`)
   * — nur abgelegt, nachdem `verifySealCert` gegen `jwk` aufging.
   */
  sealJwk?: JsonWebKey;
  /** 2952: Ausstellungs-Zeitpunkt der Beglaubigung — der neuere gewinnt. */
  sealAt?: number;
}

type LearnedMap = Record<string, LearnedEntry>;

function loadMap(): LearnedMap {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as LearnedMap) : {};
  } catch {
    return {};
  }
}

function saveMap(map: LearnedMap): void {
  writeLocal(STORAGE_KEY, JSON.stringify(map));
}

/**
 * Speichert den gelernten Identitäts-Schlüssel einer Gegenseite. Überschreibt
 * einen vorhandenen Eintrag (frischer Anzeigename/Zeitstempel); der Schlüssel
 * selbst bleibt für eine Geräte-ID stabil (self-zertifizierend). Der Aufrufer
 * MUSS vorher geprüft haben, dass `deviceId` die erwartete Pair-Room-Gegenseite
 * ist — `publicKeyJwk` self-zertifiziert ohnehin an die ID.
 */
export function storeLearnedIdentityKey(
  deviceId: string,
  jwk: JsonWebKey,
  name?: string,
  opts?: { dropName?: boolean },
): void {
  if (!deviceId || !jwk) return;
  const map = loadMap();
  // Vorhandenen Namens-Cache nicht verlieren, wenn beim Lernen kein Name mitkommt
  // (z.B. der reine Schlüssel aus dem Anwesenheits-Signal, 374).
  // 2943 (K MED 2): unless the peer said it withholds its name from us
  // (`nameWithheld` in the id handshake) — then the cached one goes too.
  const keepName = opts?.dropName ? undefined : (name ?? map[deviceId]?.name);
  // 2952: ein geprüfter Siegel-Schlüssel bleibt, solange der Identitäts-Schlüssel derselbe ist.
  const prev = map[deviceId];
  const keepSeal = prev?.sealJwk && sameKey(prev.jwk, jwk)
    ? { sealJwk: prev.sealJwk, ...(prev.sealAt ? { sealAt: prev.sealAt } : {}) }
    : {};
  map[deviceId] = { jwk, ...(keepName ? { name: keepName } : {}), ts: Date.now(), ...keepSeal };
  saveMap(map);
}

function sameKey(a: JsonWebKey | null | undefined, b: JsonWebKey | null | undefined): boolean {
  return !!a && !!b && a.kty === b.kty && a.crv === b.crv && a.x === b.x && a.y === b.y;
}

/**
 * 2952: Eine Siegel-Beglaubigung lernen (Geräte-Liste, Anwesenheit, …). Abgelegt
 * wird nur, was `verifySealCert` gegen den selbst-zertifizierenden
 * Identitäts-Schlüssel bestätigt — und nur, wenn sie neuer ist als die bekannte.
 * Liefert true, wenn etwas abgelegt wurde.
 */
export async function learnSealCert(deviceId: string, identityJwk: JsonWebKey | null | undefined, cert: unknown): Promise<boolean> {
  if (!deviceId || !identityJwk || !cert) return false;
  const known = loadMap()[deviceId];
  if (known && sameKey(known.jwk, identityJwk) && typeof known.sealAt === 'number'
    && typeof (cert as { at?: unknown }).at === 'number' && (cert as { at: number }).at <= known.sealAt) return false;
  const { verifySealCert } = await import('@/app/lib/device-seal-key');
  const verified = await verifySealCert(deviceId, identityJwk, cert);
  if (!verified) return false;
  const map = loadMap();
  const prev = map[deviceId];
  if (prev && sameKey(prev.jwk, identityJwk) && typeof prev.sealAt === 'number' && verified.at <= prev.sealAt) return false;
  map[deviceId] = {
    jwk: prev && sameKey(prev.jwk, identityJwk) ? prev.jwk : identityJwk,
    ...(prev?.name ? { name: prev.name } : {}),
    ts: prev?.ts ?? Date.now(),
    sealJwk: verified.jwk,
    sealAt: verified.at,
  };
  saveMap(map);
  // 3356c: a NEW seal key means what this guardian holds for that device was
  // sealed to its identity key, which a hardware-keyed device cannot open. Only
  // when the seal key itself changed — a newer cert for the same key reseals
  // nothing. Loaded here: the outbox imports this module.
  if (!prev?.sealJwk || !sameKey(prev.sealJwk, verified.jwk)) {
    void import('@/app/lib/guardian-delivery-outbox')
      .then(({ resealHeldDeliveries }) => resealHeldDeliveries(deviceId))
      .catch(() => { /* nothing held, or not my child */ });
  }
  return true;
}

/**
 * 2952: Auf welchen Schlüssel ein Umschlag an `deviceId` gesiegelt wird. Ist für
 * genau diesen Identitäts-Schlüssel ein geprüfter Siegel-Schlüssel bekannt, der —
 * sonst `identityJwk` unverändert (so wie bisher). Synchron, reine Ablese.
 */
export function getSealingKey(deviceId: string, identityJwk: JsonWebKey): JsonWebKey {
  if (!deviceId || !identityJwk) return identityJwk;
  const entry = loadMap()[deviceId];
  return entry?.sealJwk && sameKey(entry.jwk, identityJwk) ? entry.sealJwk : identityJwk;
}

/** Gelernter Identitäts-Schlüssel einer Geräte-ID, oder null. */
export function getLearnedIdentityKey(deviceId: string): JsonWebKey | null {
  if (!deviceId) return null;
  const entry = loadMap()[deviceId];
  return entry?.jwk ?? null;
}

/** Zuletzt gesehener Anzeigename einer Geräte-ID (Komfort-Cache), oder null. */
export function getLearnedIdentityName(deviceId: string): string | null {
  if (!deviceId) return null;
  return loadMap()[deviceId]?.name ?? null;
}

/** Normalisiert eine Geräte-ID auf reines Kleinbuchstaben-Hex (ohne `AC-`/Trenner),
 *  damit alte (`AC-…`, 48-Bit) und neue (24-Hex, 96-Bit) IDs vergleichbar sind.
 *  Exportiert, damit andere ID↔Schlüssel-Prüfungen (z.B. der Verwalter-Freigabe-
 *  Pfad in `applyApprovedContact`, 454af) dieselbe Normalisierung nutzen. */
export function deviceIdHex(id: string): string {
  return (id ?? '').replace(/^AC-/i, '').replace(/-/g, '').toLowerCase();
}

/**
 * The arithmetic behind „does this key belong to this id", on two already
 * derived/claimed strings: both sides normalised through {@link deviceIdHex},
 * and only full 96-bit ids (24 hex) count as self-certifying — mirrors
 * `deviceIdSelfCertifies` in server.js. The earlier 48-bit ids are switched off
 * with the server anchor (374).
 *
 * 1949: this lives HERE, beside {@link isKeySelfCertifying}, so the app holds
 * ONE arithmetic for the question and not two. `device-pairing.ts` re-exports it
 * for the callers that already derived the id for another reason (curve check on
 * import) — same answer, other door. A raw `derived !== claimedId` is none of
 * those doors: it reads a FORMAT difference as a key mismatch, which is exactly
 * what discarded the guardian's acks (1949, finding from 1707ai).
 */
export function deviceIdSelfCertifies(derivedFullId: string, claimedId: string): boolean {
  const derived = deviceIdHex(derivedFullId);
  const claimed = deviceIdHex(claimedId);
  return !!derived && claimed.length === 24 && derived === claimed;
}

/**
 * 454r: Checks self-certifying whether `jwk` belongs to the claimed Arego id
 * `deviceId` — the key's fingerprint MUST yield the id
 * (`deriveDeviceIdFromJwk`), judged by {@link deviceIdSelfCertifies}. Purely
 * local arithmetic — no network, the other side need not be online. Returns
 * false on a mismatch, on too short an id (48-bit) or on a key that cannot be
 * imported.
 *
 * THE one place that answers „does this key fit this id?" — used by live
 * learning (`learnIdentityKeyFromPresence`), by creating a contact from a
 * contact card (QR / short code / sym pairing / request / link / contact_reverse,
 * 454r), and since 1949 by every ownership check that has a jwk in hand: the
 * guardian delivery ack, the contact-revoke ack, the device roster, the contact
 * device roster, the peer bundle store, the space chat author and the founder
 * actor proof. Since the Arego id is the key's fingerprint, a malicious server
 * can put no foreign key under a foreign id (first-contact/ECDH window from
 * 454e/g/p, here already at creation).
 */
export async function isKeySelfCertifying(deviceId: string, jwk: JsonWebKey): Promise<boolean> {
  if (!deviceId || !jwk || typeof jwk !== 'object') return false;
  try {
    const { deriveDeviceIdFromJwk } = await import('@/app/auth/device-id');
    return deviceIdSelfCertifies(await deriveDeviceIdFromJwk(jwk), deviceId);
  } catch {
    return false;
  }
}

/**
 * 374 (Punkt 2): Einen Identitäts-Schlüssel lernen, der LIVE im Anwesenheits-
 * Signal mitkam (Server reicht den Anker-Schlüssel eines beobachteten, online
 * Ziels durch). Self-zertifizierend geprüft (`isKeySelfCertifying`): der
 * Fingerabdruck des Schlüssels MUSS die behauptete Geräte-ID ergeben, sonst wird
 * er verworfen — so kann ein bösartiger Server keinen fremden Schlüssel
 * unterschieben und damit den Erstkontakt-Namen mitlesen. Liefert true, wenn
 * gelernt wurde.
 */
export async function learnIdentityKeyFromPresence(
  deviceId: string,
  jwk: JsonWebKey,
  name?: string,
): Promise<boolean> {
  if (!(await isKeySelfCertifying(deviceId, jwk))) return false;
  storeLearnedIdentityKey(deviceId, jwk, name);
  return true;
}

/**
 * 2952c: a key from a presence answer (`keys`) together with the seal
 * certificate the server sent beside it (`sealCerts`, same ids). The cert is
 * read only as an own entry for exactly `deviceId`, and only after the key
 * passed the fingerprint check; `learnSealCert` verifies its signature, so a
 * cert for another id or a forged one changes nothing. Returns whether the
 * key was learned.
 */
export async function learnPresenceKeyAndSealCert(
  deviceId: string,
  jwk: JsonWebKey,
  sealCerts: Record<string, unknown> | null | undefined,
): Promise<boolean> {
  if (!(await learnIdentityKeyFromPresence(deviceId, jwk))) return false;
  if (sealCerts && typeof sealCerts === 'object' && Object.hasOwn(sealCerts, deviceId)) {
    await learnSealCert(deviceId, jwk, sealCerts[deviceId]);
  }
  return true;
}
