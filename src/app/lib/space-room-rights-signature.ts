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

import { type RoleDelegation, ownRecord, roleRules } from "@/app/lib/space-role-signature";
import { houseRoles, houseRolesAsync, houseText as T } from "@/app/lib/core/house-core";

// 4010d: the rules run on the core (`core/src/cards/house/roles.rs`, card 6
// 6.141 part 3d), asked with the same questions as `space-role-signature.ts`
// — the room-rights power is the delegation's `assign-room-rights`.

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
  return houseRoles('roomRightsGrantCanonical', { g: T(g) });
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
  const out = await houseRolesAsync<RoomRightsGrant | null>('createRoomRightsGrant', { args: T(args) }, roleRules);
  if (out?.delegation && args.delegation) out.delegation = ownRecord(out.delegation, [args.delegation]);
  return out;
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
  return houseRolesAsync('verifyRoomRightsGrant', { grant: T(grant), expected: T(expected) }, roleRules);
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
  const out = await houseRolesAsync<{ allowed: boolean; delegation: RoleDelegation | null }>('resolveRoomRightsSigner', { args: T(args) }, roleRules);
  return { ...out, delegation: ownRecord(out.delegation, Array.isArray(args.roleDelegations) ? args.roleDelegations : []) };
}
