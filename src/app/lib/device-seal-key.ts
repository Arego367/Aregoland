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

import { localKey } from "@/app/lib/local-store";
import { actCard, queryCard, CoreCard } from "@/app/lib/core/app-core";
import { signWithAccountKey } from "@/app/lib/account-key";
import type { UserIdentity } from "@/app/auth/identity";
localKey("aregoland_device_seal_key", {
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
   * Signatur des Identitäts-Schlüssels über die Siegel-Nutzlast — or, in the
   * account form, the account key's signature over the account-domain payload.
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

/*
 * 4455c: the rules — the canonical key form, the payloads and their two
 * domains, the record and the own cert's validity, the cert built and attached
 * only to the key it names, and the whole check of a received cert — run in
 * the core's account card (part `sealKeys`, start module,
 * `core/src/cards/account/seal_keys.rs`). Here: generating the ECDH pair and
 * signing (keystore, account key) — the platform.
 */
function sealAsk<T>(question: Record<string, unknown>): T {
  return queryCard<T>(CoreCard.Account, { sealKeys: question });
}
function sealAct<T>(action: Record<string, unknown>): T {
  return actCard<T>(CoreCard.Account, { sealKeys: action });
}
/** Values cross as JSON text (member order kept). */
function wire(v: unknown): string | undefined {
  return v === undefined ? undefined : JSON.stringify(v);
}
function parsed<T>(text: string | null): T | null {
  return text === null ? null : JSON.parse(text) as T;
}

/** Kanonische Form eines öffentlichen P-256-Schlüssels (feste Felder, feste Reihenfolge). */
export function canonicalSealJwk(jwk: JsonWebKey | null | undefined): string {
  return sealAsk<string>({ q: "canon", jwk: wire(jwk ?? null) });
}

/** What an identity key signs to vouch for a seal key (identity form). */
export function sealCertPayload(deviceId: string, sealJwk: JsonWebKey, at: number): string {
  return sealAsk<string>({ q: "payload", device: deviceId, jwk: wire(sealJwk), at, account: false });
}

function loadSealKey(): DeviceSealKeyRecord | null {
  return parsed<DeviceSealKeyRecord>(sealAsk<string | null>({ q: "record" }));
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
  return JSON.parse(sealAct<string>({ op: "lay", public: wire(publicKeyJwk), private: wire(privateKeyJwk) })) as DeviceSealKeyRecord;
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
  return parsed<SealCert>(sealAsk<string | null>({ q: "own" }));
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

type IssuePlan = { skip: true } | { existing: string } | { form: "identity" } | { form: "account"; accountKeyJwk: string };

async function issueSealCert(): Promise<SealCert | null> {
  const { loadIdentity, getSigningKey } = await import("@/app/auth/identity");
  const identity = loadIdentity();
  const plan = sealAsk<IssuePlan>({
    q: "issue", device: identity?.deviceId || undefined, hasPrivate: !!identity?.privateKeyJwk, keyType: identity?.keyType ?? undefined,
  });
  if ("skip" in plan || !identity) return null;
  if ("existing" in plan) return JSON.parse(plan.existing) as SealCert;
  try {
    const at = Date.now();
    let record: DeviceSealKeyRecord;
    let attach: Record<string, unknown>;
    if (plan.form === "account") {
      // Account form: no prompt. After the account key converged, the stored
      // certificate still names the predecessor and a passkey cannot certify
      // the winner without a touch; the merge record carries it over
      // (`getActorAccountKeyCertSig`), with the own chain's last links.
      const { getAccountKeyCertSig, getActorAccountKeyCertSig } = await import("@/app/lib/account-key-cert");
      const accountKeyJwk = JSON.parse(plan.accountKeyJwk) as JsonWebKey;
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
      const sig = await signWithAccountKey(sealAsk<string>({ q: "payload", device: identity.deviceId, jwk: wire(record.publicKeyJwk), at, account: true }));
      if (!sig) return null;
      attach = { accountKeyJwk: wire(accountKeyJwk), accountKeyCert, lineage: wire(lineage), sig };
    } else {
      record = await ensureDeviceSealKey();
      const { signData } = await import("@/app/auth/crypto");
      attach = { sig: await signData(getSigningKey(identity), sealAsk<string>({ q: "payload", device: identity.deviceId, jwk: wire(record.publicKeyJwk), at, account: false })) };
    }
    const out = sealAct<{ cert: string | null }>({
      op: "attach", device: identity.deviceId, identity: wire(identity.publicKeyJwk), seal: wire(record.publicKeyJwk), at, ...attach,
    });
    return parsed<SealCert>(out.cert);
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
 * chain must hold — the identity key certified exactly `accountKeyJwk` (as
 * `verifyActorAccountKeyCertificate`, which also refuses a retired account key),
 * and that account key signed this seal key for this device id under the
 * account domain. Any other `by` value, or any broken link, gives null.
 */
export async function verifySealCert(
  deviceId: string,
  identityJwk: JsonWebKey | null | undefined,
  cert: unknown,
): Promise<{ jwk: JsonWebKey; at: number } | null> {
  if (typeof deviceId !== "string") return null;
  const out = sealAsk<{ jwk: string; at: number } | null>({ q: "verify", device: deviceId, identity: wire(identityJwk ?? null), cert: wire(cert ?? null) });
  return out === null ? null : { jwk: JSON.parse(out.jwk) as JsonWebKey, at: out.at };
}

/** Privater Siegel-Schlüssel dieses Geräts, oder null wenn keiner angelegt ist. */
export function getDeviceSealPrivateKey(): JsonWebKey | null {
  return parsed<JsonWebKey>(sealAsk<string | null>({ q: "privateKey" }));
}
