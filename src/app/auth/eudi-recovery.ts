/**
 * EUDI-Wiederherstellung — die gekapselte Ableitung aus dem EUDI-Nachweis (867).
 *
 * DAS LOCH, DAS DAS HIER SCHLIESST: Der Zugang zum Nest (Bearer-Token + AES-
 * Schlüssel) kommt aus dem Konto-Geheimnis (`account-secret.ts`), und das liegt
 * AUSSCHLIESSLICH auf den Geräten. Wer sein einziges Gerät verliert, kam bisher
 * nirgends mehr heran: die App erzeugte beim leeren Start still eine neue
 * Identität, das Konto-Geheimnis war weg, die Nest-Daten verschlossen. Aras' Ziel
 * „jedes Handy kann jederzeit verloren gehen" braucht einen Anker AUSSERHALB des
 * Handys — und das ist der EUDI.
 *
 * DAS MODELL:
 *  - Der EUDI-Nachweis (`EudiProof`) ist das Geheimnis des MENSCHEN, nicht des
 *    Geräts. Aus ihm — und nur aus ihm — leiten sich zwei Werte ab:
 *      * `recoveryId` (Zugriffs-Marke): damit holt ein neues Gerät den Tresor beim
 *        Nest ab. Sie ist der einzige Wert, den das Nest speichert; aus ihr lässt
 *        sich der Nachweis nicht zurückrechnen.
 *      * `key` (Tresor-Schlüssel): AES-GCM-256, öffnet den Tresor. Der Wert
 *        verlässt das Gerät NIE — weder zum Server noch zum Nest.
 *    Beide kommen aus derselben Wurzel, aber über GETRENNTE HKDF-Domänen. Das
 *    Nest kennt die Marke und den verschlossenen Tresor — öffnen kann es ihn
 *    nicht. Genau das ist die harte Bedingung: „Nur der EUDI-Inhaber entsperrt."
 *  - Der eudi_hash taugt dafür NICHT: er ist der ÖFFENTLICHE Konto-Anker (geht im
 *    Klartext an den Server, `/eudi/register`) und liegt beim Nest sogar in der
 *    Kopplung mit (`account_secret`-Nachbar in `nest.db`). Ein daraus abgeleiteter
 *    Schlüssel wäre für Server UND Nest nachrechenbar — der Tresor stünde offen.
 *
 * TESTPHASE vs. ECHTER AUSWEIS (bewusst gekapselt): Heute ist der Nachweis
 * Selbstauskunft — die App würfelt ihn (`generateSelfEudiProofValue`), zeigt ihn
 * an, der Mensch schreibt ihn auf. Ab ~2027 liefert ihn die EUDI-Wallet
 * (`source: 'wallet'`). Es wechselt dann NUR die QUELLE des Werts: Ableitung,
 * Tresor-Format und Nest-Protokoll bleiben unverändert. Darum hängt in diesem
 * Modul alles an `EudiProof` und nirgends am Weg, wie der Wert entstand.
 *
 * ABLEITUNG (Eigenbau, nur Web-Crypto — kein Fremd-Baustein):
 *   wurzel      = PBKDF2-SHA-256(nachweis, salt "aregoland/eudi-recovery/v1", 200k)
 *   recoveryId  = base64url(HKDF-SHA-256(wurzel, salt …-id,  info "v1"))
 *   key         = AES-GCM-256 aus HKDF-SHA-256(wurzel, salt …-key, info "v1")
 * PBKDF2 als Wurzel (statt HKDF direkt), damit die Kette auch dann trägt, wenn ein
 * Nachweis mal WENIGER Zufall hat als der heute gewürfelte — ein aus dem Nest
 * gestohlener `recoveryId` bleibt so unbrauchbar. Dieselben Bausteine wie der
 * Kurzcode-Seal (`short-code-crypto.ts`), nur eigene Domänen.
 */

import {
  generateReadableSecret,
  formatReadableSecret,
  normalizeReadableSecret,
  isReadableSecret,
} from "@/app/auth/readable-secret";
import { writeLocal, localKey } from "@/app/lib/local-store";
import { CoreCard, queryCard, whenCards } from "@/app/lib/core/app-core";

