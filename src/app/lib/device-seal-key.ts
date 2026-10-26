/**
 * Siegel-Schlüssel eines Geräts (876y) — der Weg, wie ein Gerät mit
 * HARDWARE-Identität einen verschlossenen Umschlag überhaupt öffnen kann.
 *
 * **Das Problem.** Die Geräte-Kopplung (Tür C, `device-pairing.ts`) schickt den
 * Konto-Anker E2E-verschlüsselt an das neue Gerät: Der Sender macht ECDH gegen
 * dessen öffentlichen Schlüssel, der Empfänger entschlüsselt mit seinem privaten.
 * Auf der Android-Hülle liegt der Identitäts-Schlüssel aber im **Android
 * Keystore** (`keyType: 'android-keystore'`, jede frische Installation — die
 * Hülle meldet `hardwareKeystore: true`). Ein Keystore-Schlüssel verlässt die
 * Hardware nie: es gibt kein `privateKeyJwk`, und die WebView-WebCrypto kann mit
 * ihm kein ECDH rechnen (ein nativer Schlüssel-Einigungs-Weg existiert nicht).
 * `decodeReceivedAccountAnchor` brach darum mit `device_pairing_no_software_key`
 * ab — das neue Gerät koppelte sich nie und schickte auch keine Quittung, und
 * das scannende Gerät zeigte nach 20 s „beide Geräte müssen online sein"
 * (Aras' Befund, Deckblatt 876). Betroffen war JEDE Kopplung auf ein
 * Android-Hüllen-Gerät, nicht nur der Verwalter-Weg.
 *
 * **Die Lösung.** Ein Gerät ohne verwendbaren Software-Schlüssel legt sich
 * zusätzlich ein reines **Siegel-Schlüsselpaar** an (ECDH P-256, Software). Es
 * dient AUSSCHLIESSLICH zum Öffnen zugestellter Umschläge:
 *
 * * **Es unterschreibt nichts.** Identität, Eigentümer-Nachweis und jede Signatur
 *   bleiben beim Hardware-Schlüssel — der Sicherheits-Kern wird NICHT aufgeweicht.
 *   Die Geräte-ID bleibt der Fingerabdruck des Identitäts-Schlüssels, die
 *   Selbst-Zertifizierung im QR prüft weiter genau den.
 * * **Es verlässt das Gerät nie** — kein Geräte-Abgleich, keine Cloud, kein
 *   Server. Nur der ÖFFENTLICHE Teil reist mit, im Koppel-Code des Geräts und
 *   (2952) in der Siegel-Beglaubigung ({@link ensureSealCert}).
 * * **Nur wo nötig.** Ein Gerät mit Software-Identität legt gar keinen an und
 *   sendet den unveränderten zweiteiligen Koppel-Code — dort ändert sich nichts,
 *   also kann dort auch nichts kaputtgehen.
 *
 * Was ein Angreifer damit gewinnen könnte: Wer den privaten Siegel-Schlüssel
 * eines Geräts stiehlt, kann an dieses Gerät gerichtete Umschläge öffnen. Er
 * müsste dafür den lokalen Speicher des Geräts haben — dann läge auf einem
 * Software-Konto ohnehin der ganze Identitäts-Schlüssel offen. Für das
 * Hardware-Konto bleibt der Unterschied echt: Unterschreiben (und damit die
 * Identität übernehmen) kann er weiterhin NICHT.
 *
 * **Die Beglaubigung (2952).** Der Koppel-Code trägt den Siegel-Schlüssel über
 * einen Weg, dem beide Seiten trauen (der Bildschirm). Alle anderen Absender —
 * Verwalter-Weiterleitung, Kind-Stand, Haus-Beitritt, Wolken-Namen — kennen nur
 * den Identitäts-Schlüssel und siegelten bisher darauf: auf einem Keystore-Gerät
 * blieb das zu. Darum unterschreibt der Identitäts-Schlüssel EINMAL den
 * Siegel-Schlüssel samt Geräte-Kennung ({@link SealCert}). Die Beglaubigung
 * reist offen mit (Geräte-Liste, Anwesenheit); der Empfänger prüft sie
 * ({@link verifySealCert}) und siegelt von da an auf den Siegel-Schlüssel
 * (`getSealingKey` in `learned-identity-keys.ts`, angewendet in
 * `encryptForRecipient`). Ein Server, der eine fremde Beglaubigung unterschiebt,
 * scheitert an der Unterschrift: nur der Identitäts-Schlüssel, dessen
 * Fingerabdruck die Kennung IST, kann sie leisten. Der Keystore-Schlüssel
 * unterschreibt ohne Abfrage (`setUserAuthenticationRequired(false)`), die
 * Beglaubigung entsteht also still beim Start.
 *
 * **Account form (passkey).** A passkey identity key prompts on every signature,
 * so it never signs the seal key. Instead the software account key signs it
 * (own domain, {@link accountSealCertPayload}), and the cert carries the
 * account key plus the identity key's account-key certificate
 * (`account-key-cert.ts`). A receiver checks the whole chain: device id ->
 * identity key (self-certifying) -> account-key certificate -> account key ->
 * seal key; any broken link drops the cert and sealing stays on the identity
 * key. A passkey device without an account-key certificate gets no seal cert
 * until its first deliberate tap; `ensureAccountKeyCert` issues it right after
 * that tap, without a second prompt. Receivers that only know the identity
 * form fail the signature check and keep sealing to the identity key.
 *
 * EISERNE REGEL: Eigenbau über die Plattform-WebCrypto, dieselben Primitive wie
 * die Geräte-Identität — keine Fremd-Abhängigkeit. Nichts davon liegt am Server.
 */

