/**
 * Gerät-per-QR-zu-Konto-Pairing (Aufgabe 503e, Card 2.5.x / 10.x)
 *
 * Ein NEUES Gerät tritt einem BESTEHENDEN Konto bei, ohne den Account-Anker
 * (eudi_hash) abzutippen. Richtung: das neue Gerät ZEIGT den QR, das bestehende
 * Gerät SCANNT.
 *
 * Ablauf:
 *  1. Neues Gerät (Onboarding): zeigt einen QR mit NUR seiner öffentlichen
 *     Identität (deviceId + publicKeyJwk, kein Geheimnis) und lauscht auf der
 *     eigenen Inbox (`inbox:<deviceId>`) auf den Anker.
 *  2. Bestehendes Gerät (Einstellungen → Geräte): scannt den QR, prüft per
 *     Selbst-Zertifizierung (deviceId == Fingerabdruck des publicKey), ver-
 *     schlüsselt den eigenen Account-Anker (eudi_hash) Ende-zu-Ende gegen den
 *     publicKey des neuen Geräts (PWCv1 / cross-owner-crypto) und stellt ihn per
 *     Inbox-Relay über dessen deviceId zu. Der Server sieht NUR Ciphertext.
 *  3. Neues Gerät entschlüsselt den Anker, holt mit `recoverByEudiHash` den
 *     Konto-Stand und verknüpft sich per `addThisDeviceToEudi` (→ /identity/link,
 *     signiert mit sich selbst). Der Server propagiert dabei automatisch
 *     Verwalter + FSK bei Kind-Konten (propagateGuardianToNewDevice, 503b).
 *
 * EISERNE REGELN: (1) Server speichert nichts — der Anker reist nur verschlüsselt
 * über den reinen Inbox-Relay (kein Puffer). (2) Eigenbau — kein neuer Fremd-Code:
 * QR über das schon vorhandene react-qr-code / html5-qrcode, Krypto über den
 * bestehenden PWCv1-Pfad (cross-owner-crypto.ts).
 */

import { type UserIdentity, loadIdentity, getEudiHash } from "@/app/auth/identity";
import { deriveDeviceIdFromJwk } from "@/app/auth/crypto";
import { encryptStringForRecipient, decryptStringFromSender } from "@/app/lib/cross-owner-crypto";
import { relayToInbox } from "@/app/lib/inbox-relay";

const QR_KIND = "aregoland-device-add";
const QR_VERSION = 1;
const ANCHOR_VERSION = 1;

/** Inbox-Relay-Nachrichtentyp für den verschlüsselten Account-Anker. */
export const DEVICE_ADD_ANCHOR_TYPE = "device_add_anchor";
/** CustomEvent, das der Inbox-Listener beim Empfang feuert (Onboarding hört zu). */
export const DEVICE_ADD_ANCHOR_EVENT = "aregoland-device-add-anchor";

/** Öffentliche Identität, die im QR des neuen Geräts steckt. */
export interface DeviceAddQr {
  deviceId: string;
  publicKeyJwk: JsonWebKey;
}

/**
 * Normalisiert eine Geräte-ID auf reines Kleinbuchstaben-Hex (ohne `AC-`-Präfix
 * und Gruppen-Bindestriche). Spiegelt die Server-Logik (`deviceIdHex`), damit die
 * Selbst-Zertifizierung clientseitig dieselbe Gleichheit prüft.
 */
function deviceIdHex(id: string): string | null {
  if (typeof id !== "string") return null;
  const hex = id.replace(/^AC-/i, "").replace(/-/g, "").toLowerCase();
  return hex.length > 0 && /^[0-9a-f]+$/.test(hex) ? hex : null;
}

/**
 * Prüft, ob `claimedId` der volle 96-Bit-Fingerabdruck von `derivedFullId` ist
 * (24 Hex, exakte Gleichheit) — spiegelt `deviceIdSelfCertifies` des Servers.
 * Damit kann kein fremder Schlüssel zu einer behaupteten ID untergeschoben werden.
 */
