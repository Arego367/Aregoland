/**
 * Nest-Knoten-Kopplung mit EINEM Code (5927l; vorher Code S ↔ Code A, 598b/598h) — App-Seite.
 *
 * Ein Aregoland-Knoten (Server-Speicher-Gerät, `daemon/nest/`) wird an dieses
 * Konto gebunden:
 *
 *  - Der Code (Server→App, 12 Zeichen, 6 – 6; 2949al): der Knoten hinterlegt seine
 *    öffentliche Identität (deviceId + Public-Key) plus den mit dem Code
 *    verschlüsselten Info-Block (Name/Host/System/Zeit) als Rendezvous auf dem
 *    Signaling-Server (`/code`) und legt ihn erneut hin, bis er verbunden ist
 *    (keine Zeitgrenze für den Menschen, 5927k). Die App löst ihn ein
 *    (`redeemNestPairCodeChecked`) und prüft die zweite Hälfte gegen den Schlüssel.
 *  - Der Anker (App→Knoten): sofort danach schickt die App den Konto-Anker
 *    (eudi_hash, Byte-Material, Gutschein, Name + AL-ID) Ende-zu-Ende
 *    verschlüsselt gegen den Public-Key des Knotens per Inbox-Relay. Der Knoten
 *    verknüpft sich mit dem ersten Anker, der sich öffnen lässt (Aras 5927i,
 *    „Nur der eine Code“) und bestätigt.
 *
 * EISERNE REGELN wie beim Geräte-Pairing: (1) Server speichert nichts Lesbares —
 * der Code ist ein Rendezvous (beim Einlösen gelöscht), der Anker reist nur
 * verschlüsselt über den reinen Inbox-Relay. (2) Eigenbau — kein neuer Fremd-Code:
 * Krypto über den vorhandenen PWCv1-Pfad (cross-owner-crypto) + den Kurzcode-Seal
 * (short-code-crypto), wie beim Kontakt-Kurzcode.
 */

import { loadIdentity, getEudiHash, signStorageVoucher, loadAlId, readOwnClusterDevices, type LinkedDevice } from "@/app/auth/identity";
import { sameDeviceId } from "@/app/lib/nest/nest-card";
import { buildDeviceCards } from "@/app/lib/device-directory";
import { ensureAccountSecret } from "@/app/auth/account-secret";
import { nestMaterialWire } from "@/app/lib/nest/nest-byte-crypto";
import { nestVerifier } from "@/app/lib/nest/nest-auth";
import { deriveDeviceIdFromJwk } from "@/app/auth/crypto";
import { encryptStringForRecipient } from "@/app/lib/cross-owner-crypto";
import { newAckNonce, rememberAckNonce, judgeAck } from "@/app/lib/pairing-ack-proof";
import { whenCards } from "@/app/lib/core/app-core";
import { relayToInbox } from "@/app/lib/inbox-relay";
import { requestDeviceHold } from "@/app/lib/device-hold";
import { decryptStringWithCode } from "@/app/lib/short-code-crypto";
import { deviceIdSelfCertifies, deviceIdHex } from "@/app/lib/device-pairing";

/** Versions-Kennung des Rendezvous-Payloads — spiegelt account-crypto.js
 *  (NEST_RENDEZVOUS_VERSION). Eigener Wert, damit er nicht mit dem Kontakt-Payload
 *  (`v:1`) kollidiert, obwohl beide den /code-Namensraum teilen. */
const NEST_RENDEZVOUS_VERSION = "nest1";
/** Anker-Version 2 (since 5927l without code_a — the Nest links on the anchor alone). */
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
  /** 6116bn: the Nest (1.86+) takes an anchor with only the verifier — no byte key, no token. */
  verifierOnly?: boolean;
}

/** 6264: the Nest's home-network address from its pairing info (daemon `homeAddrFor`). */
export interface NestHomeAddr {
  /** Its mDNS name, e.g. `al-nest.local`; null without one. */
  name: string | null;
  /** Its private IPv4 in the home network; null without one. */
  ip: string | null;
  /** The byte port. */
  port: number;
}

