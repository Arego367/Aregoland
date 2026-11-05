/**
 * Aregoland — Unterschriften des Download-Bereichs im Haus (Card 6.94).
 *
 * Ein Haus stellt Dateien bereit. Zwei Aussagen brauchen dafür die Unterschrift
 * des Hauses, und beide hängen an DERSELBEN Kette wie Gründer-/Rollen-Nachweis
 * (6.76), Rechte-Matrix (6.79) und Raum-Rechte (6.4) — die Konto-Schlüssel-Kette
 * aus 834 (`verifyAccountKeyChain`). KEIN neues Verfahren, nur zwei weitere
 * Artefakte darauf:
 *
 *  1) **Siegel** (`SpaceDownloadSeal`) — „Haus S stellt Eintrag E mit genau
 *     diesem Inhalt bereit". Es bindet den SHA-256 des KLARTEXTS, die Größe, den
 *     Datei-Namen, die Fassung und die Sorte (offen/gebunden). Damit ist es das,
 *     was ein Herunterladender prüft: kommt die Datei wirklich von diesem Haus,
 *     und ist sie unterwegs nicht vertauscht worden. Es ist selbst-tragend
 *     (Schlüssel-Material reist mit, die Arego-ID IST der Fingerabdruck des
 *     Schlüssels) — prüfbar ohne Verzeichnis, ohne Server und ohne dass der
 *     Gründer online ist. Genau deshalb trägt es auch die öffentliche Seite.
 *
 *  2) **Berechtigung** (`SpaceDownloadEntitlement`) — „Haus S erlaubt KONTO K den
 *     Eintrag E" für einen gebundenen Eintrag. Sie bindet den öffentlichen
 *     KONTO-Schlüssel des Berechtigten, KEIN Geräte-Merkmal: wer ein neues Gerät
 *     nimmt, behält seine Berechtigung, weil das Konto dasselbe bleibt
 *     (`account-key.ts` — der stabile, geräte-übergreifende Anker). Der
 *     Eintrags-Schlüssel reist im selben Artefakt, ECIES für genau diesen
 *     Konto-Schlüssel gewrappt (PWCv1, `cross-owner-crypto.ts`) — mitgelesen
 *     werden kann er von niemand anderem, auch nicht von einem Haus-Mitglied,
 *     durch dessen Gerät er hindurchreist.
 *
 * ZWEI UNTERZEICHNER-PFADE, exakt wie bei den Raum-Rechten (898):
 *  - OHNE `issuer_id`: der GRÜNDER hat unterschrieben; die Kette geht gegen
 *    `founder_id` auf.
 *  - MIT `issuer_id`: ein BEVOLLMÄCHTIGTER hat unterschrieben; seine vom Gründer
 *    signierte Vollmacht (`RoleDelegation` mit `CAP_ASSIGN_ROOM_RIGHTS` — der
 *    Kreis, der die Haus-Wolke ohnehin verwaltet) reist selbst-tragend mit.
 *    KEINE dritte Befugnis: eine neue hätte `planDelegationChanges` und die
 *    Gründer-Automatik mit aufreißen müssen, ohne etwas zu gewinnen — wer die
 *    Haus-Wolke verwaltet, verwaltet auch, was aus ihr heraus angeboten wird.
 *
 * JEDES ARTEFAKT HAT SEIN EIGENES PRÄFIX, verschieden von allen bisherigen —
 * eine Unterschrift aus einem Verfahren lässt sich nicht in ein anderes umdeuten
 * (Cross-Protocol-Schutz).
 *
 * ABGRENZUNG zum Schreib-Nachweis (`space-cloud-index-write-signature.ts`): der
 * sagt „Gerät X hat diesen Datensatz gemacht" — jedes Mitglied mit dem Häkchen
 * „hochladen" unterschreibt seine eigenen. Das Siegel sagt „das HAUS steht
 * dafür ein". Beide reisen am selben Datensatz und beantworten verschiedene
 * Fragen; keines ersetzt das andere.
 */

/*
 * 4015b: the rules run on the core (`core/src/cards/house/download_seals.rs`,
 * card 6 6.141 part 8b, start module), asked with the same questions as
 * `space-role-signature.ts` — the chain check, this device's signer, the
 * founder's other device, the certificate and the signature (`roleRules`).
 */

import { type RoleDelegation, ownRecord, roleRules } from "@/app/lib/space-role-signature";
import { houseRoles, houseRolesAsync, houseText as T } from "@/app/lib/core/house-core";

/** Die beiden Sorten Eintrag (Achse 2). Siehe Card 6.94. */
export type SpaceDownloadAccess = 'open' | 'bound';

