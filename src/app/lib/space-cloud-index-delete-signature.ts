/**
 * Aregoland — Lösch-Nachweis für den Haus-Wolke-Index (Aufgabe 944b, Card 10.x
 * „Wolke-Index lokal").
 *
 * PROBLEM: Eine Löschung im Wolke-Index reiste als reine Lösch-Notiz (Tombstone,
 * Aufgabe 370) — eine Zahl in einem Bündel, das jeder frei erfinden kann. Der
 * Empfänger übernahm sie ungeprüft und räumte danach die betroffenen Einträge
 * weg (`pruneTombstoned`). Jedes Haus-Mitglied konnte damit in der Haus-Wolke
 * löschen lassen, was es selbst nie hätte löschen dürfen. Genau dieselbe Lücke
 * wie bei den Raum-Rechten (898) — dort ist sie mit einem unterschriebenen
 * Entzug geschlossen.
 *
 * VERFAHREN: KEIN zweites Signatur-Verfahren, sondern dasselbe eine Ebene tiefer
 * — die Konto-Schlüssel-Kette aus 834 (`verifyAccountKeyChain`), wie sie
 * `RoleGrant` (863) und `RoomRightsGrant` (898) benutzen. Der Löschende
 * unterschreibt WAS er löscht; jeder Empfänger prüft die Unterschrift
 * eigenständig und entscheidet danach mit seinem EIGENEN Wissen, ob dieser
 * Unterzeichner dort löschen durfte (`mayDeviceDeleteIndexRecord` in
 * `space-room-cloud.ts` — dieselbe Rechte-Lage, die auch die Brücke durchsetzt).
 *
 * UNTERSCHIED zum Rechte-Nachweis (898): dort ist die Autorität am Gründer
 * verankert (nur er und seine Bevollmächtigten dürfen überhaupt unterschreiben),
 * hier darf auch ein normales Mitglied unterschreiben — ob seine Unterschrift
 * ZÄHLT, entscheidet die raum-gebundene Rechte-Lage beim Empfänger. Der Nachweis
 * beantwortet also nur „wer war das", die Autorität kommt aus den (seit 898
 * selbst signierten) Raum-Rechten. Darum trägt er kein Gründer-/Vollmacht-Feld.
 *
 * ZEIT-ANKER ist `deleted_at`: er steht im Signier-String und wird beim
 * Empfänger zur Lösch-Notiz. Damit fallen Lösch-Zeitpunkt und Signatur-Autorität
 * zusammen — ein Angreifer kann eine echte Löschung nicht „neuer machen", ohne
 * die Signatur zu brechen, und ein alter Schnappschuss belebt sie nicht wieder
 * (`isResurrection` vergleicht gegen genau diesen Stempel).
 */

import { hausIdentity } from '@/app/lib/identities/haus-identity';
import { verifyStoredAccountKeyChain, ensureAccountKeyCert } from "@/app/lib/account-key-cert";
import { getAccountPublicKeyJwk, signWithAccountKey } from "@/app/lib/account-key";

import type { SpaceIndexKind } from "@/app/lib/space-cloud-index-sync";

/**
 * Toleranz gegen Uhren-Versatz für Zeitstempel aus der ZUKUNFT — wie beim
 * Rechte-Nachweis (`space-room-rights-signature.ts`). Ein signiertes
 * `deleted_at` lässt sich nicht kappen (das bräche die Signatur), darum wird ein
 * zu weit vorausdatierter Nachweis VERWORFEN: sonst setzte er eine Lösch-Notiz
 * weit in die Zukunft, die jede spätere echte Wieder-Anlage dauerhaft als
 * „Wiederbelebung" abwiese.
 */
const FUTURE_TOLERANCE_MS = 5 * 60 * 1000;

/**
 * Selbst-tragender Nachweis über GENAU eine Löschung im Wolke-Index eines
 * Hauses. Reist am `remove`-Push mit und liegt beim Empfänger im Lösch-Archiv,
 * damit er die Löschung später selbst weiterreichen kann (Schnappschuss) —
 * genau wie der Entzug bei den Raum-Rechten.
 */
export interface SpaceIndexDeleteProof {
  v: 1;
  space_id: string;
  record_kind: SpaceIndexKind;
  record_id: string;
  /**
   * Der Raum, dem der Eintrag beim Löschen zugeordnet war (`null` = keinem).
   * Nur eine BEHAUPTUNG des Unterzeichners: der Empfänger löst den Bereich
   * selbst auf, solange er den Eintrag kennt, und zieht dieses Feld erst heran,
   * wenn er ihn nicht (mehr) hat.
   */
  room_id: string | null;
  /** ISO-Zeitstempel der Löschung — Lösch-Notiz-Anker UND Teil der Signatur. */
  deleted_at: string;
  /** Geräte-Id des Löschenden (hasht self-zertifizierend auf seinen Schlüssel). */
  signer_id: string;
  signer_identity_public_key_jwk: JsonWebKey;
  signer_account_key_jwk: JsonWebKey;
  signer_account_key_cert: string;
  account_signature: string;
}