/** The opened `addr` of the ack, only in the form the Nest writes it; else undefined. */
export function readNestHomeAddr(raw: unknown): NestHomeAddr | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const r = raw as Record<string, unknown>;
  const port = typeof r.port === "number" && Number.isInteger(r.port) && r.port > 0 && r.port <= 65535 ? r.port : null;
  const name = typeof r.name === "string" && /^[a-z0-9-]{1,63}\.local$/i.test(r.name) ? r.name.toLowerCase() : null;
  const ip = typeof r.ip === "string" && /^(10|172|192)\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(r.ip) ? r.ip : null;
  if (port === null || (!name && !ip)) return undefined;
  return { name, ip, port };
}

/** Must match daemon/nest/account-crypto.js `PAIR_ADDR_INFO`. */
const PAIR_ADDR_INFO = "aregoland/nest-pair-addr/v1";

function b64urlBytes(text: string): Uint8Array {
  const pad = text.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((text.length + 3) % 4);
  const bin = atob(pad);
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

/**
 * 6264: opens the Nest's sealed address from its pairing ack with the ack
 * number this device put into the anchor (daemon `sealPairAddr`). undefined
 * when it does not open or is not an address.
 */
export async function openPairAddr(nonce: string, sealed: string): Promise<NestHomeAddr | undefined> {
  try {
    const raw = b64urlBytes(sealed);
    if (raw.length < 13) return undefined;
    const ikm = await crypto.subtle.importKey("raw", b64urlBytes(nonce) as BufferSource, "HKDF", false, ["deriveKey"]);
    const key = await crypto.subtle.deriveKey(
      { name: "HKDF", hash: "SHA-256", salt: new Uint8Array(0), info: new TextEncoder().encode(PAIR_ADDR_INFO) },
      ikm, { name: "AES-GCM", length: 256 }, false, ["decrypt"],
    );
    const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: raw.slice(0, 12) }, key, raw.slice(12));
    return readNestHomeAddr(JSON.parse(new TextDecoder().decode(plain)));
  } catch {
    return undefined;
  }
}

/**
 * 6264: the ack numbers of the running pairings, per Nest — only in this
 * page's memory and only until the Nest's ack came (the core keeps its own
 * copy for the proof, `rememberAckNonce`); and the address the ack carried.
 */
const pairNonces = new Map<string, string[]>();
const pairedAddrs = new Map<string, Promise<NestHomeAddr | undefined>>();

async function openWithAny(nonces: string[], sealed: string): Promise<NestHomeAddr | undefined> {
  for (const n of nonces) {
    const addr = await openPairAddr(n, sealed);
    if (addr) return addr;
  }
  return undefined;
}

/** 6264: the home-network address the Nest sent with its ack (once; undefined without one). */
export async function takePairedNestAddr(nestDeviceId: string): Promise<NestHomeAddr | undefined> {
  const k = deviceIdHex(nestDeviceId) ?? nestDeviceId;
  const a = pairedAddrs.get(k);
  pairedAddrs.delete(k);
  return a;
}

/** Form-Test für Code S (6 Zeichen aus dem Terminal-Alphabet, ohne 0/O/1/I). */
export function isNestShortCode(raw: string): boolean {
  return /^[A-Z2-9]{6}$/.test(raw.trim().toUpperCase().replace(/\s/g, ""));
}

/**
 * Löst Code S beim Signaling-Server ein (`GET /code/:code`, single-use): holt die
 * öffentliche Identität (deviceId + Public-Key) aus dem server-sichtbaren Payload,
 * prüft die Selbst-Zertifizierung (deviceId == Fingerabdruck des publicKey) und
 * entschlüsselt den Info-Block mit Code S. Gibt die geprüfte Identität + Infos
 * zurück oder null bei unbekanntem/abgelaufenem/fremdem Code.
 */
export async function redeemNestPairCode(code: string): Promise<NestPairInfo | null> {
  const opened = await redeemRendezvousCode(code, NEST_RENDEZVOUS_VERSION);
  if (!opened) return null;
  const { info } = opened;
  const str = (v: unknown) => (typeof v === "string" ? v : undefined);
  return {
    deviceId: opened.deviceId,
    publicKeyJwk: opened.publicKeyJwk,
    name: str(info.name),
    kind: str(info.kind),
    host: str(info.host),
    os: str(info.os),
    ts: str(info.ts),
    verifierOnly: info.verifier === 1,
  };
}

/**
 * The redeem behind {@link redeemNestPairCode}, for any rendezvous kind
 * (3510al: the house node registers `node1`): the checked public identity and
 * the info block opened with the code; `null` for an unknown, expired or
 * foreign code.
 */
