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

import { hausIdentity } from '@/app/lib/identities/haus-identity';
import { verifyStoredAccountKeyChain, ensureAccountKeyCert } from "@/app/lib/account-key-cert";
import { getAccountPublicKeyJwk, signWithAccountKey } from "@/app/lib/account-key";
import { deriveDeviceIdFromJwk } from "@/app/auth/crypto";

import {
  CAP_ASSIGN_ROOM_RIGHTS,
  delegationAllowsAt,
  mergeRoleDelegations,
  verifyRoleDelegation,
  type RoleDelegation,
} from "@/app/lib/space-role-signature";
import { founderSiblingPersona } from "@/app/lib/founder-signing";

/**
 * Toleranz gegen Uhren-Versatz für einen Zeitstempel aus der ZUKUNFT — wie bei
 * allen Artefakten dieser Kette. Ein signierter Stempel lässt sich nicht kappen
 * (das bräche die Unterschrift), also wird er verworfen. Ohne die Grenze könnte
 * ein Bevollmächtigter ein Siegel weit vordatieren und damit jede spätere echte
 * Fassung des Gründers dauerhaft überstimmen.
 */
const FUTURE_TOLERANCE_MS = 5 * 60 * 1000;

/** Die beiden Sorten Eintrag (Achse 2). Siehe Card 6.94. */
export type SpaceDownloadAccess = 'open' | 'bound';

// ── Konto-Kennung ────────────────────────────────────────────────────────────

/**
 * Kanonische Form eines öffentlichen Konto-Schlüssels — nur die fachlichen
 * Kurven-Felder in fester Reihenfolge. Spiegelt `canonicalPublicJwk` aus
 * `account-key.ts` und `canonicalAccountKeyPub` aus `account-key-cert.ts`: alle
 * drei müssen denselben String bilden, sonst passt eine Unterschrift nicht mehr
 * zu dem Schlüssel, den sie meint.
 */
export function canonicalAccountPub(jwk: JsonWebKey | null | undefined): string {
  if (!jwk) return "";
  return JSON.stringify({ kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y });
}

/**
 * Die KONTO-KENNUNG: der Fingerabdruck des öffentlichen Konto-Schlüssels,
 * gebildet wie eine Arego-ID (`deriveDeviceIdFromJwk`). Sie ist der Schlüssel,
 * unter dem eine Berechtigung abgelegt und wiedergefunden wird, und sie bleibt
 * dieselbe, wenn die Person das Gerät wechselt — genau das ist der Unterschied
 * zu einem Geräte-Merkmal.
 *
 * Sie ist KEIN zweiter Geheimnis-Träger: sie ist aus dem öffentlichen Schlüssel
 * ableitbar, den das Artefakt ohnehin mitführt. Sie steht daneben, damit ein
 * Nachschlagen ohne Krypto möglich ist.
 */
export async function accountIdFromAccountKey(jwk: JsonWebKey | null | undefined): Promise<string> {
  if (!jwk) return "";
  try {
    return await deriveDeviceIdFromJwk(jwk);
  } catch {
    return "";
  }
}

// ── 1) Siegel über einen Eintrag ─────────────────────────────────────────────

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

/**
 * Kanonischer Signier-String des Siegels (an EINER Stelle definiert). Name und
 * Fassung stehen als JSON im String — sonst verschöbe ein Datei-Name mit einem
 * `|` darin die Feld-Grenzen und zwei verschiedene Siegel bekämen denselben
 * Signier-String.
 */
export function spaceDownloadSealCanonical(
  s: Pick<
    SpaceDownloadSeal,
    | "space_id" | "entry_id" | "content_hash" | "size_bytes" | "file_name"
    | "version" | "access" | "sealed_at" | "founder_id" | "issuer_id"
  >,
): string {
  const body = [
    s.space_id, s.entry_id, s.founder_id,
    ...(s.issuer_id ? [s.issuer_id] : []),
    s.content_hash, String(s.size_bytes), s.access,
    JSON.stringify(s.file_name ?? ""), JSON.stringify(s.version ?? ""),
    s.sealed_at,
  ].join("|");
  return `${s.issuer_id ? "space-download-seal-d" : "space-download-seal"}|${body}`;
}

