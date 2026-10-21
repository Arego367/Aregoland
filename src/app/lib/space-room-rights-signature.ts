/**
 * Aregoland — Signatur der raum-gebundenen Wolke-Rechte (Aufgabe 898, Card 6.4).
 *
 * PROBLEM: Die Raum-Rechte (pro Raum, pro Mitglied: sehen / hochladen / löschen)
 * reisten im Haus-Sync UNSIGNIERT und wurden per Last-Write-Wins gemergt
 * (`space-room-rights-sync.ts`). Der Empfänger speicherte einen eingehenden
 * Datensatz ohne jede Prüfung, WER ihn geschickt hat — und genau diesen Topf
 * liest das speicher-besitzende Brücken-Gerät, wenn es eine Datei-Anfrage
 * bewertet (`evaluateRoomCloudAccess`). Ein umgebautes Mitglieds-Gerät konnte
 * sich damit Datei-Rechte in einem Raum selbst zuschreiben.
 *
 * MODELL (Aras 863h): Rechte werden im Baum von oben verteilt — Gründer, dann
 * die von ihm Bevollmächtigten. Niemand sagt selbst, was er darf.
 *
 * VERFAHREN: KEIN zweites Signatur-Verfahren, sondern das bestehende eine Ebene
 * tiefer — dieselbe Konto-Schlüssel-Kette wie bei `RoleGrant` (834/863,
 * `verifyAccountKeyChain`) und dieselbe Gründer-Vollmacht (`RoleDelegation` aus
 * 863f), nur mit der zweiten Befugnis `CAP_ASSIGN_ROOM_RIGHTS`. Zwei
 * Unterzeichner-Pfade, exakt wie beim Rollen-Nachweis:
 *  - OHNE `issuer_id`: der GRÜNDER hat signiert; die Kette geht gegen
 *    `founder_id` auf (die Arego-ID IST der Fingerabdruck des Schlüssels, also
 *    ohne Verzeichnis und ohne Online-Gründer prüfbar).
 *  - MIT `issuer_id`: ein BEVOLLMÄCHTIGTER (CAP_MANAGE-Verwalter, der ohnehin
 *    das Speicher-Geheimnis hält) hat signiert; seine vom Gründer signierte
 *    Vollmacht reist selbst-tragend mit und muss zum Ausstell-Zeitpunkt — und
 *    bei einem NEU eingehenden Nachweis auch jetzt — wirksam sein.
 *
 * ENTZUG ist selbst ein Nachweis (`revoked: true`): eine neuere unterschriebene
 * Änderung. Nur so hält er gegen einen replayten alten Datensatz und gegen einen
 * alten Schnappschuss — ein unsignierter Lösch-Vermerk (Tombstone) wird beim
 * Empfang NICHT mehr angenommen, sonst wäre die Unterschrift auf dem Entzug
 * wertlos (jeder könnte Rechte per Fantasie-Tombstone abräumen).
 *
 * ZEIT-ANKER ist `updated_at` — der Zeitstempel des Datensatzes selbst, mit im
 * Signier-String. Damit fallen LWW-Anker und Signatur-Autorität zusammen: ein
 * Angreifer kann einen echten Datensatz nicht „neuer machen", ohne die Signatur
 * zu brechen.
 */

import { hausIdentity } from '@/app/lib/identities/haus-identity';
import { verifyStoredAccountKeyChain, ensureAccountKeyCert } from "@/app/lib/account-key-cert";
import { getAccountPublicKeyJwk, signWithAccountKey } from "@/app/lib/account-key";

import {
  CAP_ASSIGN_ROOM_RIGHTS,
  delegationAllowsAt,
  mergeRoleDelegations,
  verifyRoleDelegation,
  type RoleDelegation,
} from "@/app/lib/space-role-signature";
import { founderSiblingPersona } from "@/app/lib/founder-signing";