import { writeLocal, localKey } from "@/app/lib/local-store";
import { getAccountPublicKeyJwk, signWithAccountKey } from "@/app/lib/account-key";
import type { UserIdentity } from "@/app/auth/identity";
const SEAL_KEY_STORAGE = localKey("aregoland_device_seal_key", {
  stays: "secret",
  why: "Privater Siegel-Schlüssel dieses Geräts und seine Beglaubigung; der private Teil bleibt hier, der öffentliche reist im Koppel-Code und in der Siegel-Beglaubigung (Geräteliste).",
});

interface DeviceSealKeyRecord {
  publicKeyJwk: JsonWebKey;
  privateKeyJwk: JsonWebKey;
  createdAt: string;
  /** 2952: die Beglaubigung (identity or account form), sobald sie steht. */
  cert?: SealCert;
}

/**
 * 2952: „Der Identitäts-Schlüssel von Gerät X steht für diesen Siegel-Schlüssel."
 * Öffentlich; reist opak mit und wird beim Empfänger geprüft ({@link verifySealCert}).
 */
export interface SealCert {
  /** Öffentlicher Siegel-Schlüssel (ECDH P-256). */
  jwk: JsonWebKey;
  /** Ausstellungs-Zeitpunkt (ms) — der neuere gewinnt beim Empfänger. */
  at: number;
  /**
   * Signatur des Identitäts-Schlüssels über {@link sealCertPayload} — or, in the
   * account form, the account key's signature over {@link accountSealCertPayload}.
   */
  sig: string;
  /** Account form only: the account key signed, not the identity key. */
  by?: "account";
  /** Account form only: the signing account key (canonical public JWK). */
  accountKeyJwk?: JsonWebKey;
  /** Account form only: the identity key's certificate over `accountKeyJwk`. */
  accountKeyCert?: string;
  /**
   * Account form only, after the account key CONVERGED: `accountKeyCert` names
   * the losing predecessor, and these succession statements (the winner's own
   * `merge` record among them) show the current key took it over — read as in
   * `verifyActorAccountKeyCertificate`. Absent otherwise.
   */
  lineage?: unknown[];
}

/** Domänen-Trenner — mit keiner anderen Identitäts-Signatur verwechselbar. */
const SEAL_CERT_DOMAIN = "aregoland-seal-key:v1|";
/** Separate domain for the account form; never the identity-form payload. */
const SEAL_CERT_ACCOUNT_DOMAIN = "aregoland-seal-key:v1:account|";