/**
 * Stellt ein Siegel aus. Ohne `delegation` unterschreibe ich als GRÜNDER (dann
 * muss ich es auch sein, sonst verwirft es jeder Empfänger), mit `delegation`
 * als Bevollmächtigter.
 *
 * `allowTouch` ist standardmäßig AN: siegeln ist eine bewusste Bedien-Aktion
 * („diese Datei biete ich an"), anders als das beiläufige Unterschreiben eines
 * Index-Datensatzes. Auf einem Fingerabdruck-Konto darf dafür einmal das
 * Fenster aufgehen; danach unterschreibt der Konto-Schlüssel touch-frei.
 *
 * `null`, wenn nicht unterschrieben werden kann — der Aufrufer stellt den
 * Eintrag dann OHNE Siegel ein (er ist damit nicht öffentlich zeigbar, siehe
 * `space-downloads.ts`), statt ein wertloses Feld zu erfinden.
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
  const identity = hausIdentity(args.spaceId);
  const accountKeyJwk = getAccountPublicKeyJwk(identity?.deviceId);
  if (!identity?.deviceId || !identity.publicKeyJwk || !accountKeyJwk) return null;
  if (!args.spaceId || !args.entryId || !args.founderId) return null;
  if (!/^[0-9a-f]{64}$/.test(args.contentHash ?? "")) return null;
  if (!Number.isFinite(args.sizeBytes) || args.sizeBytes < 0) return null;
  const del = args.delegation ?? null;
  // Eine mitgegebene Vollmacht muss auf MICH lauten, sonst verwirft sie jeder.
  if (del && del.delegate_device_id !== identity.deviceId) return null;
  // 3510aw: on the founder's other device, sign AS the founder device (founder-signing.ts).
  const viaSibling = !del && identity.deviceId !== args.founderId ? founderSiblingPersona(args.spaceId, args.founderId) : null;
  if (!del && identity.deviceId !== args.founderId && !viaSibling) return null;
  const sealedAt = args.sealedAt ?? new Date().toISOString();
  if (!Number.isFinite(Date.parse(sealedAt))) return null;
  const cert = viaSibling ? viaSibling.accountKeyCert : await ensureAccountKeyCert({ allowTouch: args.allowTouch ?? true }, identity.deviceId);
  if (!cert) return null;
  const base = {
    space_id: args.spaceId,
    entry_id: args.entryId,
    content_hash: args.contentHash,
    size_bytes: args.sizeBytes,
    file_name: args.fileName ?? "",
    version: args.version ?? "",
    access: args.access,
    sealed_at: sealedAt,
    founder_id: del ? del.founder_id : args.founderId,
    ...(del ? { issuer_id: identity.deviceId } : {}),
  };
  const account_signature = await signWithAccountKey(spaceDownloadSealCanonical(base), identity.deviceId);
  if (!account_signature) return null;
  return {
    v: 1,
    ...base,
    founder_identity_public_key_jwk: viaSibling ? viaSibling.identityPublicKeyJwk : identity.publicKeyJwk,
    founder_account_key_jwk: accountKeyJwk,
    founder_account_key_cert: cert,
    account_signature,
    ...(del ? { delegation: del } : {}),
  };
}

/**
 * Empfänger-Prüfung des Siegels gegen den ERWARTETEN Gründer. Prüft Form, die
 * Bindung an Haus/Eintrag/Inhalt, die Vollmacht-Lage und die volle
 * Konto-Schlüssel-Kette.
 *
 * `grandfathered: true` = das Siegel liegt bei uns schon gespeichert; dann
 * genügt, dass die Vollmacht zum `sealed_at` wirksam war. Bei einem NEU
 * eingehenden Siegel muss sie ZUSÄTZLICH jetzt noch wirksam sein — sonst wären
 * Widerruf und Ablauf per Rückdatierung wirkungslos (dieselbe Zwei-Zeitpunkte-
 * Regel wie in 6.76/898).
 */