/**
 * Toleranz gegen Uhren-Versatz für Zeitstempel aus der ZUKUNFT — wie beim
 * Rollen-Nachweis (`space-role-signature.ts`). Ein signiertes `updated_at` lässt
 * sich nicht kappen (das bräche die Signatur), darum wird ein zu weit
 * vorausdatierter Nachweis VERWORFEN: sonst könnte ein Bevollmächtigter ein
 * Rechte-Set weit in die Zukunft datieren und jede spätere echte Änderung des
 * Gründers per LWW dauerhaft überstimmen. Ein verstellt-schnelles Gerät heilt
 * sich selbst (derselbe Nachweis kommt beim nächsten Sync erneut, dann liegt er
 * nicht mehr in der Zukunft).
 */
const FUTURE_TOLERANCE_MS = 5 * 60 * 1000;

/**
 * Vom Gründer (oder einem Bevollmächtigten) signierter, selbst-tragender
 * Nachweis über das Rechte-Set GENAU eines Mitglieds in GENAU einem Raum. Reist
 * am Datensatz mit (`RoomCloudRightRecord.grant`); jeder Empfänger prüft ihn
 * eigenständig gegen den lokal-vertrauten `founderId`.
 *
 * `revoked: true` ist der ENTZUG (Datensatz gelöscht) — dann sind die drei
 * Häkchen bedeutungslos, sie stehen trotzdem im Signier-String (fester Aufbau).
 */
export interface RoomRightsGrant {
  v: 1;
  space_id: string;
  room_id: string;
  target_device_id: string;
  can_see: boolean;
  can_upload: boolean;
  can_delete: boolean;
  /** true = Entzug (Datensatz gelöscht), sonst Vergabe/Änderung. */
  revoked?: boolean;
  /** ISO-Zeitstempel des Datensatzes — LWW-Anker UND Teil der Signatur. */
  updated_at: string;
  /** Der GRÜNDER des Hauses = Autoritäts-Anker, gegen den der Empfänger prüft. */
  founder_id: string;
  /**
   * Schlüssel-Material des UNTERZEICHNERS: beim Gründer-Pfad die des Gründers,
   * beim Vollmacht-Pfad die des Bevollmächtigten — welcher Fall gilt, sagt
   * `issuer_id`. (Feld-Namen wie bei `RoleGrant`, damit beide Nachweise dieselbe
   * Ketten-Prüfung teilen.)
   */
  founder_identity_public_key_jwk: JsonWebKey;
  founder_account_key_jwk: JsonWebKey;
  founder_account_key_cert: string;
  account_signature: string;
  /** Geräte-ID des Bevollmächtigten, der signiert hat. Fehlt = der Gründer selbst. */
  issuer_id?: string;
  /** Die vom GRÜNDER signierte Vollmacht, die `issuer_id` das Vergeben erlaubt. */
  delegation?: RoleDelegation;
}

/**
 * Kanonischer Signier-String (an EINER Stelle definiert). Enthält alles, was den
 * Nachweis bindet: Haus, Raum, Ziel-Gerät, Gründer, die drei Häkchen, das
 * Entzugs-Kennzeichen und den Zeit-Anker. Der Vollmacht-Pfad hat ein EIGENES
 * Präfix und trägt zusätzlich die `issuer_id` — getrennte Präfixe schließen jede
 * Verwechslung der beiden Formen aus (Cross-Protocol-Schutz). Beide Präfixe sind
 * verschieden von denen des Rollen-Nachweises, eine Gründer-Signatur aus dem
 * einen Verfahren lässt sich also nicht ins andere umdeuten.
 */
export function roomRightsGrantCanonical(
  g: Pick<
    RoomRightsGrant,
    | "space_id" | "room_id" | "target_device_id" | "can_see" | "can_upload"
    | "can_delete" | "revoked" | "updated_at" | "founder_id" | "issuer_id"
  >,
): string {
  const flags = `${g.can_see ? 1 : 0}${g.can_upload ? 1 : 0}${g.can_delete ? 1 : 0}`;
  const rev = g.revoked ? 1 : 0;
  if (g.issuer_id) {
    return `space-room-rights-d|${g.space_id}|${g.room_id}|${g.target_device_id}|${g.founder_id}|${g.issuer_id}|${flags}|${rev}|${g.updated_at}`;
  }
  return `space-room-rights|${g.space_id}|${g.room_id}|${g.target_device_id}|${g.founder_id}|${flags}|${rev}|${g.updated_at}`;
}