// ── Der Nachweis ─────────────────────────────────────────────────────────────

/** Woher der Nachweis kommt. Heute `self` (Selbstauskunft), ab ~2027 `wallet`. */
export type EudiProofSource = "self" | "wallet";

/** Der EUDI-Nachweis eines Menschen — Eingang jeder Ableitung in dieser Datei. */
export interface EudiProof {
  source: EudiProofSource;
  /** Roh, so wie getippt bzw. von der Wallet geliefert. */
  value: string;
}

/** Inhalt des Tresors — genau das, was die QR-Kopplung auch überträgt. */
export interface RecoveryVault {
  v: 1;
  /** Öffentlicher Konto-Anker — damit findet das neue Gerät das Konto am Server. */
  eudi_hash: string;
  /** Konto-Geheimnis (662) — der E2E-Schlüssel-Seed für Nest, Abgleich, Sicherung. */
  account_secret: string;
  /**
   * 876: Verwalter-IDs eines Kind-Kontos, out-of-band bezeugt. Ohne sie wäre ein
   * wiederhergestelltes Kind-Handy server-seitig ein Kind, lokal aber ohne
   * Verwalter — der Kinderschutz griffe nicht (und mangels Geschwister-Gerät
   * könnte es die IDs auch nicht per Geräte-Abgleich lernen).
   */
  guardian_ids: string[];
  /** ISO-Zeit der Hinterlegung (reine Anzeige). */
  created_at: string;
  /**
   * 3301 (F4): the person's own identities (separated profiles), so a lost
   * phone takes none with it. Optional: an older app reads the vault without it,
   * a vault without identities stays byte for byte what it was.
   */
  identities?: VaultIdentity[];
  /**
   * 5713: the PRIVATE half of the depositing device's account recovery key
   * (EC P-256 JWK). Its public half lies at the server
   * (`/identity/account-recovery-key`); a device back from the Nest signs its
   * own `/identity/link` with it (`recovery_proof`). Optional: a vault without
   * it stays byte for byte what it was.
   */
  account_recovery_jwk?: JsonWebKey;
}

/** 3301 (F4): one identity in the vault — enough to sign a new device back in. */
export interface VaultIdentity {
  /** The identity id (= its profile id, the same on every device). */
  id: string;
  /** Its cluster on the server (`profile_root`). */
  profile_root: string;
  /** The identity's account secret. */
  account_secret: string;
  /** Private half of the identity's recovery key (its public half is on the server). */
  recovery_jwk: JsonWebKey;
  nickname: string;
  created_at: string;
  hidden: boolean;
}

function readVaultIdentities(raw: unknown): VaultIdentity[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((i): i is VaultIdentity => {
    const v = i as Partial<VaultIdentity> | null;
    return !!v && typeof v.id === "string" && !!v.id && typeof v.profile_root === "string" && !!v.profile_root
      && typeof v.account_secret === "string" && !!v.account_secret
      && !!v.recovery_jwk && typeof v.recovery_jwk === "object";
  }).map((v) => ({
    id: v.id, profile_root: v.profile_root, account_secret: v.account_secret, recovery_jwk: v.recovery_jwk,
    nickname: typeof v.nickname === "string" ? v.nickname : "",
    created_at: typeof v.created_at === "string" ? v.created_at : "",
    hidden: v.hidden === true,
  }));
}

/** Zwei getrennte Werte aus EINEM Nachweis — Marke fürs Nest, Schlüssel für uns. */
export interface EudiRecoveryMaterial {
  /** base64url. Geht als Bearer ans Nest; das Nest speichert nur diesen Wert. */
  recoveryId: string;
  /** AES-GCM-256. Öffnet den Tresor. Verlässt das Gerät NIE. */
  key: CryptoKey;
}

// ── Selbstauskunft-Nachweis (Testphase) ──────────────────────────────────────
//
// Schreibweise (Alphabet, Länge, Vierer-Gruppen) liegt in `readable-secret.ts`
// — dieselbe Form nutzt auch das Entsperr-Geheimnis (`unlock-secret.ts`). Nur
// die Form ist geteilt: die beiden WERTE sind verschieden, und wer den einen
// kennt, hat damit nicht den anderen.