/** Kanonische Form eines öffentlichen P-256-Schlüssels (feste Felder, feste Reihenfolge). */
export function canonicalSealJwk(jwk: JsonWebKey | null | undefined): string {
  if (!jwk) return "";
  return JSON.stringify({ kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y });
}

function sealCertPayload(deviceId: string, jwk: JsonWebKey, at: number): string {
  return `${SEAL_CERT_DOMAIN}${deviceId}|${canonicalSealJwk(jwk)}|${at}`;
}

function accountSealCertPayload(deviceId: string, jwk: JsonWebKey, at: number): string {
  return `${SEAL_CERT_ACCOUNT_DOMAIN}${deviceId}|${canonicalSealJwk(jwk)}|${at}`;
}

function isP256PublicJwk(jwk: unknown): jwk is JsonWebKey {
  if (!jwk || typeof jwk !== "object") return false;
  const k = jwk as JsonWebKey;
  return k.kty === "EC" && k.crv === "P-256" && typeof k.x === "string" && typeof k.y === "string";
}

function loadSealKey(): DeviceSealKeyRecord | null {
  try {
    const raw = localStorage.getItem(SEAL_KEY_STORAGE);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed?.publicKeyJwk || !parsed?.privateKeyJwk) return null;
    return parsed as DeviceSealKeyRecord;
  } catch {
    return null;
  }
}

/**
 * Legt den Siegel-Schlüssel an, falls noch keiner da ist, und gibt ihn zurück.
 * Idempotent — ein einmal angelegter Schlüssel wird NIE ersetzt: sonst könnte das
 * Gerät einen bereits unterwegs befindlichen Umschlag nicht mehr öffnen.
 */
