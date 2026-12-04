/**
 * Gerät-per-QR-zu-Konto-Pairing (Aufgabe 503e, Card 2.5.x / 10.x)
 *
 * Ein NEUES Gerät tritt einem BESTEHENDEN Konto bei, ohne den Account-Anker
 * (eudi_hash) abzutippen. Richtung: das neue Gerät ZEIGT den QR, das bestehende
 * Gerät SCANNT.
 *
 * 580 — schlanker QR: Der QR trug früher den vollen `publicKeyJwk` als JSON
 * (~250 Byte → QR-Version 10, 57×57 Module, oft nicht scanbar). Jetzt steht im
 * QR nur ein kompakter String `ADP1:<deviceId>:<rohPunkt-base64url>`: der
 * öffentliche EC-Punkt als 65 rohe Bytes statt als verbose JWK-JSON. Das halbiert
 * die Datenmenge (~117 Byte → QR-Version 6, 41×41 Module). Die Sicherheit bleibt
 * exakt gleich: derselbe öffentliche Schlüssel reist mit, die Selbst-Zertifizierung
 * (deviceId == Fingerabdruck des Schlüssels) wird unverändert geprüft. Die
 * `deviceId`-Zeichenkette MUSS mitreisen (nicht aus dem Schlüssel abgeleitet
 * werden): sie ist sowohl der Inbox-Routing-Schlüssel als auch die HKDF-Domäne der
 * Anker-Verschlüsselung, und App-Geräte (blankes Hex) und Nest-Geräte (AC-Format)
 * nutzen unterschiedliche Schreibweisen desselben Fingerabdrucks. Das alte
 * JSON-Format wird beim Parsen weiter akzeptiert (Übergang).
 *
 * Ablauf:
 *  1. Neues Gerät (Onboarding): zeigt einen QR mit NUR seiner öffentlichen
 *     Identität (deviceId + publicKey, kein Geheimnis) und lauscht auf der
 *     eigenen Inbox (`inbox:<deviceId>`) auf den Anker.
 *  2. Bestehendes Gerät (Einstellungen → Geräte): scannt den QR, prüft per
 *     Selbst-Zertifizierung (deviceId == Fingerabdruck des publicKey), ver-
 *     schlüsselt den eigenen Account-Anker (eudi_hash) ZUSAMMEN mit dem
 *     Konto-Geheimnis (account-secret.ts, 662 — der client-only Seed für Sync-
 *     und Cloud-Backup-Schlüssel) Ende-zu-Ende gegen den publicKey des neuen
 *     Geräts (PWCv1 / cross-owner-crypto) und stellt beides per Inbox-Relay über
 *     dessen deviceId zu. Der Server sieht NUR Ciphertext — dieser ECDH-Umschlag
 *     ist der EINZIGE Kanal, über den das Konto-Geheimnis reisen darf (der
 *     Geräte-Sync-Kanal wäre vor der Kopplung noch nicht vertrauenswürdig).
 *  3. Neues Gerät entschlüsselt den Anker, holt mit `recoverByEudiHash` den
 *     Konto-Stand und verknüpft sich per `addThisDeviceToEudi` (→ /identity/link,
 *     signiert mit sich selbst). Der Server propagiert dabei automatisch
 *     Verwalter + FSK bei Kind-Konten (propagateGuardianToNewDevice, 503b).
 *
 * EISERNE REGELN: (1) Server speichert nichts — der Anker reist nur verschlüsselt
 * über den reinen Inbox-Relay (kein Puffer). (2) Eigenbau — kein neuer Fremd-Code:
 * QR-Erzeugung über unseren eigenen Generator (`lib/qr-encode.ts`, ISO/IEC 18004),
 * QR-Scan über unseren eigenen Leser `qr-scanner.ts` (992b), Krypto über den
 * bestehenden PWCv1-Pfad (cross-owner-crypto.ts).
 */

import { type UserIdentity, type PersonLinkVoucher, loadIdentity, getEudiHash, getSigningKey, ensureEudiHashRegistered, signPersonVoucher, personVoucherOf } from "@/app/auth/identity";
import { ensureAccountSecret } from "@/app/auth/account-secret";
import { getAccountProofRecord } from "@/app/auth/account-proof-fp";
import { deriveDeviceIdFromJwk, signData } from "@/app/auth/crypto";
import { deviceIdSelfCertifies } from "@/app/lib/learned-identity-keys";
import { encryptStringForRecipient, decryptStringFromSender } from "@/app/lib/cross-owner-crypto";
import { relayToInbox } from "@/app/lib/inbox-relay";
import { newAckNonce, rememberAckNonce, ackProof, judgeAck, judgeJoinedId, joinedKeyProofData, DEVICE_ADD_ACK_DOMAIN, DEVICE_ADD_JOINED_DOMAIN } from "@/app/lib/pairing-ack-proof";
import { newPairCode } from "@/app/lib/pairing-code-gate";
import { CoreCard, CoreRefused, queryCard, whenCards } from "@/app/lib/core/app-core";
import { stampAregoCode, parseAregoCode } from "@/app/lib/arego-code";
import { ensureDeviceSealKey, getOpeningKey } from "@/app/lib/device-seal-key";
import type { WitnessedGuardianIds } from "@/app/lib/guardian-witness";
import { requestDeviceHold } from "@/app/lib/device-hold";