/**
 * Würfelt einen frischen Selbstauskunft-Nachweis (Testphase). 120 Bit Zufall,
 * gleichverteilt über das abtippbare Alphabet.
 */
export function generateSelfEudiProofValue(): string {
  return generateReadableSecret();
}

/**
 * Nachweis in Vierer-Gruppen fürs Abschreiben (nur Anzeige, nie zum Ableiten).
 * Ein Wallet-Wert wird NICHT umgeformt — dort kann Groß/klein bedeutsam sein und
 * ein eingefügter Bindestrich falsch wirken.
 */
export function formatEudiProofValue(value: string, source: EudiProofSource = "self"): string {
  if (source !== "self") return value;
  return formatReadableSecret(value);
}

/**
 * Vereinheitlicht den Nachweis vor dem Ableiten.
 *  - `self`   : Der Mensch tippt ihn ab — Groß/klein, Leerzeichen und Bindestriche
 *               sind egal. So passt „abcd efgh" auf „ABCD-EFGH".
 *  - `wallet` : Der Wert kommt maschinell von der Wallet und wird NICHT angefasst
 *               (nur Rand-Leerzeichen weg) — Groß/klein kann dort bedeutsam sein.
 */
export function normalizeEudiProofValue(value: string, source: EudiProofSource): string {
  if (source === "wallet") return (value ?? "").trim();
  return normalizeReadableSecret(value);
}

/** Sieht der getippte Wert wie ein Selbstauskunft-Nachweis aus? (Form-Test, kein Beweis) */
export function isSelfEudiProofValue(raw: string): boolean {
  return isReadableSecret(raw);
}

// ── Lokale Ablage des eigenen Nachweises ─────────────────────────────────────
//
// Der Nachweis liegt NUR auf dem Gerät (wie der eudi_hash selbst) — er geht nie
// zum Server und nie zum Nest. Auf dem Nest liegt allein die daraus abgeleitete
// Marke, aus der er sich nicht zurückrechnen lässt.

const PROOF_VALUE_KEY = localKey("aregoland_eudi_recovery_proof", {
  stays: "secret",
  why: "Der EUDI-Nachweis liegt nur auf dem Gerät; auf ein anderes trägt ihn der Mensch selbst.",
});
const PROOF_SOURCE_KEY = localKey("aregoland_eudi_recovery_source", {
  stays: "secret",
  why: "Die Herkunft gehört untrennbar zum lokal gehaltenen EUDI-Nachweis.",
});

/** Der auf diesem Gerät hinterlegte Nachweis, oder null. */
export function getLocalEudiProof(): EudiProof | null {
  try {
    const value = localStorage.getItem(PROOF_VALUE_KEY);
    if (!value || !value.trim()) return null;
    const src = localStorage.getItem(PROOF_SOURCE_KEY);
    return { source: src === "wallet" ? "wallet" : "self", value };
  } catch {
    return null;
  }
}

/**
 * 2941cq: a new or changed local proof. `detail.prev` is the proof it replaced
 * (or null) — the account fingerprint (`account-proof-fp.ts`) follows a renewal
 * only with the proof behind the old one. In-page only, it never leaves.
 */
export const EUDI_PROOF_CHANGED_EVENT = "aregoland-eudi-proof-changed";

/** Nachweis lokal festhalten (Erst-Erzeugung oder Übernahme von der Wallet). */
export function setLocalEudiProof(proof: EudiProof): void {
  const value = (proof.value ?? "").trim();
  if (!value) return;
  const prev = getLocalEudiProof();
  try {
    writeLocal(PROOF_VALUE_KEY, value);
    writeLocal(PROOF_SOURCE_KEY, proof.source);
  } catch { /* Quota — der Nachweis ist dann nur diese Sitzung lang sichtbar */ }
  if (prev && prev.value === value && prev.source === proof.source) return;
  if (typeof window === "undefined") return;
  try {
    window.dispatchEvent(new CustomEvent(EUDI_PROOF_CHANGED_EVENT, { detail: { prev } }));
  } catch { /* noop */ }
}

