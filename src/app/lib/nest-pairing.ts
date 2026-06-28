/**
 * Gegenseitige Nest-Knoten-Kopplung (Aufgabe 598b) — App-Seite.
 *
 * Ein Aregoland-Knoten (Server-Speicher-Gerät, `daemon/nest/`) wird mit GEGEN-
 * SEITIGEM Beweis an dieses Konto gebunden: ein Code in jede Richtung, damit kein
 * Mitleser sich dazwischenschiebt.
 *
 *  - Code S (Server→App): `AG1n:<deviceId>:<rohPunkt-b64url>:<info-b64url>` — der
 *    Knoten zeigt ihn im Terminal, der Nutzer fügt ihn in der App ein. Der
 *    Info-Block (Name/Host/System/Zeit) speist den „Ein Nest will sich
 *    verbinden"-Dialog (wer/was/wo/wann).
 *  - Code A (App→Server): die App erzeugt ihn nach dem Annehmen, ZEIGT ihn an UND
 *    schickt ihn — zusammen mit dem Konto-Anker (eudi_hash) — Ende-zu-Ende
 *    verschlüsselt gegen den Public-Key des Knotens per Inbox-Relay zu. Der Knoten
 *    verlangt Code A am Terminal und verknüpft nur bei Übereinstimmung.
 *
 * EISERNE REGELN wie beim Geräte-Pairing: (1) Server speichert nichts — der Anker
 * reist nur verschlüsselt über den reinen Inbox-Relay. (2) Eigenbau — kein neuer
 * Fremd-Code: Krypto über den vorhandenen PWCv1-Pfad (cross-owner-crypto), Codecs
 * aus device-pairing.ts wiederverwendet.
 */

import { loadIdentity, getEudiHash } from "@/app/auth/identity";
import { deriveDeviceIdFromJwk } from "@/app/auth/crypto";
import { encryptStringForRecipient } from "@/app/lib/cross-owner-crypto";
import { relayToInbox } from "@/app/lib/inbox-relay";
import {
  base64UrlToBytes,
  jwkFromRawPoint,
  deviceIdSelfCertifies,
  deviceIdHex,
} from "@/app/lib/device-pairing";

/** Typ-Präfix von Code S — eigenes Zeichen `n`, damit der Geräte-Pfad (`AG1d`)
 *  nicht angetriggert wird. Der Nest-Code wird nie gescannt, nur eingefügt. */
const NEST_PAIR_CODE_PREFIX = "AG1n:";
/** Anker-Version mit code_a (gegenseitiger Beweis). */
const NEST_ANCHOR_VERSION = 2;

/** Inbox-Relay-Nachrichtentyp für den verschlüsselten Nest-Kopplungs-Anker. */
export const NEST_PAIR_ANCHOR_TYPE = "nest_pair_anchor";
/** Inbox-Relay-Nachrichtentyp für die Erfolgs-Bestätigung des Knotens. */
export const NEST_PAIR_ACK_TYPE = "nest_pair_anchor_ack";
/** CustomEvent, das der Inbox-Listener beim Empfang der Bestätigung feuert. */
export const NEST_PAIR_ACK_EVENT = "aregoland-nest-pair-ack";

/** Die öffentliche Identität + Infos eines Knotens, wie sie in Code S stecken. */
export interface NestPairInfo {
  deviceId: string;
  publicKeyJwk: JsonWebKey;
  /** Geräte-Name (wer). */
  name?: string;
  /** Art, z.B. 'nest-storage' (was). */
  kind?: string;
  /** Server-Hostname (wo). */
  host?: string;
  /** Betriebssystem (wo). */
  os?: string;
  /** ISO-Zeit, wann Code S erzeugt wurde (wann). */
  ts?: string;
}

/**
 * Parst Code S und prüft die Selbst-Zertifizierung (deviceId == Fingerabdruck des
 * publicKey). Gibt die geprüfte Identität + Infos zurück oder null bei
 * ungültigem/fremdem Code.
 */
