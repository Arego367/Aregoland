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

import { localKey } from "@/app/lib/local-store";
import { actCard, queryCard, CoreCard } from "@/app/lib/core/app-core";
export const LEARNED_IDENTITY_KEYS_KEY = localKey("aregoland_learned_identity_keys", {
  stays: "cache",
  why: "Gelernte öffentliche Schlüssel anderer; bei jedem Treffen neu lernbar. Wer hier nirgends mehr vorkommt, geht nach 30 Tagen (6930).",
});

/*
 * 4455c: the store `{<id>: {jwk, name?, ts, sealJwk?, sealAt?}}` and its rules
 * — the name kept or withheld, a checked seal key kept while the identity key
 * stays, a seal cert learned only when it holds and is newer, the key an
 * envelope is sealed to, and the id arithmetic — run in the core's account
 * card (part `sealKeys`, start module, `core/src/cards/account/seal_keys.rs`).
 * Here: the reseal of what a guardian holds when a seal key changed.
 */
function keysAsk<T>(question: Record<string, unknown>): T {
  return queryCard<T>(CoreCard.Account, { sealKeys: question });
}
function keysAct<T>(action: Record<string, unknown>): T {
  return actCard<T>(CoreCard.Account, { sealKeys: action });
}
/** Values cross as JSON text (member order kept). */
function wire(v: unknown): string | undefined {
  return v === undefined ? undefined : JSON.stringify(v);
}

/**
 * Speichert den gelernten Identitäts-Schlüssel einer Gegenseite. Überschreibt
 * einen vorhandenen Eintrag (frischer Anzeigename/Zeitstempel); der Schlüssel
 * selbst bleibt für eine Geräte-ID stabil (self-zertifizierend). Der Aufrufer
 * MUSS vorher geprüft haben, dass `deviceId` die erwartete Pair-Room-Gegenseite
 * ist — `publicKeyJwk` self-zertifiziert ohnehin an die ID. Ohne Namen bleibt
 * der bekannte (374); 2943 (K MED 2): `dropName` — die Gegenseite hält ihren
 * Namen zurück — nimmt auch den gemerkten mit.
 */
export function storeLearnedIdentityKey(
  deviceId: string,
  jwk: JsonWebKey,
  name?: string,
  opts?: { dropName?: boolean },
): void {
  if (!deviceId || !jwk) return;
  keysAct({ op: "store", device: deviceId, jwk: wire(jwk), name, dropName: opts?.dropName ? true : undefined });
}

/**
 * 6930: what was learned about a person goes 30 days after it was last learned
 * or needed — nobody here has them as a contact, in a house, a group, a chat or
 * in anything waiting to be sent. Runs once per start; answers how many went.
 */
export function tidyLearnedKeys(): number {
  return keysAct<number>({ op: "tidy" });
}

/** 3356c: a NEW seal key means what this guardian holds for that device must be resealed. */
function resealFor(deviceId: string): void {
  void import('@/app/lib/guardian-delivery-outbox')
    .then(({ resealHeldDeliveries }) => resealHeldDeliveries(deviceId))
    .catch(() => { /* nothing held, or not my child */ });
}

/**
 * 2952: Eine Siegel-Beglaubigung lernen (Geräte-Liste, Anwesenheit, …). Abgelegt
 * wird nur, was die Prüfung gegen den selbst-zertifizierenden
 * Identitäts-Schlüssel bestätigt — und nur, wenn sie neuer ist als die bekannte.
 * Liefert true, wenn etwas abgelegt wurde.
 */
export async function learnSealCert(deviceId: string, identityJwk: JsonWebKey | null | undefined, cert: unknown): Promise<boolean> {
  if (!deviceId || !identityJwk || !cert) return false;
  const out = keysAct<{ stored: boolean; newSeal: boolean }>({ op: "learnSeal", device: deviceId, identity: wire(identityJwk), cert: wire(cert) });
  if (out.stored && out.newSeal) resealFor(deviceId);
  return out.stored;
}

/**
 * 2952: Auf welchen Schlüssel ein Umschlag an `deviceId` gesiegelt wird. Ist für
 * genau diesen Identitäts-Schlüssel ein geprüfter Siegel-Schlüssel bekannt, der —
 * sonst `identityJwk` unverändert (so wie bisher). Synchron, reine Ablese.
 */
export function getSealingKey(deviceId: string, identityJwk: JsonWebKey): JsonWebKey {
  if (!deviceId || !identityJwk) return identityJwk;
  const seal = keysAsk<string | null>({ q: "sealing", device: deviceId, identity: wire(identityJwk) });
  return seal === null ? identityJwk : JSON.parse(seal) as JsonWebKey;
}

/**
 * 6473n: the verified seal cert this device keeps for `deviceId` and exactly
 * `identityJwk`, or null — handed on in a recommendation (`recSealCert`), since
 * the server gives a stranger no cert. The receiver verifies it again.
 */