export async function verifySpaceDownloadSeal(
  seal: SpaceDownloadSeal | null | undefined,
  expected: {
    spaceId: string;
    founderId: string;
    entryId?: string;
    /** Erwarteter Inhalt-Hash (der `contentHash` des Datensatzes). */
    contentHash?: string;
    sizeBytes?: number;
    access?: SpaceDownloadAccess;
    /**
     * Erwarteter Datei-Name und erwartete Fassung (die Felder des Datensatzes).
     * Das Siegel bindet beide; ohne den Vergleich bliebe ein Siegel gültig,
     * während der Datensatz daneben einen anderen Namen oder eine andere
     * Fassung behauptet. Fehlt die Angabe, wird nicht verglichen.
     */
    fileName?: string;
    version?: string;
    knownDelegations?: readonly RoleDelegation[];
    now?: number;
    grandfathered?: boolean;
  },
): Promise<boolean> {
  const s = seal;
  if (!s || typeof s !== "object" || s.v !== 1) return false;
  if (s.space_id !== expected.spaceId) return false;
  if (s.founder_id !== expected.founderId) return false;
  if (typeof s.entry_id !== "string" || !s.entry_id) return false;
  if (expected.entryId && s.entry_id !== expected.entryId) return false;
  if (typeof s.content_hash !== "string" || !/^[0-9a-f]{64}$/.test(s.content_hash)) return false;
  if (expected.contentHash && s.content_hash !== expected.contentHash) return false;
  if (typeof s.size_bytes !== "number" || !Number.isFinite(s.size_bytes) || s.size_bytes < 0) return false;
  if (expected.sizeBytes !== undefined && s.size_bytes !== expected.sizeBytes) return false;
  if (s.access !== 'open' && s.access !== 'bound') return false;
  if (expected.access && s.access !== expected.access) return false;
  if (typeof s.file_name !== "string" || typeof s.version !== "string") return false;
  if (expected.fileName !== undefined && s.file_name !== expected.fileName) return false;
  if (expected.version !== undefined && s.version !== expected.version) return false;
  if (typeof s.sealed_at !== "string") return false;
  const at = Date.parse(s.sealed_at);
  if (!Number.isFinite(at)) return false;
  const now = typeof expected.now === "number" ? expected.now : Date.now();
  if (at > now + FUTURE_TOLERANCE_MS) return false;

  const issuerId = typeof s.issuer_id === "string" && s.issuer_id ? s.issuer_id : null;
  if (issuerId) {
    // Der Gründer siegelt nie über den Vollmacht-Pfad (er braucht keine).
    if (issuerId === s.founder_id) return false;
    const inline = s.delegation;
    if (!(await verifyRoleDelegation(inline, {
      spaceId: expected.spaceId,
      founderId: expected.founderId,
      delegateDeviceId: issuerId,
    }))) {
      return false;
    }
    const pool: RoleDelegation[] = [inline as RoleDelegation, ...(expected.knownDelegations ?? [])];
    if (!delegationAllowsAt(pool, issuerId, at, CAP_ASSIGN_ROOM_RIGHTS)) return false;
    if (!expected.grandfathered && !delegationAllowsAt(pool, issuerId, now, CAP_ASSIGN_ROOM_RIGHTS)) return false;
  }

  return verifyStoredAccountKeyChain({
    senderDeviceId: issuerId ?? s.founder_id,
    identityPublicKeyJwk: s.founder_identity_public_key_jwk,
    accountKeyJwk: s.founder_account_key_jwk,
    accountKeyCert: s.founder_account_key_cert,
    payload: spaceDownloadSealCanonical(s),
    accountSignature: s.account_signature,
  });
}

// ── 2) Berechtigung für einen gebundenen Eintrag ─────────────────────────────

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

/**
 * Kanonischer Signier-String der Berechtigung. Der gewrappte Schlüssel steht MIT
 * darin — sonst tauschte ein Überbringer ihn gegen einen eigenen aus und der
 * Berechtigte entschlüsselte etwas anderes als das, wofür das Haus einsteht.
 * Der Konto-Schlüssel steht in kanonischer Form darin, nicht nur seine Kennung:
 * die Kennung ist ein Hash, und gebunden werden soll der Schlüssel selbst.
 */
export function spaceDownloadEntitlementCanonical(
  e: Pick<
    SpaceDownloadEntitlement,
    | "space_id" | "entry_id" | "account_id" | "key_id" | "wrapped_key"
    | "granted_at" | "expires_at" | "founder_id" | "issuer_id"
  > & { account_public_key_jwk: JsonWebKey },
): string {
  const body = [
    e.space_id, e.entry_id, e.founder_id,
    ...(e.issuer_id ? [e.issuer_id] : []),
    e.account_id, canonicalAccountPub(e.account_public_key_jwk),
    e.key_id, e.wrapped_key,
    e.granted_at, e.expires_at ?? "-",
  ].join("|");
  return `${e.issuer_id ? "space-download-grant-d" : "space-download-grant"}|${body}`;
}