export async function ensureDeviceSealKey(): Promise<DeviceSealKeyRecord> {
  const existing = loadSealKey();
  if (existing) return existing;
  const pair = await crypto.subtle.generateKey(
    { name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"],
  );
  const publicKeyJwk = await crypto.subtle.exportKey("jwk", pair.publicKey);
  const privateKeyJwk = await crypto.subtle.exportKey("jwk", pair.privateKey);
  const record: DeviceSealKeyRecord = {
    publicKeyJwk,
    privateKeyJwk,
    createdAt: new Date().toISOString(),
  };
  writeLocal(SEAL_KEY_STORAGE, JSON.stringify(record));
  return record;
}

/**
 * 2952: Der Schlüssel, mit dem DIESES Gerät einen an es gesiegelten Umschlag
 * öffnet — der Software-Identitäts-Schlüssel, oder auf einem Hardware-Konto der
 * Siegel-Schlüssel. Null, wenn keiner da ist (dann bleibt der Umschlag zu).
 */
export function getOpeningKey(identity: Pick<UserIdentity, "privateKeyJwk"> | null | undefined): JsonWebKey | null {
  if (!identity) return null;
  return identity.privateKeyJwk ?? getDeviceSealPrivateKey();
}

/**
 * 3764p: the key to seal something for this device ITSELF — the counterpart of
 * {@link getOpeningKey}: the identity's public key where its software key
 * opens, else the public half of the device's own seal key (laid if missing).
 * No certificate is needed for that — the certificate is for others to trust
 * the key; this device holds the key itself.
 */
export async function getOwnSealingKey(
  identity: Pick<UserIdentity, "privateKeyJwk" | "publicKeyJwk"> | null | undefined,
): Promise<JsonWebKey | null> {
  if (!identity) return null;
  if (identity.privateKeyJwk) return identity.publicKeyJwk;
  return (await ensureDeviceSealKey()).publicKeyJwk;
}

/**
 * 2952: Die eigene Beglaubigung, falls sie schon steht (synchron, signiert nichts).
 * An account-form cert only counts while it names the CURRENT account key: after
 * a rotation it is treated as missing and reissued ({@link ensureSealCert}).
 */
export function getOwnSealCert(): SealCert | null {
  const record = loadSealKey();
  if (!record?.cert) return null;
  if (canonicalSealJwk(record.cert.jwk) !== canonicalSealJwk(record.publicKeyJwk)) return null;
  if (record.cert.by === "account") {
    const current = getAccountPublicKeyJwk();
    if (!current || !record.cert.accountKeyJwk
      || canonicalSealJwk(record.cert.accountKeyJwk) !== canonicalSealJwk(current)) return null;
  }
  return record.cert;
}

let sealCertInFlight: Promise<SealCert | null> | null = null;

/**
 * 2952: Legt Siegel-Schlüssel und Beglaubigung an, falls dieses Gerät sie braucht.
 * Ein Software-Konto (`privateKeyJwk` vorhanden) braucht keine und bekommt keine.
 * Android keystore signs the identity form silently. A passkey device never
 * signs with its identity key here: it gets the account form, signed by the
 * account key, and only once its account-key certificate exists.
 * Liefert die Beglaubigung, oder null (Software-Konto, Passkey ohne
 * Konto-Schlüssel-Beglaubigung, Signieren gescheitert — etwa am gesperrten
 * Telefon; der nächste Start holt es nach). Concurrent calls share one run, so
 * two first calls cannot create two different seal keys.
 */
export function ensureSealCert(): Promise<SealCert | null> {
  if (!sealCertInFlight) {
    sealCertInFlight = issueSealCert().finally(() => { sealCertInFlight = null; });
  }
  return sealCertInFlight;
}

async function issueSealCert(): Promise<SealCert | null> {
  const { loadIdentity, getSigningKey } = await import("@/app/auth/identity");
  const identity = loadIdentity();
  if (!identity?.deviceId || identity.privateKeyJwk) return null;
  const existing = getOwnSealCert();
  if (existing) return existing;
  try {
    let record: DeviceSealKeyRecord;
    let cert: SealCert;
    const at = Date.now();
    if (identity.keyType === "webauthn") {
      // Account form: no prompt. Without a certified account key there is nothing to sign with.
      const { getAccountKeyCertSig, getActorAccountKeyCertSig } = await import("@/app/lib/account-key-cert");
      const accountKeyJwk = getAccountPublicKeyJwk();
      if (!accountKeyJwk) return null;
      // After the account key converged, the stored certificate still names the
      // predecessor and a passkey cannot certify the winner without a touch. The
      // merge record signed by the winner carries it over — the same way a group
      // actor proof does (`getActorAccountKeyCertSig`).
      let accountKeyCert = getAccountKeyCertSig();
      let lineage: unknown[] | undefined;
      if (!accountKeyCert) {
        const { getAccountKeyLineage } = await import("@/app/lib/account-key");
        const { MAX_CARRIED_SUCCESSIONS } = await import("@/app/lib/account-key-lineage");
        const own: unknown[] = getAccountKeyLineage();
        accountKeyCert = await getActorAccountKeyCertSig(own);
        if (accountKeyCert && own.length) lineage = own.slice(-MAX_CARRIED_SUCCESSIONS);
      }
      if (!accountKeyCert) return null;
      record = await ensureDeviceSealKey();
      const sig = await signWithAccountKey(accountSealCertPayload(identity.deviceId, record.publicKeyJwk, at));
      if (!sig) return null;
      cert = {
        jwk: JSON.parse(canonicalSealJwk(record.publicKeyJwk)) as JsonWebKey,
        at,
        sig,
        by: "account",
        accountKeyJwk: JSON.parse(canonicalSealJwk(accountKeyJwk)) as JsonWebKey,
        accountKeyCert,
        ...(lineage ? { lineage } : {}),
      };
      // Store only what a receiver accepts (the account key may have changed while signing).
      if (!(await verifySealCert(identity.deviceId, identity.publicKeyJwk, cert))) return null;
    } else {
      record = await ensureDeviceSealKey();
      const { signData } = await import("@/app/auth/crypto");
      const sig = await signData(getSigningKey(identity), sealCertPayload(identity.deviceId, record.publicKeyJwk, at));
      cert = { jwk: JSON.parse(canonicalSealJwk(record.publicKeyJwk)) as JsonWebKey, at, sig };
    }
    // Never attach the cert to a different seal key than the one it names.
    const current = loadSealKey();
    if (!current || canonicalSealJwk(current.publicKeyJwk) !== canonicalSealJwk(record.publicKeyJwk)) return null;
    writeLocal(SEAL_KEY_STORAGE, JSON.stringify({ ...current, cert }));
    return cert;
  } catch {
    return null;
  }
}

/**
 * 2952: Prüft eine fremde Beglaubigung: die Kennung muss der Fingerabdruck von
 * `identityJwk` sein, und dieser Schlüssel muss genau diesen Siegel-Schlüssel für
 * genau diese Kennung unterschrieben haben. Liefert den geprüften Siegel-Schlüssel
 * (kanonisch) oder null.
 *
 * Account form (`by: "account"`): instead of the identity signature the full
 * chain must hold — the identity key certified exactly `accountKeyJwk`
 * (`verifyAccountKeyCertificate`, which also refuses a retired account key), and
 * that account key signed this seal key for this device id under the account
 * domain. Any other `by` value, or any broken link, gives null.
 */
export async function verifySealCert(
  deviceId: string,
  identityJwk: JsonWebKey | null | undefined,
  cert: unknown,
): Promise<{ jwk: JsonWebKey; at: number } | null> {
  if (!deviceId || !identityJwk || !cert || typeof cert !== "object") return null;
  const c = cert as Partial<SealCert>;
  if (!c.jwk || typeof c.jwk !== "object" || typeof c.sig !== "string" || typeof c.at !== "number" || !Number.isFinite(c.at)) return null;
  const jwk = c.jwk as JsonWebKey;
  if (!isP256PublicJwk(jwk)) return null;
  try {
    const { isKeySelfCertifying } = await import("@/app/lib/learned-identity-keys");
    if (!(await isKeySelfCertifying(deviceId, identityJwk))) return null;
    if (c.by === undefined) {
      const { verifyAnyIdentitySignature } = await import("@/app/auth/crypto");
      if (!(await verifyAnyIdentitySignature(identityJwk, c.sig, sealCertPayload(deviceId, jwk, c.at)))) return null;
    } else {
      if (c.by !== "account" || !isP256PublicJwk(c.accountKeyJwk) || typeof c.accountKeyCert !== "string") return null;
      const accountKeyJwk = JSON.parse(canonicalSealJwk(c.accountKeyJwk)) as JsonWebKey;
      const { MAX_CARRIED_SUCCESSIONS } = await import("@/app/lib/account-key-lineage");
      if (c.lineage !== undefined && (!Array.isArray(c.lineage) || c.lineage.length > MAX_CARRIED_SUCCESSIONS)) return null;
      // Strict when no lineage travels; with one, a certificate over a
      // predecessor the current key converged from also holds — never over a
      // key replaced at a device removal (retired keys stay refused there).
      const { verifyActorAccountKeyCertificate } = await import("@/app/lib/account-key-cert");
      if (!(await verifyActorAccountKeyCertificate({
        deviceId, identityPublicKeyJwk: identityJwk, accountKeyJwk, accountKeyCert: c.accountKeyCert,
        lineage: c.lineage ?? null,
      }))) return null;
      // verifyData refuses a WebAuthn envelope: the account key is a plain software key.
      const { verifyData } = await import("@/app/auth/crypto");
      if (!(await verifyData(accountKeyJwk, c.sig, accountSealCertPayload(deviceId, jwk, c.at)))) return null;
    }
    return { jwk: JSON.parse(canonicalSealJwk(jwk)) as JsonWebKey, at: c.at };
  } catch {
    return null;
  }
}

/** Privater Siegel-Schlüssel dieses Geräts, oder null wenn keiner angelegt ist. */
export function getDeviceSealPrivateKey(): JsonWebKey | null {
  return loadSealKey()?.privateKeyJwk ?? null;
}