export async function parseNestPairCode(scanned: string): Promise<NestPairInfo | null> {
  const s = scanned.trim();
  if (!s.startsWith(NEST_PAIR_CODE_PREFIX)) return null;
  const parts = s.slice(NEST_PAIR_CODE_PREFIX.length).split(":");
  if (parts.length < 2) return null;
  const [deviceId, keyB64, infoB64] = parts;
  if (!deviceId || !keyB64) return null;

  let publicKeyJwk: JsonWebKey | null;
  try {
    publicKeyJwk = jwkFromRawPoint(base64UrlToBytes(keyB64));
  } catch {
    return null;
  }
  if (!publicKeyJwk) return null;

  let derived: string;
  try {
    // importKey (in deriveDeviceIdFromJwk) validiert zugleich, dass der Punkt auf
    // der P-256-Kurve liegt — ein gefälschter Punkt wirft hier.
    derived = await deriveDeviceIdFromJwk(publicKeyJwk);
  } catch {
    return null;
  }
  if (!deviceIdSelfCertifies(derived, deviceId)) return null;

  let info: Record<string, unknown> = {};
  if (infoB64) {
    try {
      info = JSON.parse(new TextDecoder().decode(base64UrlToBytes(infoB64))) as Record<string, unknown>;
    } catch {
      info = {};
    }
  }
  const str = (v: unknown) => (typeof v === "string" ? v : undefined);
  return {
    deviceId,
    publicKeyJwk,
    name: str(info.name),
    kind: str(info.kind),
    host: str(info.host),
    os: str(info.os),
    ts: str(info.ts),
  };
}

/** Alphabet für Code A — ohne 0/O/1/I, damit am Terminal nichts verwechselt wird. */
const CODE_A_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

/** Erzeugt einen zufälligen, am Terminal gut tippbaren Bestätigungs-Code (Code A). */
export function generateCodeA(len = 6): string {
  const buf = new Uint8Array(len);
  crypto.getRandomValues(buf);
  let out = "";
  for (let i = 0; i < len; i++) out += CODE_A_ALPHABET[buf[i] % CODE_A_ALPHABET.length];
  return out;
}

/**
 * Verschlüsselt den Konto-Anker (eudi_hash) ZUSAMMEN mit Code A Ende-zu-Ende gegen
 * den publicKey des Knotens und stellt ihn per Inbox-Relay zu. Der Server sieht nur
 * Ciphertext (kein Puffer). Wirft, wenn dieses Gerät keinen Account-Anker hat.
 */
export async function sendNestPairAnchor(target: NestPairInfo, codeA: string): Promise<void> {
  const self = loadIdentity();
  if (!self) throw new Error("nest_pairing_no_identity");
  const eudiHash = getEudiHash();
  if (!eudiHash) throw new Error("nest_pairing_no_eudi_hash");
  const anchor = JSON.stringify({ v: NEST_ANCHOR_VERSION, eudi_hash: eudiHash, code_a: codeA, name: self.displayName ?? null });
  const sealed = await encryptStringForRecipient(target.deviceId, target.publicKeyJwk, anchor);
  relayToInbox(target.deviceId, {
    type: NEST_PAIR_ANCHOR_TYPE,
    sealed,
    from: self.deviceId,
  });
}

/**
 * Wartet auf die Erfolgs-Bestätigung des Knotens (er hat Code A geprüft und sich
 * verknüpft). Der Inbox-Listener reicht eingehende Bestätigungen als
 * `NEST_PAIR_ACK_EVENT` weiter. Liefert `true`, wenn die Bestätigung des erwarteten
 * Knotens innerhalb von `timeoutMs` eintrifft, sonst `false`.
 */
export function waitForNestPairAck(targetDeviceId: string, timeoutMs = 120000): Promise<boolean> {
  if (typeof window === "undefined") return Promise.resolve(false);
  const expected = deviceIdHex(targetDeviceId);
  return new Promise((resolve) => {
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      window.removeEventListener(NEST_PAIR_ACK_EVENT, handler);
      clearTimeout(timer);
      resolve(ok);
    };
    const handler = (e: Event) => {
      const from = (e as CustomEvent).detail?.from;
      if (typeof from === "string" && expected && deviceIdHex(from) === expected) {
        finish(true);
      }
    };
    window.addEventListener(NEST_PAIR_ACK_EVENT, handler);
    const timer = setTimeout(() => finish(false), timeoutMs);
  });
}