export async function redeemRendezvousCode(
  code: string,
  version: string,
): Promise<{ deviceId: string; publicKeyJwk: JsonWebKey; info: Record<string, unknown> } | null> {
  const normalized = code.trim().toUpperCase().replace(/\s/g, "");
  if (!isNestShortCode(normalized)) return null;

  let res: Response;
  try {
    res = await fetch(`/code/${normalized}`);
  } catch {
    return null;
  }
  if (res.status === 404) return null;
  if (!res.ok) return null;

  let payload: unknown;
  let sealed: unknown;
  try {
    ({ payload, sealed } = await res.json());
  } catch {
    return null;
  }

  // Server-sichtbaren Payload (base64-JSON) dekodieren: nur deviceId + Public-Key.
  let obj: { v?: unknown; deviceId?: unknown; publicKeyJwk?: unknown };
  try {
    const bin = atob(String(payload).trim());
    const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
    obj = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return null;
  }
  if (obj?.v !== version || typeof obj.deviceId !== "string" || !obj.publicKeyJwk) {
    return null; // fremder/falscher Code (z.B. ein Kontakt-Kurzcode) — nicht für den Nest-Pfad
  }
  const deviceId = obj.deviceId;
  const publicKeyJwk = obj.publicKeyJwk as JsonWebKey;

  let derived: string;
  try {
    // importKey (in deriveDeviceIdFromJwk) validiert zugleich, dass der Punkt auf
    // der P-256-Kurve liegt — ein gefälschter Schlüssel wirft hier.
    derived = await deriveDeviceIdFromJwk(publicKeyJwk);
  } catch {
    return null;
  }
  if (!deviceIdSelfCertifies(derived, deviceId)) return null;

  // Info-Block (Name/Host/System/Zeit) aus dem mit Code S abgeleiteten Schlüssel
  // entsiegeln — der Server sah ihn nie im Klartext.
  let info: Record<string, unknown> = {};
  if (typeof sealed === "string" && sealed) {
    try {
      info = JSON.parse(await decryptStringWithCode(normalized, sealed)) as Record<string, unknown>;
    } catch {
      info = {};
    }
  }
  return { deviceId, publicKeyJwk, info };
}

/**
 * 2949al (M1): Code S is 12 characters since 2949al — the one-time half the
 * server knows and, after it, a half derived from the Nest's public key
 * (`nestKeyHalf` in `daemon/nest/account-crypto.js`, the same formula). The
 * app derives it from the key that answered the redeem: whoever read Code S
 * off the terminal and registered the first half again with a key of their own
 * fails here, and nothing is sent. Slow on purpose (PBKDF2, 200 000 rounds,
 * salted with the one-time half): a fake key would have to be ground for hours,
 * the code lives five minutes. 5147: a 6-character code (a Nest from before
 * 2949al) is refused — that Nest has to be updated and connected anew once.
 */
const NEST_KEY_HALF_ITERATIONS = 200_000;
const NEST_KEY_HALF_LEN = 6;
const NEST_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

export async function nestKeyHalf(publicKeyJwk: JsonWebKey, codeS1: string): Promise<string> {
  const { kty, crv, x, y } = publicKeyJwk;
  const key = await crypto.subtle.importKey(
    "jwk", { kty, crv, x, y, ext: true }, { name: "ECDSA", namedCurve: "P-256" }, true, ["verify"],
  );
  const raw = new Uint8Array(await crypto.subtle.exportKey("raw", key));
  const base = await crypto.subtle.importKey("raw", raw, { name: "PBKDF2" }, false, ["deriveBits"]);
  const salt = new TextEncoder().encode(`aregoland/nest-code-s/v1|${codeS1.toUpperCase()}`);
  const bits = new Uint8Array(await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt, iterations: NEST_KEY_HALF_ITERATIONS }, base, 32,
  ));
  let acc = ((bits[0] << 24) | (bits[1] << 16) | (bits[2] << 8) | bits[3]) >>> 0;
  let out = "";
  for (let i = 0; i < NEST_KEY_HALF_LEN; i++) {
    out += NEST_CODE_ALPHABET[(acc >>> 27) & 31];
    acc = (acc << 5) >>> 0;
  }
  return out;
}

export type NestPairRedeem =
  | { kind: "ok"; info: NestPairInfo }
  /** Unknown, expired or not a Nest code. */
  | { kind: "invalid" }
  /** 2949al: the key that answered is not the one Code S names — nothing sent. */
  | { kind: "mismatch" };