/**
 * Kanonischer Signier-String (an EINER Stelle definiert). Bindet Haus, Record-Art,
 * Record-Id, den behaupteten Raum, den Unterzeichner und den Zeit-Anker. Eigenes
 * Präfix — verschieden von Rollen- und Raum-Rechte-Nachweis, damit sich keine
 * Unterschrift aus dem einen Verfahren ins andere umdeuten lässt
 * (Cross-Protocol-Schutz).
 */
export function spaceIndexDeleteCanonical(
  p: Pick<SpaceIndexDeleteProof, "space_id" | "record_kind" | "record_id" | "room_id" | "signer_id" | "deleted_at">,
): string {
  return `space-cloud-index-del|${p.space_id}|${p.record_kind}|${p.record_id}|${p.room_id ?? ''}|${p.signer_id}|${p.deleted_at}`;
}

/**
 * Stellt einen Lösch-Nachweis über den eigenen Konto-Schlüssel aus. Liefert
 * `null`, wenn nicht unterschrieben werden kann (kein Konto-Schlüssel, keine
 * Beglaubigung) — die Löschung passiert dann trotzdem LOKAL (die Bytes sind
 * beim Anbieter schon weg, ein Index-Eintrag ins Leere wäre schlimmer), sie
 * wandert nur nicht zu den anderen Mitgliedern. Der Index meldet das
 * (`SPACE_INDEX_UNSIGNED_EVENT`), die offene Haus-Wolke zeigt es an.
 *
 * `allowTouch` bleibt aus: eine Löschung ist eine gewöhnliche Bedien-Aktion und
 * soll kein Fingerabdruck-Fenster aufziehen. Auf einem Fingerabdruck-Konto ohne
 * bereits vorhandene Beglaubigung entsteht darum kein Nachweis (die Beglaubigung
 * holt sich das Gerät bei der nächsten bewussten Konto-Aktion).
 */
export async function createSpaceIndexDeleteProof(args: {
  spaceId: string;
  kind: SpaceIndexKind;
  recordId: string;
  roomId: string | null;
  deletedAt: string;
  allowTouch?: boolean;
}): Promise<SpaceIndexDeleteProof | null> {
  const identity = hausIdentity(args.spaceId);
  const accountKeyJwk = getAccountPublicKeyJwk(identity?.deviceId);
  if (!identity?.deviceId || !identity.publicKeyJwk || !accountKeyJwk) return null;
  if (!args.spaceId || !args.kind || !args.recordId) return null;
  if (!args.deletedAt || !Number.isFinite(Date.parse(args.deletedAt))) return null;
  const cert = await ensureAccountKeyCert({ allowTouch: args.allowTouch ?? false }, identity.deviceId);
  if (!cert) return null;
  const base = {
    space_id: args.spaceId,
    record_kind: args.kind,
    record_id: args.recordId,
    room_id: args.roomId ?? null,
    deleted_at: args.deletedAt,
    signer_id: identity.deviceId,
  };
  const account_signature = await signWithAccountKey(spaceIndexDeleteCanonical(base), identity.deviceId);
  if (!account_signature) return null;
  return {
    v: 1,
    ...base,
    signer_identity_public_key_jwk: identity.publicKeyJwk,
    signer_account_key_jwk: accountKeyJwk,
    signer_account_key_cert: cert,
    account_signature,
  };
}

/**
 * Empfänger-Prüfung: Form, Bindung an das erwartete Haus (und, wo bekannt, an
 * Art/Id des Eintrags) und die volle Konto-Schlüssel-Kette. Sagt NUR, dass
 * `signer_id` diesen Nachweis wirklich ausgestellt hat — ob dieses Gerät dort
 * löschen DARF, entscheidet der Aufrufer mit seiner eigenen Rechte-Lage.
 */
export async function verifySpaceIndexDeleteProof(
  proof: SpaceIndexDeleteProof | null | undefined,
  expected: {
    spaceId: string;
    kind?: SpaceIndexKind;
    recordId?: string;
    /** „Jetzt" für die Zukunfts-Grenze; Default `Date.now()`. */
    now?: number;
  },
): Promise<boolean> {
  const p = proof;
  if (!p || typeof p !== 'object' || p.v !== 1) return false;
  if (p.space_id !== expected.spaceId) return false;
  if (typeof p.record_kind !== 'string' || !p.record_kind) return false;
  if (typeof p.record_id !== 'string' || !p.record_id) return false;
  if (expected.kind && p.record_kind !== expected.kind) return false;
  if (expected.recordId && p.record_id !== expected.recordId) return false;
  if (p.room_id !== null && (typeof p.room_id !== 'string' || !p.room_id)) return false;
  if (typeof p.signer_id !== 'string' || !p.signer_id) return false;
  if (typeof p.deleted_at !== 'string') return false;
  const at = Date.parse(p.deleted_at);
  if (!Number.isFinite(at)) return false;
  const now = typeof expected.now === 'number' ? expected.now : Date.now();
  if (at > now + FUTURE_TOLERANCE_MS) return false;
  return verifyStoredAccountKeyChain({
    senderDeviceId: p.signer_id,
    identityPublicKeyJwk: p.signer_identity_public_key_jwk,
    accountKeyJwk: p.signer_account_key_jwk,
    accountKeyCert: p.signer_account_key_cert,
    payload: spaceIndexDeleteCanonical(p),
    accountSignature: p.account_signature,
  });
}