/** The canonical form of a public account key: `kty`, `crv`, `x`, `y` in this order (`""` for none). */
export function canonicalAccountPub(jwk: JsonWebKey | null | undefined): string {
  return houseRoles('canonicalAccountPub', { jwk: T(jwk) });
}

/** The ACCOUNT ID: the fingerprint of the public account key, like an Arego-ID; `""` where none. */
export async function accountIdFromAccountKey(jwk: JsonWebKey | null | undefined): Promise<string> {
  return houseRoles('accountIdFromAccountKey', { jwk: T(jwk) });
}

// ── 1) the seal over one entry ───────────────────────────────────────────────

/**
 * Selbst-tragende Unterschrift des Hauses über GENAU einen Download-Eintrag.
 * Reist als Feld `seal` im Index-Datensatz mit (und damit auch auf die
 * öffentliche Seite), bleibt beim Empfänger liegen und wird von dort
 * weitergereicht.
 *
 * Was NICHT gebunden ist: Titel, Beschreibung, Raum und der Schalter für die
 * öffentliche Seite. Die ändert die Verwaltung, ohne dass die Datei eine andere
 * wird — ein Siegel, das an ihnen hinge, müsste bei jeder Umbenennung neu
 * ausgestellt werden. Was die DATEI ausmacht, ist gebunden: ihr Inhalt (Hash),
 * ihre Größe, ihr Name, ihre Fassung und ihre Sorte.
 */
export interface SpaceDownloadSeal {
  v: 1;
  space_id: string;
  entry_id: string;
  /** SHA-256 des KLARTEXTS, hex, klein geschrieben. */
  content_hash: string;
  /** Größe des Klartexts in Bytes. */
  size_bytes: number;
  file_name: string;
  /** Fassung, wie sie das Haus vergibt (frei, z.B. „1.4.2"). Darf leer sein. */
  version: string;
  access: SpaceDownloadAccess;
  /** ISO-Zeitstempel des Siegels — Teil der Unterschrift. */
  sealed_at: string;
  /** Der GRÜNDER des Hauses = Autoritäts-Anker, gegen den geprüft wird. */
  founder_id: string;
  /** Schlüssel-Material des UNTERZEICHNERS (Gründer oder Bevollmächtigter). */
  founder_identity_public_key_jwk: JsonWebKey;
  founder_account_key_jwk: JsonWebKey;
  founder_account_key_cert: string;
  account_signature: string;
  /** Geräte-ID des Bevollmächtigten, der unterschrieben hat. Fehlt = Gründer. */
  issuer_id?: string;
  /** Die vom GRÜNDER signierte Vollmacht, die `issuer_id` das Siegeln erlaubt. */
  delegation?: RoleDelegation;
}

/** The seal's canonical signing string (name and version as JSON, so a `|` keeps the fields apart). */
export function spaceDownloadSealCanonical(
  s: Pick<
    SpaceDownloadSeal,
    | "space_id" | "entry_id" | "content_hash" | "size_bytes" | "file_name"
    | "version" | "access" | "sealed_at" | "founder_id" | "issuer_id"
  >,
): string {
  return houseRoles('spaceDownloadSealCanonical', { s: T(s) });
}

/**
 * Issues a seal: without `delegation` as the FOUNDER (or his other device), with
 * it as a delegate. `allowTouch` is ON by default (sealing is a deliberate act).
 * `null` when it cannot be signed — the entry then goes in WITHOUT a seal.
 */
export async function createSpaceDownloadSeal(args: {
  spaceId: string;
  entryId: string;
  contentHash: string;
  sizeBytes: number;
  fileName: string;
  version: string;
  access: SpaceDownloadAccess;
  founderId: string;
  sealedAt?: string;
  delegation?: RoleDelegation | null;
  allowTouch?: boolean;
}): Promise<SpaceDownloadSeal | null> {
  const out = await houseRolesAsync<SpaceDownloadSeal | null>('createSpaceDownloadSeal', { args: T(args) }, roleRules);
  if (out?.delegation && args.delegation) out.delegation = ownRecord(out.delegation, [args.delegation]);
  return out;
}

/**
 * The receiver's check of a seal against the EXPECTED founder: form, the binding
 * to house, entry and content, the delegation at `sealed_at` and — unless it is
 * kept already (`grandfathered`) — now, and the full account key chain.
 */
export async function verifySpaceDownloadSeal(
  seal: SpaceDownloadSeal | null | undefined,
  expected: {
    spaceId: string;
    founderId: string;
    entryId?: string;
    /** The expected content hash (the record's `contentHash`). */
    contentHash?: string;
    sizeBytes?: number;
    access?: SpaceDownloadAccess;
    /** The expected file name and version (the record's); not compared when absent. */
    fileName?: string;
    version?: string;
    knownDelegations?: readonly RoleDelegation[];
    now?: number;
    grandfathered?: boolean;
  },
): Promise<boolean> {
  return houseRolesAsync('verifySpaceDownloadSeal', { seal: T(seal), expected: T(expected) }, roleRules);
}