/**
 * Liefert den Nachweis dieses Kontos; existiert noch keiner, wird in der
 * Testphase einer gewürfelt (Selbstauskunft). Ab ~2027 kommt an dieser Stelle die
 * Wallet — der Rest der Kette bleibt gleich.
 */
export function ensureLocalEudiProof(): EudiProof {
  const existing = getLocalEudiProof();
  if (existing) return existing;
  const fresh: EudiProof = { source: "self", value: generateSelfEudiProofValue() };
  setLocalEudiProof(fresh);
  return fresh;
}

// ── Ableitung ────────────────────────────────────────────────────────────────

const ROOT_SALT = "aregoland/eudi-recovery/v1";
const ROOT_ITERATIONS = 200_000;
const HKDF_SALT_ID = "aregoland-eudi-recovery-id";
const HKDF_SALT_KEY = "aregoland-eudi-recovery-key";
const HKDF_INFO = "v1";

function base64UrlNoPad(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function bytesToBase64(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/**
 * Marke + Tresor-Schlüssel aus dem Nachweis. Zwei getrennte HKDF-Domänen über
 * derselben PBKDF2-Wurzel: wer die Marke hat (das Nest), kommt damit nicht an den
 * Schlüssel.
 */
export async function deriveEudiRecoveryMaterial(proof: EudiProof): Promise<EudiRecoveryMaterial> {
  const enc = new TextEncoder();
  const normalized = normalizeEudiProofValue(proof.value, proof.source);
  if (!normalized) throw new Error("eudi_recovery_empty_proof");

  const pbkdfKey = await crypto.subtle.importKey("raw", enc.encode(normalized), "PBKDF2", false, ["deriveBits"]);
  const rootBits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt: enc.encode(ROOT_SALT), iterations: ROOT_ITERATIONS },
    pbkdfKey, 256,
  );
  const root = await crypto.subtle.importKey("raw", rootBits, "HKDF", false, ["deriveBits"]);

  const idBits = await crypto.subtle.deriveBits(
    { name: "HKDF", hash: "SHA-256", salt: enc.encode(HKDF_SALT_ID), info: enc.encode(HKDF_INFO) },
    root, 256,
  );
  const keyBits = await crypto.subtle.deriveBits(
    { name: "HKDF", hash: "SHA-256", salt: enc.encode(HKDF_SALT_KEY), info: enc.encode(HKDF_INFO) },
    root, 256,
  );
  return {
    recoveryId: base64UrlNoPad(new Uint8Array(idBits)),
    key: await crypto.subtle.importKey("raw", keyBits, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]),
  };
}

// ── Tresor verschließen / öffnen ─────────────────────────────────────────────

/**
 * Verschließt den Tresor mit dem Nachweis-Schlüssel. Ergebnis ist base64 über
 * `iv(12) ‖ ciphertext+tag` — dasselbe Layout wie überall im Nest-Transport, damit
 * der Daemon den Blob rein durchreichen kann, ohne ihn zu verstehen.
 */
export async function sealRecoveryVault(mat: EudiRecoveryMaterial, vault: RecoveryVault): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv }, mat.key, new TextEncoder().encode(JSON.stringify(vault)) as BufferSource,
  );
  const out = new Uint8Array(12 + cipher.byteLength);
  out.set(iv, 0);
  out.set(new Uint8Array(cipher), 12);
  return bytesToBase64(out);
}

/**
 * Öffnet einen Tresor. `null` heißt: der Nachweis passt nicht (oder der Blob ist
 * kaputt) — beides ist für den Nutzer dasselbe, es gibt keinen zweiten Weg hinein.
 */