/**
 * Redeems Code S as typed: only the 12 characters (since 2949al), the second
 * half checked against the Nest's key. 5147: the old 6-character code without
 * that check is gone — it is `invalid` and nothing is redeemed.
 */
export async function redeemNestPairCodeChecked(raw: string): Promise<NestPairRedeem> {
  const code = raw.toUpperCase().replace(/[^A-Z2-9]/g, "");
  if (code.length !== 6 + NEST_KEY_HALF_LEN) return { kind: "invalid" };
  const info = await redeemNestPairCode(code.slice(0, 6));
  if (!info) return { kind: "invalid" };
  let half: string;
  try {
    half = await nestKeyHalf(info.publicKeyJwk, code.slice(0, 6));
  } catch {
    return { kind: "mismatch" };
  }
  return half === code.slice(6) ? { kind: "ok", info } : { kind: "mismatch" };
}

/** Alphabet für Code A — ohne 0/O/1/I, damit am Terminal nichts verwechselt wird. */
const CODE_A_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

/** Erzeugt einen zufälligen, am Terminal gut tippbaren Bestätigungs-Code (Code A).
 *  5927l: the Nest no longer asks one; the house node's pairing (SpacesScreen) still does. */
export function generateCodeA(len = 6): string {
  const buf = new Uint8Array(len);
  crypto.getRandomValues(buf);
  let out = "";
  for (let i = 0; i < len; i++) out += CODE_A_ALPHABET[buf[i] % CODE_A_ALPHABET.length];
  return out;
}

/**
 * Verschlüsselt den Konto-Anker (eudi_hash, 5927l: ohne Code A, mit Name + AL-ID) und das
 * Byte-Transport-Material des Nests (Schlüssel + Token, `nest_key`/`nest_auth`)
 * Ende-zu-Ende gegen den publicKey des Knotens und stellt ihn per Inbox-Relay
 * zu. Der Server sieht nur Ciphertext (kein Puffer). Seit 4307g geht das
 * Konto-Geheimnis selbst nicht mehr mit: wer das Nest beherbergt, soll keinen
 * Konto-Schlüssel daraus ableiten können (Karte 10.64). Wirft, wenn dieses
 * Gerät keinen Account-Anker hat.
 */
/** 6116bn: what the anchor carries for the Nest's sign-in — the verifier alone, or (older Nest) byte key + token. */
async function anchorMaterial(eudiHash: string, verifierOnly: boolean): Promise<Record<string, unknown>> {
  const wire = await nestMaterialWire(eudiHash, ensureAccountSecret());
  if (!verifierOnly) return wire;
  const verifier = await nestVerifier(wire.nest_auth);
  return verifier ? { verifier } : wire;
}

export async function sendNestPairAnchor(target: NestPairInfo): Promise<void> {
  const self = loadIdentity();
  if (!self) throw new Error("nest_pairing_no_identity");
  const eudiHash = getEudiHash();
  if (!eudiHash) throw new Error("nest_pairing_no_eudi_hash");
  // 1951b: Auch ein Speicher ist ein weiteres Gerät des Kontos — beim Kind
  // unter 12 erst nach dem Ja des Verwalters (`DeviceHeldError`, siehe
  // sendAccountAnchorToNewDevice).
  await requestDeviceHold({ deviceId: target.deviceId, publicKeyJwk: target.publicKeyJwk }, { keep: false });
  // 1301u: siehe pairing-ack-proof.ts — nur der Knoten kann die Zahl lesen.
  // 3642o: die Zahl wird im Kartenmodul des Kerns gemerkt — erst wenn es steht.
  await whenCards();
  const ackNonce = newAckNonce();
  rememberAckNonce("nest", target.deviceId, ackNonce);
  const nk = deviceIdHex(target.deviceId) ?? target.deviceId;
  pairNonces.set(nk, [...(pairNonces.get(nk) ?? []), ackNonce].slice(-4));
  const anchor = JSON.stringify({
    v: NEST_ANCHOR_VERSION,
    eudi_hash: eudiHash,
    // 5927l: no Code A any more — the Nest (1.65+) links on this anchor alone.
    ack_nonce: ackNonce,
    // 4307g: the Nest gets its byte key + token, never the account secret.
    // 6116bn: a Nest that says `verifier: 1` gets only the verifier — nothing
    // on its disk then opens a transport or signs as the account.
    ...(await anchorMaterial(eudiHash, target.verifierOnly === true)),
    // 5670b: the server links a new storage device only with a voucher of a
    // person device of the account — this one, signed for the Nest's id.
    storage_proof: await signStorageVoucher(self, target.deviceId, eudiHash),
    // 961: `||`, nicht `??` — ohne gesetzten Namen ist der Wert leer, und der
    // Nest-Ableger soll dann „kein Name" sehen (er blendet die Zeile aus),
    // nicht einen leeren Text anzeigen.
    name: self.displayName || null,
    // 5927l: the Nest's terminal ends with „✓ Verbunden mit {Name} ({AL-ID}).“
    al_id: loadAlId() || null,
  });
  const sealed = await encryptStringForRecipient(target.deviceId, target.publicKeyJwk, anchor);
  relayToInbox(target.deviceId, {
    type: NEST_PAIR_ANCHOR_TYPE,
    sealed,
    from: self.deviceId,
  });
}