/**
 * Stellt einen Rechte-Nachweis aus. Ohne `delegation` signiere ich als GRÜNDER
 * (dann muss ich der Gründer sein, sonst verwirft ihn jeder Empfänger), mit
 * `delegation` als BEVOLLMÄCHTIGTER. `updatedAt` wird MITGEGEBEN statt hier
 * gestempelt — so kann ein Bestands-Datensatz nachträglich mit seinem
 * ursprünglichen Zeitstempel beglaubigt werden, ohne die LWW-Reihenfolge zu
 * verschieben.
 *
 * Liefert `null`, wenn nicht signiert werden kann (kein Konto-Schlüssel/
 * -Zertifikat) — der Aufrufer schreibt die Änderung dann NICHT (sonst stünde sie
 * lokal ohne Nachweis da und jeder Empfänger verwürfe sie).
 */
export async function createRoomRightsGrant(args: {
  spaceId: string;
  roomId: string;
  targetDeviceId: string;
  rights: { canSee: boolean; canUpload: boolean; canDelete: boolean };
  revoked?: boolean;
  updatedAt: string;
  founderId: string;
  delegation?: RoleDelegation | null;
  allowTouch?: boolean;
}): Promise<RoomRightsGrant | null> {
  const identity = hausIdentity(args.spaceId);
  const accountKeyJwk = getAccountPublicKeyJwk(identity?.deviceId);
  if (!identity || !accountKeyJwk || !identity.publicKeyJwk || !identity.deviceId) return null;
  if (!args.spaceId || !args.roomId || !args.targetDeviceId || !args.founderId) return null;
  if (!args.updatedAt || !Number.isFinite(Date.parse(args.updatedAt))) return null;
  const del = args.delegation ?? null;
  // Eine mitgegebene Vollmacht muss auf MICH lauten — sonst signiere ich einen
  // Nachweis, den ohnehin jeder Empfänger verwirft.
  if (del && del.delegate_device_id !== identity.deviceId) return null;
  // Ohne Vollmacht ist der Gründer-Pfad der einzige — bin ich es nicht, gibt es
  // nichts zu signieren (fail-closed statt eines wertlosen Nachweises).
  // 3510aw: on the founder's other device, sign AS the founder device (founder-signing.ts).
  const viaSibling = !del && identity.deviceId !== args.founderId ? founderSiblingPersona(args.spaceId, args.founderId) : null;
  if (!del && identity.deviceId !== args.founderId && !viaSibling) return null;
  const cert = viaSibling ? viaSibling.accountKeyCert : await ensureAccountKeyCert({ allowTouch: args.allowTouch ?? false }, identity.deviceId);
  if (!cert) return null;
  const base = {
    space_id: args.spaceId,
    room_id: args.roomId,
    target_device_id: args.targetDeviceId,
    can_see: !!args.rights.canSee,
    can_upload: !!args.rights.canUpload,
    can_delete: !!args.rights.canDelete,
    ...(args.revoked ? { revoked: true as const } : {}),
    updated_at: args.updatedAt,
    founder_id: del ? del.founder_id : args.founderId,
    ...(del ? { issuer_id: identity.deviceId } : {}),
  };
  const account_signature = await signWithAccountKey(roomRightsGrantCanonical(base), identity.deviceId);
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
 * Empfänger-Prüfung gegen den ERWARTETEN (lokal-vertrauten) Gründer. Prüft Form,
 * die Bindung an Haus/Raum/Ziel-Gerät/Zeit-Anker, die Vollmacht-Lage und die
 * volle Konto-Schlüssel-Kette. Der Nachweis selbst hat KEINEN Ablauf — eine
 * Änderung/ein Entzug ist ein neuerer Nachweis (LWW über `updated_at`).
 *
 * `grandfathered: true` = dieser Nachweis liegt bei uns schon GESPEICHERT; dann
 * genügt, dass die Vollmacht zum `updated_at` wirksam war. Bei einem NEU
 * eingehenden Nachweis (Default) muss sie ZUSÄTZLICH JETZT noch wirksam sein —
 * sonst wären Widerruf und Ablauf per Rückdatierung von `updated_at` wirkungslos
 * (identische Begründung wie bei `verifyRoleGrant`).
 */
export async function verifyRoomRightsGrant(
  grant: RoomRightsGrant | null | undefined,
  expected: {
    spaceId: string;
    founderId: string;
    roomId?: string;
    targetDeviceId?: string;
    /** Erwarteter Zeit-Anker (der `updatedAt` des Datensatzes). */
    updatedAt?: string;
    /** Erwartetes Entzugs-Kennzeichen (true beim Lösch-Nachweis). */
    revoked?: boolean;
    /** Verifizierte, separat bekannte Vollmachten (für Widerruf-Durchsetzung). */
    knownDelegations?: readonly RoleDelegation[];
    /** „Jetzt" für die Zukunfts-Grenze; Default `Date.now()`. */
    now?: number;
    grandfathered?: boolean;
  },
): Promise<boolean> {
  const g = grant;
  if (!g || g.v !== 1) return false;
  if (g.space_id !== expected.spaceId) return false;
  if (g.founder_id !== expected.founderId) return false;
  if (typeof g.room_id !== "string" || !g.room_id) return false;
  if (typeof g.target_device_id !== "string" || !g.target_device_id) return false;
  if (expected.roomId && g.room_id !== expected.roomId) return false;
  if (expected.targetDeviceId && g.target_device_id !== expected.targetDeviceId) return false;
  if (typeof g.can_see !== "boolean" || typeof g.can_upload !== "boolean" || typeof g.can_delete !== "boolean") return false;
  if (!!g.revoked !== !!expected.revoked) return false;
  if (typeof g.updated_at !== "string") return false;
  const at = Date.parse(g.updated_at);
  if (!Number.isFinite(at)) return false;
  if (expected.updatedAt !== undefined && g.updated_at !== expected.updatedAt) return false;
  const now = typeof expected.now === "number" ? expected.now : Date.now();
  if (at > now + FUTURE_TOLERANCE_MS) return false;

  // Wer hat unterschrieben — der Gründer selbst oder ein Bevollmächtigter?
  const issuerId = typeof g.issuer_id === "string" && g.issuer_id ? g.issuer_id : null;
  if (issuerId) {
    // Der Gründer signiert nie über den Vollmacht-Pfad (er braucht keine).
    if (issuerId === g.founder_id) return false;
    const inline = g.delegation;
    if (!(await verifyRoleDelegation(inline, {
      spaceId: expected.spaceId,
      founderId: expected.founderId,
      delegateDeviceId: issuerId,
    }))) {
      return false;
    }
    // Vollmacht-Lage ZUM Ausstell-Zeitpunkt — die separat bekannten Vollmachten
    // kommen mit hinein, damit ein Widerruf greift, auch wenn der Sender ihn aus
    // seinem Payload weggelassen hat.
    const pool: RoleDelegation[] = [inline as RoleDelegation, ...(expected.knownDelegations ?? [])];
    if (!delegationAllowsAt(pool, issuerId, at, CAP_ASSIGN_ROOM_RIGHTS)) return false;
    if (!expected.grandfathered && !delegationAllowsAt(pool, issuerId, now, CAP_ASSIGN_ROOM_RIGHTS)) return false;
  }

  return verifyStoredAccountKeyChain({
    senderDeviceId: issuerId ?? g.founder_id,
    identityPublicKeyJwk: g.founder_identity_public_key_jwk,
    accountKeyJwk: g.founder_account_key_jwk,
    accountKeyCert: g.founder_account_key_cert,
    payload: roomRightsGrantCanonical(g),
    accountSignature: g.account_signature,
  });
}

/**
 * Darf ICH in diesem Haus Raum-Rechte vergeben — und womit signiere ich?
 * Ergebnis: `{ allowed, delegation }`. Der Gründer bekommt `delegation: null`
 * (Gründer-Pfad), ein Bevollmächtigter seine gegen den Gründer geprüfte und
 * JETZT wirksame Vollmacht. Alle anderen `allowed: false` — die Oberfläche
 * schaltet die Häkchen dann aus, statt eine Änderung zu schreiben, die jeder
 * Empfänger verwirft.
 */
export async function resolveRoomRightsSigner(args: {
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