/** Legacy-Präfix des kompakten Geräte-Koppel-Codes (580): `ADP1:<id>:<key>`.
 *  Seit 582c trägt der erzeugte Code stattdessen das einheitliche Typ-Kennzeichen
 *  `AG1d:` (arego-code.ts, stampAregoCode("device", …)) — derselbe Rumpf
 *  `<deviceId>:<rohPunkt-b64url>`, nur das Insel-Präfix `ADP1` ist weg. Das alte
 *  `ADP1:`-Format wird beim Parsen weiter akzeptiert (Übergang). */
const QR_COMPACT_SCHEME = "ADP1";
/** Alt-Format (JSON) — nur noch beim Parsen für den Übergang akzeptiert. */
const QR_KIND_LEGACY = "aregoland-device-add";
const ANCHOR_VERSION = 1;

/** Inbox-Relay-Nachrichtentyp für den verschlüsselten Account-Anker. */
export const DEVICE_ADD_ANCHOR_TYPE = "device_add_anchor";
/** CustomEvent, das der Inbox-Listener beim Empfang feuert (Onboarding hört zu). */
export const DEVICE_ADD_ANCHOR_EVENT = "aregoland-device-add-anchor";

/** Inbox-Relay-Nachrichtentyp für die Empfangs-Bestätigung des neuen Geräts an
 *  das scannende Gerät (582i — „Anker ist angekommen und Kopplung vollzogen"). */
export const DEVICE_ADD_ACK_TYPE = "device_add_anchor_ack";
/** CustomEvent, das der Inbox-Listener beim Empfang der Bestätigung feuert (das
 *  scannende Gerät hört zu, um echten Erfolg statt nur „abgeschickt" zu zeigen). */
export const DEVICE_ADD_ACK_EVENT = "aregoland-device-add-anchor-ack";

/** Öffentliche Identität, die im QR des neuen Geräts steckt. */
export interface DeviceAddQr {
  deviceId: string;
  publicKeyJwk: JsonWebKey;
  /**
   * 876y: Öffentlicher SIEGEL-Schlüssel des neuen Geräts (optionaler dritter
   * Code-Teil). Nur Geräte mit HARDWARE-Identität (Android-Keystore/WebAuthn)
   * senden ihn: ihr Identitäts-Schlüssel verlässt die Hardware nie, mit ihm ist
   * clientseitig kein ECDH möglich — der Umschlag muss darum gegen diesen
   * Software-Schlüssel verschlossen werden ({@link device-seal-key}). Fehlt er
   * (Software-Identität, Alt-Code), gilt unverändert der Identitäts-Schlüssel.
   */
  sealPublicKeyJwk?: JsonWebKey;
}

/**
 * Normalisiert eine Geräte-ID auf reines Kleinbuchstaben-Hex (ohne `AC-`-Präfix
 * und Gruppen-Bindestriche). Spiegelt die Server-Logik (`deviceIdHex`), damit die
 * Selbst-Zertifizierung clientseitig dieselbe Gleichheit prüft.
 */
export function deviceIdHex(id: string): string | null {
  if (typeof id !== "string") return null;
  const hex = id.replace(/^AC-/i, "").replace(/-/g, "").toLowerCase();
  return hex.length > 0 && /^[0-9a-f]+$/.test(hex) ? hex : null;
}

/**
 * Checks whether `claimedId` is the full 96-bit fingerprint of `derivedFullId`
 * (24 hex, both sides normalised) — mirrors `deviceIdSelfCertifies` of the
 * server. With it no foreign key can be slipped under a claimed id.
 *
 * 1949: the arithmetic no longer stands here but in `learned-identity-keys.ts`,
 * beside `isKeySelfCertifying` — one question, one answer. Re-exported under the
 * old name so the callers that already derived the id for another reason (the
 * curve check in `deriveDeviceIdFromJwk`) stay untouched.
 */
export { deviceIdSelfCertifies };

/** base64url (ohne Padding) ↔ rohe Bytes — kein `+`/`/`/`=`, damit der Code als
 *  eine Zeile sauber in QR (Byte-Modus) UND in das Einfüge-Feld passt. */