// ── 2) the entitlement to a bound entry ──────────────────────────────────────

/**
 * Selbst-tragende Unterschrift des Hauses „Konto K darf Eintrag E öffnen",
 * zusammen mit dem für genau dieses Konto gewrappten Eintrags-Schlüssel.
 *
 * Sie bindet den KONTO-Schlüssel, nicht ein Gerät: die Berechtigung wandert mit
 * der Person auf jedes ihrer Geräte, und ein Geräte-Verlust nimmt sie ihr nicht.
 * Deshalb steht hier `account_public_key_jwk` und keine `device_id`.
 */
export interface SpaceDownloadEntitlement {
  v: 1;
  space_id: string;
  entry_id: string;
  /** Kennung des berechtigten Kontos (Fingerabdruck des Konto-Schlüssels). */
  account_id: string;
  /** Der öffentliche Konto-Schlüssel selbst — `account_id` hasht auf ihn. */
  account_public_key_jwk: JsonWebKey;
  /** Generation des Eintrags-Schlüssels (der Datensatz nennt dieselbe). */
  key_id: string;
  /** Eintrags-Schlüssel, PWCv1 für `account_public_key_jwk` gewrappt (Base64). */
  wrapped_key: string;
  granted_at: string;
  /** ISO-Ablauf, oder `null` für unbefristet (der Regelfall — siehe Card). */
  expires_at: string | null;
  founder_id: string;
  founder_identity_public_key_jwk: JsonWebKey;
  founder_account_key_jwk: JsonWebKey;
  founder_account_key_cert: string;
  account_signature: string;
  issuer_id?: string;
  delegation?: RoleDelegation;
}

/** The entitlement's canonical signing string (the wrapped key and the account key bound in it). */
export function spaceDownloadEntitlementCanonical(
  e: Pick<
    SpaceDownloadEntitlement,
    | "space_id" | "entry_id" | "account_id" | "key_id" | "wrapped_key"
    | "granted_at" | "expires_at" | "founder_id" | "issuer_id"
  > & { account_public_key_jwk: JsonWebKey },
): string {
  return houseRoles('spaceDownloadEntitlementCanonical', { e: T(e) });
}

/**
 * Issues an entitlement, as the founder or a delegate like the seal. The caller
 * has wrapped the entry key for the account (`wrappedKey`); no key material in
 * the clear passes here.
 */
export async function createSpaceDownloadEntitlement(args: {
  spaceId: string;
  entryId: string;
  accountId: string;
  accountPublicKeyJwk: JsonWebKey;
  keyId: string;
  wrappedKey: string;
  grantedAt?: string;
  expiresAt?: string | null;
  founderId: string;
  delegation?: RoleDelegation | null;
  allowTouch?: boolean;
}): Promise<SpaceDownloadEntitlement | null> {
  const out = await houseRolesAsync<SpaceDownloadEntitlement | null>('createSpaceDownloadEntitlement', { args: T(args) }, roleRules);
  if (out?.delegation && args.delegation) out.delegation = ownRecord(out.delegation, [args.delegation]);
  return out;
}

/**
 * The receiver's check of an entitlement: as the seal's, plus the account id
 * that must be the carried key's fingerprint and the expiry (`null` = unlimited).
 */
export async function verifySpaceDownloadEntitlement(
  ent: SpaceDownloadEntitlement | null | undefined,
  expected: {
    spaceId: string;
    founderId: string;
    entryId?: string;
    accountId?: string;
    knownDelegations?: readonly RoleDelegation[];
    now?: number;
    grandfathered?: boolean;
  },
): Promise<boolean> {
  return houseRolesAsync('verifySpaceDownloadEntitlement', { ent: T(ent), expected: T(expected) }, roleRules);
}

// ── who may sign here ────────────────────────────────────────────────────────

/**
 * May I seal and grant in this house, and with what? The founder gets
 * `delegation: null`, a delegate his delegation that carries the room-rights
 * power NOW; everyone else `allowed: false`. The same circle as
 * `resolveRoomRightsSigner` (898).
 */
export async function resolveSpaceDownloadSigner(args: {
  spaceId: string;
  founderId: string;
  roleDelegations: unknown;
  myDeviceId: string;
  now?: number;
}): Promise<{ allowed: boolean; delegation: RoleDelegation | null }> {
  const out = await houseRolesAsync<{ allowed: boolean; delegation: RoleDelegation | null }>('resolveSpaceDownloadSigner', { args: T(args) }, roleRules);
  return { ...out, delegation: ownRecord(out.delegation, Array.isArray(args.roleDelegations) ? args.roleDelegations : []) };
}