/**
 * Stellt eine Berechtigung aus. Wie beim Siegel: ohne `delegation` als Gründer,
 * mit `delegation` als Bevollmächtigter. Der Aufrufer hat den Eintrags-Schlüssel
 * bereits für das Konto gewrappt (`wrappedKey`) — dieses Modul kennt kein
 * Schlüssel-Material im Klartext.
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
  const identity = hausIdentity(args.spaceId);
  const accountKeyJwk = getAccountPublicKeyJwk(identity?.deviceId);
  if (!identity?.deviceId || !identity.publicKeyJwk || !accountKeyJwk) return null;
  if (!args.spaceId || !args.entryId || !args.founderId) return null;
  if (!args.accountId || !args.accountPublicKeyJwk || !args.keyId || !args.wrappedKey) return null;
  // Die Kennung MUSS zum mitgegebenen Schlüssel passen — sonst stellten wir eine
  // Berechtigung aus, die auf ein Konto lautet und für ein anderes gewrappt ist.
  if ((await accountIdFromAccountKey(args.accountPublicKeyJwk)) !== args.accountId) return null;
  const del = args.delegation ?? null;
  if (del && del.delegate_device_id !== identity.deviceId) return null;
  // 3510aw: on the founder's other device, sign AS the founder device (founder-signing.ts).
  const viaSibling = !del && identity.deviceId !== args.founderId ? founderSiblingPersona(args.spaceId, args.founderId) : null;
  if (!del && identity.deviceId !== args.founderId && !viaSibling) return null;
  const grantedAt = args.grantedAt ?? new Date().toISOString();
  if (!Number.isFinite(Date.parse(grantedAt))) return null;
  const expiresAt = args.expiresAt ?? null;
  if (expiresAt !== null && !Number.isFinite(Date.parse(expiresAt))) return null;
  const cert = viaSibling ? viaSibling.accountKeyCert : await ensureAccountKeyCert({ allowTouch: args.allowTouch ?? false }, identity.deviceId);
  if (!cert) return null;
  const base = {
    space_id: args.spaceId,
    entry_id: args.entryId,
    account_id: args.accountId,
    account_public_key_jwk: args.accountPublicKeyJwk,
    key_id: args.keyId,
    wrapped_key: args.wrappedKey,
    granted_at: grantedAt,
    expires_at: expiresAt,
    founder_id: del ? del.founder_id : args.founderId,
    ...(del ? { issuer_id: identity.deviceId } : {}),
  };
  const account_signature = await signWithAccountKey(spaceDownloadEntitlementCanonical(base), identity.deviceId);
  if (!account_signature) return null;
  return {
    v: 1,
    ...base,
    founder_identity_public_key_jwk: viaSibling ? viaSibling.identityPublicKeyJwk : identity.publicKeyJwk,
    founder_account_key_jwk: accountKeyJwk,
    founder_account_key_cert: cert,
    account_signature,
    ...(del ? { delegation: del } : {}),
  };
}

/**
 * Empfänger-Prüfung der Berechtigung. Zusätzlich zur Kette wird geprüft, dass
 * die genannte Konto-Kennung wirklich der Fingerabdruck des mitgeführten
 * Konto-Schlüssels ist — sonst stünde im Artefakt ein fremdes Konto, während der
 * Schlüssel für ein anderes gewrappt wäre.
 *
 * Der Ablauf (`expires_at`) wird hier mitgeprüft: eine abgelaufene Berechtigung
 * ist keine. `expires_at: null` ist unbefristet und der Regelfall — wer ein
 * Werkzeug bekommen hat, soll es behalten (Card 6.94).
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
  const e = ent;
  if (!e || typeof e !== "object" || e.v !== 1) return false;
  if (e.space_id !== expected.spaceId) return false;
  if (e.founder_id !== expected.founderId) return false;
  if (typeof e.entry_id !== "string" || !e.entry_id) return false;
  if (expected.entryId && e.entry_id !== expected.entryId) return false;
  if (typeof e.account_id !== "string" || !e.account_id) return false;
  if (expected.accountId && e.account_id !== expected.accountId) return false;
  if (!e.account_public_key_jwk || typeof e.account_public_key_jwk !== "object") return false;
  if (typeof e.key_id !== "string" || !e.key_id) return false;
  if (typeof e.wrapped_key !== "string" || !e.wrapped_key) return false;
  if (typeof e.granted_at !== "string") return false;
  const at = Date.parse(e.granted_at);
  if (!Number.isFinite(at)) return false;
  const now = typeof expected.now === "number" ? expected.now : Date.now();
  if (at > now + FUTURE_TOLERANCE_MS) return false;
  if (e.expires_at !== null) {
    if (typeof e.expires_at !== "string") return false;
    const until = Date.parse(e.expires_at);
    if (!Number.isFinite(until) || until <= now) return false;
  }
  // Kennung ↔ Schlüssel: die Bindung, an der das ganze Artefakt hängt.
  if ((await accountIdFromAccountKey(e.account_public_key_jwk)) !== e.account_id) return false;

  const issuerId = typeof e.issuer_id === "string" && e.issuer_id ? e.issuer_id : null;
  if (issuerId) {
    if (issuerId === e.founder_id) return false;
    const inline = e.delegation;
    if (!(await verifyRoleDelegation(inline, {
      spaceId: expected.spaceId,
      founderId: expected.founderId,
      delegateDeviceId: issuerId,
    }))) {
      return false;
    }
    const pool: RoleDelegation[] = [inline as RoleDelegation, ...(expected.knownDelegations ?? [])];
    if (!delegationAllowsAt(pool, issuerId, at, CAP_ASSIGN_ROOM_RIGHTS)) return false;
    if (!expected.grandfathered && !delegationAllowsAt(pool, issuerId, now, CAP_ASSIGN_ROOM_RIGHTS)) return false;
  }

  return verifyStoredAccountKeyChain({
    senderDeviceId: issuerId ?? e.founder_id,
    identityPublicKeyJwk: e.founder_identity_public_key_jwk,
    accountKeyJwk: e.founder_account_key_jwk,
    accountKeyCert: e.founder_account_key_cert,
    payload: spaceDownloadEntitlementCanonical(e),
    accountSignature: e.account_signature,
  });
}

// ── Wer darf hier unterschreiben ─────────────────────────────────────────────

/**
 * Darf ICH in diesem Haus siegeln bzw. Berechtigungen ausstellen — und womit
 * unterschreibe ich? Der Gründer bekommt `delegation: null` (Gründer-Pfad), ein
 * Bevollmächtigter seine gegen den Gründer geprüfte, JETZT wirksame Vollmacht.
 * Alle anderen `allowed: false` — die Oberfläche zeigt den Knopf dann nicht,
 * statt eine Unterschrift zu erzeugen, die jeder Empfänger verwirft.
 *
 * Deckungsgleich mit `resolveRoomRightsSigner` (898): derselbe Kreis, dieselbe
 * Befugnis. Eine eigene Funktion, weil die Aufrufer verschieden sind und ein
 * `import` quer durch zwei Verfahren die Trennung der Präfixe verwischen würde.
 */
export async function resolveSpaceDownloadSigner(args: {
  spaceId: string;
  founderId: string;
  roleDelegations: unknown;
  myDeviceId: string;
  now?: number;
}): Promise<{ allowed: boolean; delegation: RoleDelegation | null }> {
  const { spaceId, founderId, myDeviceId } = args;
  if (!spaceId || !founderId || !myDeviceId) return { allowed: false, delegation: null };
  if (myDeviceId === founderId) return { allowed: true, delegation: null };
  const now = typeof args.now === "number" ? args.now : Date.now();
  const valid = await mergeRoleDelegations(spaceId, founderId, args.roleDelegations, []);
  if (!delegationAllowsAt(valid, myDeviceId, now, CAP_ASSIGN_ROOM_RIGHTS)) {
    return { allowed: false, delegation: null };
  }
  const delegation = valid.find((d) => d.delegate_device_id === myDeviceId) ?? null;
  return delegation ? { allowed: true, delegation } : { allowed: false, delegation: null };
}