export function bytesToBase64Url(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

export function base64UrlToBytes(b64url: string): Uint8Array {
  const pad = (4 - (b64url.length % 4)) % 4;
  const b64 = b64url.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat(pad);
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Auf genau 32 Byte bringen (P-256-Koordinate ist fest 32 Byte; defensiv gegen
 *  führend-gekürzte oder über-lange Eingaben). */
function to32(b: Uint8Array): Uint8Array {
  if (b.length === 32) return b;
  if (b.length > 32) return b.slice(b.length - 32);
  const out = new Uint8Array(32);
  out.set(b, 32 - b.length);
  return out;
}

/** ECDSA-P-256-Public-JWK → roher unkomprimierter EC-Punkt (65 Byte: 0x04|X|Y). */
function rawPointFromJwk(jwk: JsonWebKey): Uint8Array {
  const x = to32(base64UrlToBytes(String(jwk.x ?? "")));
  const y = to32(base64UrlToBytes(String(jwk.y ?? "")));
  const raw = new Uint8Array(65);
  raw[0] = 0x04;
  raw.set(x, 1);
  raw.set(y, 33);
  return raw;
}

/** Roher EC-Punkt (65 Byte) → Public-JWK. null, wenn die Länge/Form nicht stimmt. */
export function jwkFromRawPoint(raw: Uint8Array): JsonWebKey | null {
  if (raw.length !== 65 || raw[0] !== 0x04) return null;
  return {
    kty: "EC",
    crv: "P-256",
    x: bytesToBase64Url(raw.slice(1, 33)),
    y: bytesToBase64Url(raw.slice(33, 65)),
    ext: true,
    key_ops: ["verify"],
  };
}

/**
 * Neues Gerät: kompakter QR-/Koppel-Code mit NUR der öffentlichen Identität.
 * Kein Geheimnis — der Private-Key bleibt auf dem Gerät, der Anker wird gegen den
 * Public-Key verschlüsselt zugestellt. Format: `AG1d:<deviceId>:<rohPunkt-b64url>`
 * (582c — einheitliches Typ-Kennzeichen statt Insel-Präfix; 580 — schlank statt
 * JWK-JSON, siehe Datei-Kopf). Der Rumpf bleibt `<deviceId>:<rohPunkt-b64url>`.
 */
export async function buildDeviceAddQrPayload(identity: UserIdentity): Promise<string> {
  const raw = rawPointFromJwk(identity.publicKeyJwk);
  const body = `${identity.deviceId}:${bytesToBase64Url(raw)}`;
  // 876y: Hat dieses Gerät KEINEN verwendbaren Software-Schlüssel (Android-
  // Keystore / WebAuthn), kann es einen ECDH-Umschlag gegen seinen Identitäts-
  // Schlüssel nicht öffnen — die Kopplung scheiterte dort IMMER still. Dann
  // reist zusätzlich der öffentliche Siegel-Schlüssel mit, als dritter Teil.
  // Geräte mit Software-Identität senden den unveränderten zweiteiligen Code:
  // dort ändert sich nichts, alte Scanner lesen ihn weiter wie bisher.
  if (!identity.privateKeyJwk) {
    const seal = await ensureDeviceSealKey();
    const sealRaw = rawPointFromJwk(seal.publicKeyJwk);
    return stampAregoCode("device", `${body}:${bytesToBase64Url(sealRaw)}`);
  }
  return stampAregoCode("device", body);
}

/**
 * Bestehendes Gerät: scannt den QR, parst ihn und prüft die Selbst-Zertifizierung
 * (deviceId == Fingerabdruck des publicKey). Akzeptiert das einheitliche Format
 * (`AG1d:…`, 582c), das alte kompakte (`ADP1:…`, 580) und — ganz alt — das
 * JSON-Format. Gibt die geprüfte öffentliche Identität zurück oder null bei
 * ungültigem/fremdem Code.
 */
export async function parseDeviceAddQrPayload(scanned: string): Promise<DeviceAddQr | null> {
  const trimmed = scanned.trim();
  // 582c: einheitliches Typ-Kennzeichen — Rumpf ist `<deviceId>:<rohPunkt-b64url>`.
  const arego = parseAregoCode(trimmed);
  if (arego?.type === "device") return parseCompactDeviceAddBody(arego.body);
  // Legacy 580: `ADP1:<deviceId>:<rohPunkt-b64url>` — Präfix abschneiden, dann gleicher Rumpf.
  if (trimmed.startsWith(`${QR_COMPACT_SCHEME}:`)) {
    return parseCompactDeviceAddBody(trimmed.slice(QR_COMPACT_SCHEME.length + 1));
  }
  return parseLegacyJsonDeviceAddCode(trimmed);
}

/** Kompakter Rumpf `<deviceId>:<rohPunkt-b64url>` (ohne Typ-/Schema-Präfix).
 *  Rekonstruiert den Public-Key aus dem rohen EC-Punkt und prüft die
 *  Selbst-Zertifizierung. Geteilt von `AG1d:` (582c) und `ADP1:` (580).
 *  876y: zwei Teile = Software-Identität, drei = zusätzlich der öffentliche
 *  Siegel-Schlüssel eines Hardware-Geräts; ein kaputter Siegel-Teil fällt weg,
 *  der gültige Code bleibt. Seit 3642o im Kern (`device_code` in
 *  `core/src/cards/account/pairing.rs`), die Antwort als JSON-Text. */
async function parseCompactDeviceAddBody(body: string): Promise<DeviceAddQr | null> {
  await whenCards();
  const text = queryCard<string | null>(CoreCard.Account, { pairing: { q: "deviceCode", body } });
  return text ? (JSON.parse(text) as DeviceAddQr) : null;
}

/** Altes Format: JSON `{kind:"aregoland-device-add", deviceId, publicKeyJwk}`. */
async function parseLegacyJsonDeviceAddCode(s: string): Promise<DeviceAddQr | null> {
  let obj: unknown;
  try {
    obj = JSON.parse(s);
  } catch {
    return null;
  }
  if (!obj || typeof obj !== "object") return null;
  const rec = obj as Record<string, unknown>;
  if (rec.kind !== QR_KIND_LEGACY) return null;
  const deviceId = typeof rec.deviceId === "string" ? rec.deviceId : null;
  const publicKeyJwk =
    rec.publicKeyJwk && typeof rec.publicKeyJwk === "object"
      ? (rec.publicKeyJwk as JsonWebKey)
      : null;
  if (!deviceId || !publicKeyJwk) return null;
  let derived: string;
  try {
    derived = await deriveDeviceIdFromJwk(publicKeyJwk);
  } catch {
    return null;
  }
  if (!deviceIdSelfCertifies(derived, deviceId)) return null;
  return { deviceId, publicKeyJwk };
}

/**
 * Bestehendes Gerät: verschlüsselt den eigenen Account-Anker (eudi_hash) samt
 * Konto-Geheimnis (662) Ende-zu-Ende gegen den publicKey des neuen Geräts und
 * stellt beides per Inbox-Relay über dessen deviceId zu. Der Server sieht nur
 * Ciphertext und vermittelt nur live (kein Puffer). Wirft, wenn dieses Gerät
 * keinen Account-Anker hat (noch kein EUDI).
 *
 * `account_secret` ist ein ADDITIVES Feld im v1-Umschlag: ältere Empfänger
 * ignorieren es (sie prüfen nur v + eudi_hash), neue übernehmen es — beide
 * Richtungen bleiben koppelbar.
 */
export async function sendAccountAnchorToNewDevice(target: DeviceAddQr): Promise<string> {
  const self = loadIdentity();
  if (!self) throw new Error("device_pairing_no_identity");
  // Support #88: Bevor der Anker rausgeht, muss der SERVER das eigene Konto
  // kennen — sonst findet das neue Gerät es via /eudi/recover nicht und bleibt
  // auf seinem eigenen (fälschlich angelegten) Konto sitzen. registerEudiHash
  // meldet den Anker nur einmalig best-effort; schlug das damals fehl, blieb er
  // rein lokal. Hier gegen den Server prüfen und nachmelden (offline No-op).
  // Zentral im gemeinsamen Sende-Kanal → deckt beide Sender (AddDeviceByQrCard
  // UND den Haupt-Scanner QRCodeScreen) ab.
  await ensureEudiHashRegistered();
  const eudiHash = getEudiHash();
  if (!eudiHash) throw new Error("device_pairing_no_eudi_hash");
  // 1951b: Erst fragen, dann zustellen. Entscheidet bei diesem Konto ein
  // Verwalter (Kind unter 12), wirft das hier `DeviceHeldError`, und weder Anker
  // noch Konto-Geheimnis verlassen das Gerät — ein späteres Nein wäre sonst
  // wertlos (S15). Ohne Antwort des Servers wirft es auch: keine Antwort ist ein
  // Nein (S10), und koppeln ginge ohne Server ohnehin nicht. Hier und nicht bei
  // den Aufrufern, damit kein Sende-Weg an der Frage vorbeiführt (S12).
  await requestDeviceHold(target);
  // Das scannende Gerät ist die Quelle der Wahrheit fürs Konto-Geheimnis —
  // fehlt es noch (Bestandsgerät direkt nach dem Update), wird es hier erzeugt.
  const accountSecret = ensureAccountSecret();
  // 3642o: Zahl und Urteil liegen im Kartenmodul des Kerns — erst wenn es steht.
  await whenCards();
  // 1301u: `ack_nonce` — additives Feld. Nur das Zielgerät kann es lesen, und
  // seine Bestätigung beweist damit, dass SIE von ihm kommt (pairing-ack-proof.ts).
  const ackNonce = newAckNonce();
  rememberAckNonce("device", target.deviceId, ackNonce);
  // 1301ab: der Kurzcode — der Koppler ZEIGT ihn, der Mensch tippt ihn am neuen
  // Gerät. Wer nur den QR gesehen hat, kennt ihn nicht (pairing-code-gate.ts).
  const pairCode = newPairCode();
  // 2941cq: the account's proof fingerprint rides along (additive field, older
  // receivers ignore it) — the new device refuses a suspension with another one.
  // Without the reveals: a fresh device has nothing to replace, and the anchor
  // stays small.
  const proofRec = getAccountProofRecord();
  // 5356o: a v:2 record rides without its chain — a new device takes the
  // first record it gets; the chain only matters to devices that hold one.
  const proofFp = !proofRec ? null : proofRec.v === 2 ? { ...proofRec, links: [] } : { ...proofRec, reveals: [] };
  // 5713: this device vouches for the shown id — the server takes a further
  // person device of the account only with it (additive, older receivers ignore it).
  const linkProof = await signPersonVoucher(self, target.deviceId, eudiHash, "person");
  const anchor = JSON.stringify({ v: ANCHOR_VERSION, eudi_hash: eudiHash, account_secret: accountSecret, ack_nonce: ackNonce, pair_code: pairCode, ...(proofFp ? { proof_fp: proofFp } : {}), link_proof: linkProof });
  // 876y: Gegen den SIEGEL-Schlüssel verschließen, wenn das Ziel einen mitgeschickt
  // hat (Hardware-Identität — mit deren Schlüssel kann es clientseitig kein ECDH).
  // Sonst unverändert gegen den Identitäts-Schlüssel. Die HKDF-Domäne bleibt in
  // beiden Fällen die Geräte-ID, beide Seiten rechnen also dasselbe.
  const sealed = await encryptStringForRecipient(
    target.deviceId, target.sealPublicKeyJwk ?? target.publicKeyJwk, anchor,
  );
  relayToInbox(target.deviceId, {
    type: DEVICE_ADD_ANCHOR_TYPE,
    sealed,
    from: self.deviceId,
  });
  return pairCode;
}

/**
 * Verwalter-Gerät: stellt dem Ersatz-Handy eines KINDES den Anker von dessen
 * Konto zu (876). Gegenstück zu {@link sendAccountAnchorToNewDevice}, aber für ein
 * FREMDES Konto — der Verwalter koppelt nicht sein eigenes Gerät, sondern setzt
 * das neue Handy seines Kindes zurück auf dessen bestehendes Konto.
 *
 * Zwei bewusste Unterschiede zum Selbst-Koppeln:
 *  * **Kein `account_secret`.** Der Verwalter besitzt das Konto-Geheimnis des
 *    Kindes nicht (und darf es nicht besitzen — sonst könnte er Kind-Inhalte
 *    entschlüsseln, Grundsatz 2.5.1). Das Feld ist additiv; der Empfänger kommt
 *    ohne aus und erzeugt sich beim Boot ein eigenes. Folge, ehrlich benannt: die
 *    alten Inhalte des Kindes kommen NICHT zurück, nur seine Identität.
 *  * **`guardian_ids` reisen mit — aber nur bezeugte.** Ein frisches Ersatzgerät
 *    hat keinen Anker-Satz (834) und — mangels Geschwister-Gerät — keinen Weg,
 *    ihn per Geräte-Abgleich zu lernen. Diese Liste ist darum das, woraus es
 *    seinen Anker-Satz überhaupt erst bildet; wer sie füllt, bestimmt, wer auf
 *    dem Kind-Handy Verwalter werden kann.
 *
 *    Der QR-Scan bezeugt nur das ZIELGERÄT, nicht welche Verwalter echt sind.
 *    Und die Server-Liste (`guardian_1/2` aus {@link fetchChildAccountAnchor})
 *    darf nicht die Quelle sein: dann füllte der Server beide Seiten der
 *    Schnittmenge, ein bösartiger Server setzte eine fremde Kennung in den
 *    zweiten Platz (gemessen, Tester 1628m). Darum nimmt diese Funktion keine
 *    `string[]`, sondern nur {@link WitnessedGuardianIds} — die entstehen allein
 *    in `guardian-witness.ts`, als Schnittmenge aus Server-Liste und dem, was
 *    DIESES Gerät selbst kennt (eigene Geräte, Familien-Runde des Kindes, eigene
 *    Zustimmung). Eine rohe Liste übersetzt nicht (**S12**).
 */
export async function sendChildAccountAnchorToNewDevice(
  target: DeviceAddQr,
  childAnchor: string,
  guardianIds: WitnessedGuardianIds,
): Promise<string> {
  const self = loadIdentity();
  if (!self) throw new Error("device_pairing_no_identity");
  const anchorValue = childAnchor.trim();
  if (!anchorValue) throw new Error("device_pairing_no_eudi_hash");
  // 1301u: siehe sendAccountAnchorToNewDevice.
  await whenCards();
  const ackNonce = newAckNonce();
  rememberAckNonce("device", target.deviceId, ackNonce);
  // 1301ab: beim Ersatzgerät eines Kindes am dringendsten — hier reisen die
  // Verwalter-Kennungen mit, die das Gerät als bezeugt einträgt (1752: nur die,
  // die dieses Gerät selbst bezeugt hat).
  const pairCode = newPairCode();
  // 5713: the guardian's voucher — the server counts it only while the guardian
  // decides the child's devices (under 12); from 12 on the child pairs itself.
  const linkProof = await signPersonVoucher(self, target.deviceId, anchorValue, "guardian");
  const anchor = JSON.stringify({
    v: ANCHOR_VERSION,
    link_proof: linkProof,
    eudi_hash: anchorValue,
    guardian_ids: guardianIds.filter((g) => typeof g === "string" && g.length > 0),
    ack_nonce: ackNonce,
    pair_code: pairCode,
  });
  // 876y: Gegen den SIEGEL-Schlüssel verschließen, wenn das Ziel einen mitgeschickt
  // hat (Hardware-Identität — mit deren Schlüssel kann es clientseitig kein ECDH).
  // Sonst unverändert gegen den Identitäts-Schlüssel. Die HKDF-Domäne bleibt in
  // beiden Fällen die Geräte-ID, beide Seiten rechnen also dasselbe.
  const sealed = await encryptStringForRecipient(
    target.deviceId, target.sealPublicKeyJwk ?? target.publicKeyJwk, anchor,
  );
  relayToInbox(target.deviceId, {
    type: DEVICE_ADD_ANCHOR_TYPE,
    sealed,
    from: self.deviceId,
  });
  return pairCode;
}

/**
 * Neues Gerät: bestätigt dem scannenden Gerät, dass der Account-Anker ankam UND
 * die Kopplung lokal vollzogen ist (582i). Reiner Live-Relay an dessen Inbox —
 * der Server puffert nichts, sieht nur die Geräte-IDs (kein Inhalt). `scannerId`
 * ist das `from` aus der Anker-Nachricht (die ID des scannenden Geräts).
 *
 * Hintergrund: Der Anker-Versand selbst ist best-effort (kein Zustell-Beleg). Ohne
 * diese Rückmeldung würde das scannende Gerät „Gerät gekoppelt" zeigen, obwohl das
 * neue Gerät offline war und nichts empfangen hat. Erst diese Bestätigung belegt
 * den echten Empfang.
 *
 * 601: `ackDeviceId` ist die Geräte-ID, auf die das scannende Gerät WARTET — das
 * ist die ID aus dem gescannten QR (die ursprüngliche Onboarding-ID dieses Geräts).
 * Sie MUSS explizit mitgegeben werden, weil die Kopplung (`addThisDeviceToEudi`)
 * diesem Gerät vorher eine NEUE Identität (neue Geräte-ID) gibt: ohne den Parameter
 * trüge die Bestätigung die neue ID, die das scannende Gerät nicht erwartet — der
 * Abgleich (`waitForAccountAnchorAck`) schlüge fehl und es bliebe fälschlich bei
 * „Noch nicht bestätigt". Fehlt der Parameter, fällt es defensiv auf die aktuelle
 * Identität zurück.
 *
 * 602: `onSent` (optional) feuert, sobald die Bestätigung tatsächlich über die WS
 * rausging — das neue Gerät startet danach per Reload neu (Konto-Anker aufgreifen),
 * und der Reload darf den Ack-Versand nicht abwürgen.
 */
export function sendAccountAnchorAck(scannerId: string, ackDeviceId?: string, onSent?: () => void, ackNonce?: string | null): void {
  const self = loadIdentity();
  const from = ackDeviceId || self?.deviceId;
  if (!from || !scannerId) return;
  // 1989s: UND unter welcher Kennung dieses Gerät dem Konto wirklich beigetreten
  // ist. `from` ist die Kennung aus dem QR — die Onboarding-Identität, die
  // `addThisDeviceToEudi` gerade durch eine neue ersetzt hat. Das koppelnde
  // Gerät schrieb bis hierher jene alte Kennung in seine Konto-Liste, also ein
  // Gerät, das es unter diesem Konto nie gibt (gemessen 1989s). Die neue reist
  // mit eigenem Beweis über dieselbe Zahl; ohne Zahl geht sie gar nicht mit,
  // dann schreibt der Koppler nichts auf.
  // 1301u: Mit Zahl aus dem Anker geht der Beweis mit. Ohne (ein Anker eines
  // älteren Kopplers) bestätigt das Gerät wie bisher — der Koppler nimmt das in
  // der Übergangszeit an. Scheitert das Rechnen, geht die Bestätigung trotzdem
  // raus: eine gelungene Kopplung darf daran nicht als gescheitert enden.
  void (async () => {
    let proof: string | null = null;
    if (ackNonce) {
      try { proof = await ackProof(DEVICE_ADD_ACK_DOMAIN, ackNonce, scannerId, from); } catch { proof = null; }
    }
    let joined: { device_id: string; public_key_jwk: JsonWebKey; proof: string; key_proof: string } | null = null;
    const jetzt = loadIdentity();
    if (ackNonce && jetzt?.deviceId && jetzt.publicKeyJwk && jetzt.deviceId !== from) {
      try {
        joined = {
          device_id: jetzt.deviceId,
          public_key_jwk: jetzt.publicKeyJwk,
          proof: await ackProof(DEVICE_ADD_JOINED_DOMAIN, ackNonce, scannerId, jetzt.deviceId),
          // 1989y: und der Besitz-Nachweis mit dem NEUEN Schlüssel. Ohne ihn
          // könnte dieses Gerät eine fremde, öffentliche Kennung nennen — und das
          // Kind verschlösse seine Meldungen für einen Fremden.
          key_proof: await signData(getSigningKey(jetzt), joinedKeyProofData(scannerId, from, jetzt.deviceId)),
        };
      } catch { joined = null; }
    }
    relayToInbox(scannerId, {
      type: DEVICE_ADD_ACK_TYPE,
      from,
      ...(proof ? { proof } : {}),
      ...(joined ? { joined } : {}),
    }, onSent);
  })();
}

/**
 * 1989y — WELCHE FELDER DER BESTÄTIGUNG WEITERREISEN. Eine Stelle, und sie steht
 * neben dem Sender und dem Verbraucher (**A22**).
 *
 * Der Inbox-Listener baute diese Antwort aus einer Weiss-Liste mit zwei
 * Schlüsseln. Als 1989s ein drittes Feld hinzufügte, fiel es genau dort
 * heraus — unterschrieben, geprüft, den ganzen Weg getragen und im letzten
 * Schritt vor dem Code, der es braucht, weggeworfen (gemessen 1989y: die
 * Kopplung meldete Erfolg, und die eigene Konto-Liste blieb leer). Eine
 * Weiss-Liste in einer Datei und ihr Verbraucher in einer anderen laufen
 * auseinander, ohne dass irgendetwas rot wird.
 *
 * Darum liegt die Abbildung jetzt hier: wer den Sender ändert, sieht sie, und
 * wer das Feld verbraucht, steht daneben. Der Listener ruft nur noch.
 */
export interface DeviceAddAckDetail {
  from: string | null;
  proof: string | null;
  /** Roh durchgereicht — geprüft wird es in {@link beitretendesGeraetMerken}. */
  joined: unknown;
}

export function deviceAddAckDetail(msg: Record<string, unknown>): DeviceAddAckDetail {
  return {
    from: typeof msg.from === "string" ? msg.from : null,
    proof: typeof msg.proof === "string" ? msg.proof : null,
    joined: msg.joined ?? null,
  };
}

/**
 * 1989s — Das beigetretene Gerät in die EIGENE Konto-Liste schreiben, wenn die
 * Bestätigung es beglaubigt nennt.
 *
 * Drei Bedingungen, und jede hält etwas anderes: der Beweis über die eigene
 * Domäne ({@link judgeJoinedId}) bindet die Kennung an die Zahl, die nur das
 * echte Ziel lesen konnte — ein Vermittler kann sie also nicht tauschen; die
 * Selbst-Zertifizierung in `recordPairedAccountDevice` bindet den Schlüssel an
 * die Kennung; und ohne `joined` wird NICHTS geschrieben — das ist ein Gerät
 * mit älterer App, und dann gilt, was vor 1989m galt (**S15**, **P18**).
 */
/**
 * 1989y: Does the joined device hold the key it names? Its `key_proof` is a
 * signature with that key over {@link joinedKeyProofData}.
 */
export async function joinedKeyHolds(
  scannerId: string,
  qrTargetId: string,
  joinedId: string,
  key: unknown,
  keyProof: unknown,
): Promise<boolean> {
  // 3906d: checked in the core's account card (part `pairing`), a WebAuthn
  // hull by the strict DER of 3642ag item 7.
  try {
    await whenCards();
    return queryCard<boolean>(CoreCard.Account, {
      pairing: { q: "joinedHolds", scanner: scannerId, qrTarget: qrTargetId, joined: joinedId, key, proof: keyProof },
    });
  } catch { return false; }
}

async function beitretendesGeraetMerken(
  scannerId: string,
  qrTargetId: string,
  detail: { joined?: unknown } | null | undefined,
): Promise<void> {
  const joined = detail?.joined as
    { device_id?: unknown; public_key_jwk?: unknown; proof?: unknown; key_proof?: unknown } | undefined;
  const id = typeof joined?.device_id === "string" ? joined.device_id : "";
  const key = joined?.public_key_jwk;
  if (!id || !key || typeof key !== "object") return;
  if ((await judgeJoinedId(scannerId, qrTargetId, id, joined?.proof)) !== "accept") {
    console.warn("[1989s] Beigetretene Kennung ohne gültigen Beweis — nichts eingetragen");
    return;
  }
  // 1989y: … und sie muss von dem Gerät kommen, dem sie gehört. Der Beweis oben
  // sagt nur, dass das QR-Gerät sie NENNT — eine fremde Kennung samt öffentlichem
  // Schlüssel zu nennen kostet sonst nichts, und das Kind verschlösse seine
  // Meldungen dafür.
  const haeltSchluessel = await joinedKeyHolds(scannerId, qrTargetId, id, key, joined?.key_proof);
  if (!haeltSchluessel) {
    console.warn("[1989y] Beigetretene Kennung ohne Besitz-Nachweis — nichts eingetragen");
    return;
  }
  try {
    const m = await import("@/app/lib/account-devices");
    await m.recordPairedAccountDevice(id, key as JsonWebKey);
  } catch { /* Liste nicht schreibbar — der Geräte-Abgleich holt es nach */ }
}

/**
 * Scannendes Gerät: wartet auf die Empfangs-Bestätigung des erwarteten Zielgeräts
 * (582i). Der Inbox-Listener reicht eingehende Bestätigungen als
 * `DEVICE_ADD_ACK_EVENT` weiter. Liefert `true`, wenn die Bestätigung des
 * erwarteten Geräts innerhalb von `timeoutMs` eintrifft, sonst `false` (das Ziel
 * war vermutlich offline — der Live-Relay puffert nicht, also kam nichts an).
 */
export function waitForAccountAnchorAck(
  target: DeviceAddQr | string,
  timeoutMs = 20000,
): Promise<boolean> {
  if (typeof window === "undefined") return Promise.resolve(false);
  // Der ganze Scan-Gegenstand oder nur seine Kennung — beides geht. Der
  // Koppel-Eintrag hängt seit 1989s NICHT mehr am Gescannten: er entsteht aus
  // dem, was die Bestätigung beglaubigt mitbringt.
  const targetDeviceId = typeof target === "string" ? target : target.deviceId;
  const expected = deviceIdHex(targetDeviceId);
  return new Promise((resolve) => {
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      window.removeEventListener(DEVICE_ADD_ACK_EVENT, handler);
      clearTimeout(timer);
      resolve(ok);
    };
    const handler = (e: Event) => {
      const detail = (e as CustomEvent).detail;
      const from = detail?.from;
      if (typeof from === "string" && expected && deviceIdHex(from) === expected) {
        // 1301u: Ein Beweis, der da ist und nicht aufgeht, kommt von keinem echten
        // Gerät — weiter warten statt Erfolg melden. Seit 1301aq gilt dasselbe
        // für eine Bestätigung ohne Beweis (pairing-ack-proof.ts).
        const scannerId = loadIdentity()?.deviceId ?? "";
        void judgeAck("device", scannerId, targetDeviceId, detail?.proof).then((urteil) => {
          if (urteil === "accept") {
            // 1840: Das neue Gerät steht jetzt unter dem Anker und startet gleich
            // neu. Dieses Gerät lernt es sofort, statt erst im Heiltakt — sonst
            // wartet der Paar-Raum bis zu einer Minute auf seine zweite Seite.
            void import("@/app/lib/device-sync").then((m) => m.refreshOwnDeviceList()).catch(() => {});
            // 1989m/1989s: UND in die eigene Konto-Liste — aber die Kennung, mit
            // der das Gerät dem Konto WIRKLICH beigetreten ist, nicht die aus
            // dem QR. Die Zeile darüber fragt den SERVER, wer zum Konto gehört;
            // diese hier fragt niemanden. Der Unterschied entscheidet, ob ein
            // Vermittler die Zahl in der Kind→Verwalter-Quittung kleinrechnen
            // kann (Deckblatt 1989).
            //
            // 1989s — HIER STAND DIE GESCANNTE KENNUNG, und das war ein Gerät,
            // das es nie gibt: `addThisDeviceToEudi` legt dem Beitretenden eine
            // NEUE Identität an, und nur die steht danach unter dem Anker.
            // Gemessen: die eigene Liste trug ein Phantom, die Zahl sagte 3 bei
            // zwei Geräten, das Kind verschloss einen Umschlag für ein Gerät,
            // das nicht existiert — und EIN ehrlicher App-Start räumte den
            // Eintrag wieder weg (der Server nennt die alte Kennung nie), womit
            // die ganze Reparatur von 1989m dahin war.
            void beitretendesGeraetMerken(scannerId, targetDeviceId, detail);
            finish(true);
          } else console.warn("[1301aq] Kopplungs-Bestätigung ohne gültigen Beweis verworfen");
        });
      }
    };
    window.addEventListener(DEVICE_ADD_ACK_EVENT, handler);
    const timer = setTimeout(() => finish(false), timeoutMs);
  });
}

/**
 * Neues Gerät: entschlüsselt den empfangenen Anker mit dem eigenen Private-Key
 * und gibt eudi_hash + (falls der Sender es schon mitschickt, 662) das
 * Konto-Geheimnis zurück. Wirft, wenn dieses Gerät keinen extrahierbaren
 * Software-Schlüssel hat (Hardware-Schlüssel können nicht per ECDH entschlüsseln)
 * oder der Anker nicht entschlüsselbar/gültig ist.
 */
async function openReceivedAccountAnchor(sealed: string): Promise<{ read: ReadAnchor; plain: string }> {
  const self = loadIdentity();
  if (!self) throw new Error("device_pairing_no_identity");
  // 876y: Ein Gerät mit HARDWARE-Identität (Android-Keystore/WebAuthn) hat keinen
  // Software-Schlüssel und kann mit dem Identitäts-Schlüssel kein ECDH rechnen —
  // hier brach die Kopplung bisher IMMER ab (`device_pairing_no_software_key`),
  // das neue Gerät quittierte nie und der Sender zeigte „beide müssen online
  // sein". Solche Geräte haben ihren Siegel-Schlüssel im Koppel-Code mitgeschickt
  // und öffnen den Umschlag damit. Die HKDF-Domäne bleibt die Geräte-ID.
  const openingKey = getOpeningKey(self);
  if (!openingKey) throw new Error("device_pairing_no_software_key");
  const plain = await decryptStringFromSender(openingKey, self.deviceId, sealed);
  // 3642o: what an opened anchor must carry — the version and the hash — and
  // the form of its optional members (account secret 662, witnessed guardian
  // ids 876, ack nonce 1301u, the short code only in its form 1301ab, the raw
  // proof fingerprint 2941cq) are read in the core (`read_anchor` in
  // `core/src/cards/account/pairing.rs`); the record comes back as JSON text.
  await whenCards();
  let text: string;
  try {
    text = queryCard<string>(CoreCard.Account, { pairing: { q: "readAnchor", plain } });
  } catch (err) {
    if (err instanceof CoreRefused) throw new Error("device_pairing_bad_anchor");
    throw err;
  }
  return { read: JSON.parse(text) as ReadAnchor, plain };
}

type ReadAnchor = { eudiHash: string; accountSecret: string | null; guardianIds: string[]; ackNonce: string | null; pairCode: string | null; proofFp: unknown };

/** Opens a received anchor and reads it (the core's `readAnchor`; its shape is pinned by the native vectors). */
export async function decodeReceivedAccountAnchor(sealed: string): Promise<ReadAnchor> {
  return (await openReceivedAccountAnchor(sealed)).read;
}

/**
 * 5713: the same, plus the sender's voucher for this device's link
 * (`link_proof`, additive; null from older senders). Read here beside the
 * core's record, which does not know the field.
 */
export async function decodeReceivedAccountAnchorWithProof(sealed: string): Promise<ReadAnchor & { linkProof: PersonLinkVoucher | null }> {
  const { read, plain } = await openReceivedAccountAnchor(sealed);
  let linkProof: PersonLinkVoucher | null = null;
  try { linkProof = personVoucherOf((JSON.parse(plain) as { link_proof?: unknown }).link_proof); } catch { linkProof = null; }
  return { ...read, linkProof };
}