export function getLearnedSealCert(deviceId: string, identityJwk: JsonWebKey): unknown {
  if (!deviceId || !identityJwk) return null;
  const c = keysAsk<string | null>({ q: "sealCert", device: deviceId, identity: wire(identityJwk) });
  return c === null ? null : JSON.parse(c) as unknown;
}

/** Gelernter Identitäts-Schlüssel einer Geräte-ID, oder null. */
export function getLearnedIdentityKey(deviceId: string): JsonWebKey | null {
  if (!deviceId) return null;
  const k = keysAsk<string | null>({ q: "learned", device: deviceId });
  return k === null ? null : JSON.parse(k) as JsonWebKey;
}

/** Zuletzt gesehener Anzeigename einer Geräte-ID (Komfort-Cache), oder null. */
export function getLearnedIdentityName(deviceId: string): string | null {
  if (!deviceId) return null;
  const n = keysAsk<string | null>({ q: "learnedName", device: deviceId });
  return n === null ? null : JSON.parse(n) as string;
}

/** Normalisiert eine Geräte-ID auf reines Kleinbuchstaben-Hex (ohne `AC-`/Trenner),
 *  damit alte (`AC-…`, 48-Bit) und neue (24-Hex, 96-Bit) IDs vergleichbar sind.
 *  Exportiert, damit andere ID↔Schlüssel-Prüfungen (z.B. der Verwalter-Freigabe-
 *  Pfad in `applyApprovedContact`, 454af) dieselbe Normalisierung nutzen. */
export function deviceIdHex(id: string): string {
  return keysAsk<string>({ q: "hex", id: id ?? '' });
}

/**
 * The arithmetic behind „does this key belong to this id", on two already
 * derived/claimed strings: both sides normalised through {@link deviceIdHex},
 * and only full 96-bit ids (24 hex) count as self-certifying — mirrors
 * `deviceIdSelfCertifies` in server.js. The earlier 48-bit ids are switched off
 * with the server anchor (374).
 *
 * 1949: ONE arithmetic for the question, not two (the core's
 * `formats::account`). `device-pairing.ts` re-exports it for the callers that
 * already derived the id for another reason. A raw `derived !== claimedId` is
 * none of those doors: it reads a FORMAT difference as a key mismatch, which is
 * exactly what discarded the guardian's acks (1949, finding from 1707ai).
 */
export function deviceIdSelfCertifies(derivedFullId: string, claimedId: string): boolean {
  return keysAsk<boolean>({ q: "selfCertifies", derived: derivedFullId ?? '', claimed: claimedId ?? '' });
}

/**
 * 454r: Checks self-certifying whether `jwk` belongs to the claimed Arego id
 * `deviceId` — the key's fingerprint MUST yield the id, judged by
 * {@link deviceIdSelfCertifies}. Purely local arithmetic — no network, the
 * other side need not be online. Returns false on a mismatch, on too short an
 * id (48-bit) or on a key that cannot be imported.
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
  if (!deviceId || typeof deviceId !== 'string' || !jwk || typeof jwk !== 'object') return false;
  return keysAsk<boolean>({ q: "keyFits", device: deviceId, jwk: wire(jwk) });
}

/**
 * 374 (Punkt 2): Einen Identitäts-Schlüssel lernen, der LIVE im Anwesenheits-
 * Signal mitkam (Server reicht den Anker-Schlüssel eines beobachteten, online
 * Ziels durch). Self-zertifizierend geprüft: der Fingerabdruck des Schlüssels
 * MUSS die behauptete Geräte-ID ergeben, sonst wird er verworfen — so kann ein
 * bösartiger Server keinen fremden Schlüssel unterschieben und damit den
 * Erstkontakt-Namen mitlesen. Liefert true, wenn gelernt wurde.
 */
export async function learnIdentityKeyFromPresence(
  deviceId: string,
  jwk: JsonWebKey,
  name?: string,
): Promise<boolean> {
  if (typeof deviceId !== 'string' || !jwk || typeof jwk !== 'object') return false;
  return keysAct<{ learned: boolean }>({ op: "learnPresence", device: deviceId, jwk: wire(jwk), name }).learned;
}

/**
 * 2952c: a key from a presence answer (`keys`) together with the seal
 * certificate the server sent beside it (`sealCerts`, same ids). The cert is
 * read only as an own entry for exactly `deviceId`, and only after the key
 * passed the fingerprint check; it is verified before it counts, so a cert for
 * another id or a forged one changes nothing. Returns whether the key was
 * learned.
 */
export async function learnPresenceKeyAndSealCert(
  deviceId: string,
  jwk: JsonWebKey,
  sealCerts: Record<string, unknown> | null | undefined,
): Promise<boolean> {
  if (typeof deviceId !== 'string' || !jwk || typeof jwk !== 'object') return false;
  const out = keysAct<{ learned: boolean; newSeal: boolean }>({ op: "learnPresence", device: deviceId, jwk: wire(jwk), certs: sealCerts && typeof sealCerts === 'object' ? wire(sealCerts) : undefined });
  if (out.newSeal) resealFor(deviceId);
  return out.learned;
}