export async function openSealedRecoveryVault(
  mat: EudiRecoveryMaterial, sealed: string,
): Promise<RecoveryVault | null> {
  let bytes: Uint8Array;
  try { bytes = base64ToBytes(sealed); } catch { return null; }
  if (bytes.length < 12 + 16) return null;
  let plain: ArrayBuffer;
  try {
    plain = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: bytes.subarray(0, 12) as BufferSource },
      mat.key, bytes.subarray(12) as BufferSource,
    );
  } catch {
    return null;
  }
  let obj: Record<string, unknown>;
  try { obj = JSON.parse(new TextDecoder().decode(plain)); } catch { return null; }
  if (!obj || obj.v !== 1) return null;
  if (typeof obj.eudi_hash !== "string" || !obj.eudi_hash) return null;
  if (typeof obj.account_secret !== "string" || !obj.account_secret) return null;
  return {
    v: 1,
    eudi_hash: obj.eudi_hash,
    account_secret: obj.account_secret,
    guardian_ids: Array.isArray(obj.guardian_ids)
      ? obj.guardian_ids.filter((g): g is string => typeof g === "string" && g.length > 0)
      : [],
    created_at: typeof obj.created_at === "string" ? obj.created_at : "",
    ...(Array.isArray(obj.identities) ? { identities: readVaultIdentities(obj.identities) } : {}),
    ...(accountRecoveryJwkOf(obj.account_recovery_jwk) ? { account_recovery_jwk: accountRecoveryJwkOf(obj.account_recovery_jwk)! } : {}),
  };
}

/** 5713: an account recovery key as the vault may carry it — EC P-256 with its private half — or null. */
export function accountRecoveryJwkOf(v: unknown): JsonWebKey | null {
  if (!v || typeof v !== "object") return null;
  const j = v as Record<string, unknown>;
  if (j.kty !== "EC" || j.crv !== "P-256") return null;
  if (typeof j.x !== "string" || typeof j.y !== "string" || typeof j.d !== "string") return null;
  return { kty: "EC", crv: "P-256", x: j.x, y: j.y, d: j.d };
}

/**
 * Fingerabdruck des NACHWEISES — nur zum Wiedererkennen („ist das noch derselbe,
 * unter dem der Tresor verschlossen wurde?"). Ein reiner SHA-256: er soll billig
 * sein, denn er läuft bei jedem Start. Er taugt bewusst NICHT als Marke fürs Nest
 * — die geht durch PBKDF2 (siehe `deriveEudiRecoveryMaterial`) und liegt darum
 * nirgends neben diesem Wert.
 */
export async function eudiProofFingerprint(proof: EudiProof): Promise<string> {
  const normalized = normalizeEudiProofValue(proof.value, proof.source);
  const digest = await crypto.subtle.digest(
    "SHA-256", new TextEncoder().encode(`${proof.source}|${normalized}`) as BufferSource,
  );
  const view = new Uint8Array(digest);
  let hex = "";
  for (let i = 0; i < view.length; i++) hex += view[i].toString(16).padStart(2, "0");
  return hex;
}

/**
 * Fingerabdruck des Tresor-INHALTS (ohne Zeitstempel) — daran erkennt die App, ob
 * der beim Nest liegende Tresor noch zum aktuellen Stand passt. Wichtig nach einer
 * Konto-Geheimnis-Rotation (685): danach öffnet der alte Tresor zwar noch, liefert
 * aber ein Geheimnis, mit dem nichts Neues mehr lesbar ist.
 */
export async function recoveryVaultFingerprint(vault: RecoveryVault): Promise<string> {
  // 3301 (F4): the identities count only when there are any — a vault without
  // them keeps the fingerprint it always had (no needless deposit after an update).
  // 3642o: computed in the core (`core/src/cards/account/recovery.rs`). Since
  // then the identities are sorted by UTF-16 code units like the guardian ids
  // (CEO 3642ag) — `localeCompare` depended on the locale; for the ids the app
  // makes the order is the same.
  await whenCards();
  const core = queryCard<string>(CoreCard.Account, { recovery: { q: "fingerprint", vault: JSON.stringify(vault) } });
  // 5713: the account recovery key counts only when there is one — a vault
  // without it keeps its fingerprint; one with a new key is re-deposited.
  const d = vault.account_recovery_jwk?.d;
  if (!d) return core;
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${core}|account-recovery|${d}`) as BufferSource));
  let hex = "";
  for (let i = 0; i < digest.length; i++) hex += digest[i].toString(16).padStart(2, "0");
  return hex;
}