/**
 * Wartet auf die Erfolgs-Bestätigung des Knotens (er hat sich verknüpft). Der Inbox-Listener reicht eingehende Bestätigungen als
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
      const detail = (e as CustomEvent).detail;
      const from = detail?.from;
      if (typeof from === "string" && expected && deviceIdHex(from) === expected) {
        // 1301u/1301aq: ohne gültigen Beweis → weiter warten, kein Erfolg.
        const scannerId = loadIdentity()?.deviceId ?? "";
        void judgeAck("nest", scannerId, targetDeviceId, detail?.proof).then(async (urteil) => {
          if (urteil === "accept") {
            // 6264: the Nest's address, opened before the card goes on.
            // Set before any wait: a second waiter on the same ack (the
            // card arms two) finds the same opening and awaits it.
            const nonces = pairNonces.get(expected) ?? [];
            pairNonces.delete(expected);
            const sealed = typeof detail?.addr === "string" ? detail.addr : null;
            if (nonces.length && sealed) pairedAddrs.set(expected, openWithAny(nonces, sealed));
            await pairedAddrs.get(expected);
            finish(true);
          }
          else console.warn("[1301aq] Nest-Bestätigung ohne gültigen Beweis verworfen");
        });
      }
    };
    window.addEventListener(NEST_PAIR_ACK_EVENT, handler);
    const timer = setTimeout(() => finish(false), timeoutMs);
  });
}

/** 5357: a person device of the account the take-over may sign off. */
export interface NestTakeoverDevice { deviceId: string; label: string; seenAt: string | null }

/**
 * 5357: the take-over rule on one device list. The Nest behind Code S must be
 * a storage device of the list; then the devices offered for sign-off are the
 * other person devices — never this one (`own`), never a storage device. Not
 * ours → null (the first pairing as before). `same` compares device ids in
 * both written forms (`sameDeviceId`; handed in so the rule runs on its own).
 */
export function takeoverDeviceIds(
  devices: Pick<LinkedDevice, "deviceId" | "isStorageDevice">[],
  own: string,
  nestDeviceId: string,
  same: (a: string, b: string) => boolean,
): string[] | null {
  if (!devices.some((d) => d.isStorageDevice && same(d.deviceId, nestDeviceId))) return null;
  return devices.filter((d) => !d.isStorageDevice && !same(d.deviceId, own)).map((d) => d.deviceId);
}

/**
 * 5357: is the Nest behind Code S already a storage device of this account?
 * Then the other person devices with their names. Only an answer that lists
 * this device counts (1131a): anything else is the first pairing as before.
 */
export async function nestTakeoverFor(nestDeviceId: string): Promise<NestTakeoverDevice[] | null> {
  const own = loadIdentity()?.deviceId;
  await whenCards(); // sameDeviceId is closed while the cards module loads
  const snap = await readOwnClusterDevices().catch(() => null);
  if (!own || !snap || snap.self !== "listed") return null;
  const ids = takeoverDeviceIds(snap.devices, own, nestDeviceId, sameDeviceId);
  if (!ids) return null;
  const cards = new Map(buildDeviceCards(ids).map((c) => [c.deviceId, c]));
  return ids.map((id) => ({
    deviceId: id,
    label: cards.get(id)?.label ?? "",
    seenAt: cards.get(id)?.lastSeenAt ?? null,
  }));
}