function deviceIdSelfCertifies(derivedFullId: string, claimedId: string): boolean {
  const derived = deviceIdHex(derivedFullId);
  const claimed = deviceIdHex(claimedId);
  if (!derived || !claimed) return false;
  if (claimed.length !== 24) return false;
  return derived === claimed;
}

/**
 * Neues Gerät: QR-Payload mit NUR der öffentlichen Identität. Kein Geheimnis —
 * der Private-Key bleibt auf dem Gerät, der Anker wird gegen den Public-Key
 * verschlüsselt zugestellt.
 */
export function buildDeviceAddQrPayload(identity: UserIdentity): string {
  return JSON.stringify({
    v: QR_VERSION,
    kind: QR_KIND,
    deviceId: identity.deviceId,
    publicKeyJwk: identity.publicKeyJwk,
  });
}

/**
 * Bestehendes Gerät: scannt den QR, parst ihn und prüft die Selbst-Zertifizierung
 * (deviceId == Fingerabdruck des publicKey). Gibt die geprüfte öffentliche
 * Identität zurück oder null bei ungültigem/fremdem Code.
 */
export async function parseDeviceAddQrPayload(scanned: string): Promise<DeviceAddQr | null> {
  let obj: unknown;
  try {
    obj = JSON.parse(scanned.trim());
  } catch {
    return null;
  }
  if (!obj || typeof obj !== "object") return null;
  const rec = obj as Record<string, unknown>;
  if (rec.kind !== QR_KIND) return null;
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
 * Bestehendes Gerät: verschlüsselt den eigenen Account-Anker (eudi_hash) Ende-zu-
 * Ende gegen den publicKey des neuen Geräts und stellt ihn per Inbox-Relay über
 * dessen deviceId zu. Der Server sieht nur Ciphertext und vermittelt nur live
 * (kein Puffer). Wirft, wenn dieses Gerät keinen Account-Anker hat (noch kein EUDI).
 */
export async function sendAccountAnchorToNewDevice(target: DeviceAddQr): Promise<void> {
  const self = loadIdentity();
  if (!self) throw new Error("device_pairing_no_identity");
  const eudiHash = getEudiHash();
  if (!eudiHash) throw new Error("device_pairing_no_eudi_hash");
  const anchor = JSON.stringify({ v: ANCHOR_VERSION, eudi_hash: eudiHash });
  const sealed = await encryptStringForRecipient(target.deviceId, target.publicKeyJwk, anchor);
  relayToInbox(target.deviceId, {
    type: DEVICE_ADD_ANCHOR_TYPE,
    sealed,
    from: self.deviceId,
  });
}

/**
 * Neues Gerät: entschlüsselt den empfangenen Anker mit dem eigenen Private-Key
 * und gibt den eudi_hash zurück. Wirft, wenn dieses Gerät keinen extrahierbaren
 * Software-Schlüssel hat (Hardware-Schlüssel können nicht per ECDH entschlüsseln)
 * oder der Anker nicht entschlüsselbar/gültig ist.
 */
export async function decodeReceivedAccountAnchor(sealed: string): Promise<{ eudiHash: string }> {
  const self = loadIdentity();
  if (!self) throw new Error("device_pairing_no_identity");
  if (!self.privateKeyJwk) throw new Error("device_pairing_no_software_key");
  const plain = await decryptStringFromSender(self.privateKeyJwk, self.deviceId, sealed);
  let obj: unknown;
  try {
    obj = JSON.parse(plain);
  } catch {
    throw new Error("device_pairing_bad_anchor");
  }
  const rec = obj as Record<string, unknown>;
  if (!rec || rec.v !== ANCHOR_VERSION || typeof rec.eudi_hash !== "string" || !rec.eudi_hash) {
    throw new Error("device_pairing_bad_anchor");
  }
  return { eudiHash: rec.eudi_hash };
}
