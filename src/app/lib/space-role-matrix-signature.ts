/**
 * Aregoland — Signatur der RECHTE-MATRIX eines Hauses (Aufgabe 925, Card 6.5).
 *
 * PROBLEM: `space.customRoles` — die Liste der eigenen Rollen mit ihren Häkchen
 * („darf Rollen verwalten", „darf Mitglieder entfernen", „darf Meldungen sehen"
 * …) — reiste im Haus-Sync UNSIGNIERT und wurde beim Empfang ROH ersetzt
 * (`use-inbox-listener`: `customRoles: msg.customRoles ?? []`). Das einzige Tor
 * davor war die Versionsnummer, und die setzt der Absender selbst. Ein Mitglied,
 * das eine echte eigene Rolle trägt (vom Gründer vergeben, seit 863 nachweis-
 * geschützt), konnte dieser Rolle per manipuliertem Sync nachträglich BELIEBIGE
 * Rechte anhängen — auf den Geräten der anderen UND auf dem des Gründers.
 *
 * 863f hat davon nur den schlimmsten Weg zugemauert (eine eigene Rolle namens
 * `guest`/`admin`/`founder` zählt nicht mehr, `entitledRoleManagers`). Wer eine
 * echte eigene Rolle trägt, konnte ihr weiter Rechte anhängen — das schließt
 * dieses Modul.
 *
 * VERFAHREN: KEIN drittes Signatur-Verfahren, sondern das bestehende eine Ebene
 * weiter — dieselbe Konto-Schlüssel-Kette wie bei `RoleGrant` (834/863) und den
 * Raum-Rechten (898) und dieselbe Gründer-Vollmacht (`RoleDelegation`,
 * `CAP_ASSIGN_ROLES`). Zwei Unterzeichner-Pfade, exakt wie dort:
 *  - OHNE `issuer_id`: der GRÜNDER hat signiert; die Kette geht gegen
 *    `founder_id` auf (die Arego-ID IST der Fingerabdruck des Schlüssels — ohne
 *    Verzeichnis und ohne Online-Gründer prüfbar).
 *  - MIT `issuer_id`: ein BEVOLLMÄCHTIGTER hat signiert; seine vom Gründer
 *    signierte Vollmacht reist selbst-tragend mit und muss zum Ausstell-
 *    Zeitpunkt — und bei einem NEU eingehenden Nachweis auch jetzt — wirksam
 *    sein.
 *
 * WARUM auch der Bevollmächtigte (und nicht nur der Gründer): Wer das Recht
 * „Rollen verwalten" trägt, bearbeitet die Matrix heute schon (Founder/Admin per
 * Bypass, sonst `manageRoles`) — und genau dieser Kreis bekommt vom Gründer
 * automatisch die Rollen-Vollmacht (`entitledRoleManagers` + `planDelegationChanges`).
 * Er kann ohnehin jedem beliebigen Mitglied per `RoleGrant` die `admin`-Rolle
 * geben; über die Matrix entsteht ihm also keine NEUE Macht. Nur-Gründer würde
 * dagegen Admins ihr heutiges Recht nehmen, ohne Sicherheit zu gewinnen.
 *
 * SIGNIERT wird die GANZE Matrix auf einmal (nicht Rolle für Rolle): Anlegen,
 * Umbenennen, Rechte-Ändern und LÖSCHEN einer Rolle sind damit eine einzige
 * unterschriebene Aussage — ein Angreifer kann keine Rolle aus einem echten
 * Nachweis herauslösen oder eine fremde hineinschmuggeln. Der `updated_at`-
 * Stempel steht MIT im Signier-String und ist zugleich der LWW-Anker: ein
 * echter Nachweis lässt sich nicht „neuer machen", ohne die Signatur zu brechen.
 *
 * BESTAND (wie 898): Eine lokal schon vorhandene Matrix OHNE Nachweis bleibt
 * gültig und wird NICHT angetastet — kein Haus verliert beim Update seine
 * Rollen-Rechte. Nur was NEU über den Sync hereinkommt, braucht den Nachweis;
 * eine unsignierte Matrix wandert nie mehr ein. Auf dem Gründer-Gerät wird der
 * Bestand still nachbeglaubigt ({@link roleMatrixIsCurrent} + Signieren in
 * `SpacesScreen`), damit er weiter zu neuen/frischen Geräten propagiert.
 */

import { type RoleDelegation, ownRecord, roleRules } from "@/app/lib/space-role-signature";
import { houseRoles, houseRolesAsync, houseText as T } from "@/app/lib/core/house-core";

// 4010c: the rules run on the core (`core/src/cards/house/roles.rs`, card 6
// 6.141 part 3c), asked with the same questions as `space-role-signature.ts`.

/**
 * Obergrenze der Rollen-Zahl einer annehmbaren Matrix. Der kanonische Aufbau
 * läuft auf dem Haupt-Thread und VOR der Signatur-Prüfung (er ist ja deren
 * Eingabe) — ohne Deckel könnte ein Payload mit Hunderttausenden Fantasie-Rollen
 * die App einfrieren, noch bevor die Unterschrift ihn verwirft. 200 liegt weit
 * über jedem echten Haus (die Oberfläche listet jede Rolle einzeln auf).
 */
export const MAX_ROLE_MATRIX_ENTRIES = 200;

/**
 * Die Rechte-Häkchen einer Rolle in FESTER Reihenfolge — der kanonische Aufbau
 * darf nicht von der Feld-Reihenfolge eines JSON-Objekts abhängen.
 *
 * WICHTIG: Diese Liste ist der Spiegel von `CustomRole["permissions"]`
 * (spaces-domain.ts) und der Normalisierung in `loadSpaces`. Kommt ein neues
 * Recht dazu, gehört es in DERSELBEN Änderung hier hinein — sonst wäre es nicht
 * von der Unterschrift gedeckt. Während eines gemischten Rollouts (ein Gerät
 * kennt das neue Recht, das andere nicht) fällt die Prüfung fail-closed aus: der
 * Empfänger verwirft die Änderung und behält seine Matrix, statt ein
 * ungedecktes Recht zu übernehmen.
 */
export const ROLE_MATRIX_PERMISSION_FLAGS = [
  "inviteMembers",
  "removeMembers",
  "manageChats",
  "postNews",
  "createEvents",
  "reactNews",
  "viewSettings",
  "manageSchedule",
  "reportAbsence",
  "viewAbsenceDetails",
  "manageBookingSlots",
  "moderateCalls",
  "manageRoles",
  // 2912am: set/lift a soft block and the house ban. Off by default.
  "moderateBlocks",
  // 2702: moderate the house's Wünsche. Off by default.
  "moderateWishes",
] as const;

/**
 * 2912am: rights of the built-in ADMIN role that the founder switches on
 * explicitly. Admins pass every custom-role check automatically
 * (`memberGrantsPerm`); for these rights they do not — the founder decides for
 * the admin role as for a custom role. They travel IN the signed matrix (so no
 * member can forge them), and only when one is on: with none on, the canonical
 * form is the old one, byte for byte.
 */
export const ROLE_MATRIX_ADMIN_FLAGS = ["moderateBlocks"] as const;
export type RoleMatrixAdminFlag = (typeof ROLE_MATRIX_ADMIN_FLAGS)[number];

/** The admin rights in fixed order, unknown values dropped, no doubles. */

/**
 * 2912am: the admin rights a canonical matrix string carries ({@link
 * canonicalRoleMatrix} with `admin`). The old form (a bare list) carries none.
 */
export function roleMatrixAdminFlags(matrix: unknown): RoleMatrixAdminFlag[] {
  return houseRoles('roleMatrixAdminFlags', { matrix: T(matrix) });
}

/**
 * 2912am: has the founder switched this right on for the admin role? Read from
 * the house's stored, signed matrix — and only from one of the CURRENT founder.
 * No matrix = off (the default).
 *
 * 3005: the grant may be a delegate's (`issuer_id`) — he re-signs the whole
 * matrix with the switches as stored when he edits a role. He cannot SWITCH one
 * on: a delegate's matrix that adds a founder-only right fails at every
 * receiver ({@link roleMatrixAddsFounderOnly} in `verifyRoleMatrixGrant`).
 */
export function roleMatrixAdminAllows(
  space: { founderId?: string; roleMatrix?: RoleMatrixGrant },
  flag: RoleMatrixAdminFlag,
): boolean {
  return houseRoles('roleMatrixAdminAllows', { space: T(space), flag: T(flag) });
}

/**
 * 3005: rights only the FOUNDER hands out — on a custom role (the switch is
 * founder-only in the role editor, `SpacesScreen`) and every admin switch
 * ({@link ROLE_MATRIX_ADMIN_FLAGS}). A delegate signs the whole matrix when he
 * edits a role, so his matrix may CARRY these rights forward exactly as the
 * founder set them — but never ADD one ({@link roleMatrixAddsFounderOnly}).
 * Without this a delegate with the role power could hand himself (or anyone)
 * `moderateBlocks` and land on the founder-published `__moderate__` list.
 */
export const ROLE_MATRIX_FOUNDER_ONLY_FLAGS = ["moderateBlocks", "moderateWishes"] as const;

/**
 * 3005: does `incoming` carry a founder-only right that `base` (the matrix the
 * founder's rights are known from) does not? `base` absent = none known.
 */
export function roleMatrixAddsFounderOnly(
  incoming: { customRoles: unknown; matrix: unknown },
  base?: { customRoles: unknown; matrix?: unknown } | null,
): boolean {
  return houseRoles('roleMatrixAddsFounderOnly', { incoming: T(incoming), base: T(base) });
}

/**
 * 3005d: the roles that carry a founder-only right in this house — every custom
 * role with one of {@link ROLE_MATRIX_FOUNDER_ONLY_FLAGS} (a role named like a
 * built-in one never counts, 863f) and `admin` when the CURRENT founder switched
 * an admin right on ({@link roleMatrixAdminAllows}). Putting a member INTO one of
 * them is founder-only: a delegate-signed role grant that carries one is refused
 * on receive (`verifyRoleGrant`, `founderOnlyRoles`), and the role is not offered
 * to a non-founder in the members management.
 */
export function founderOnlyRoleNames(
  space: { founderId?: string; customRoles?: unknown; roleMatrix?: RoleMatrixGrant } | null | undefined,
): string[] {
  return houseRoles('founderOnlyRoleNames', { space: T(space) });
}

/**
 * Kanonische Form der Matrix — die EINE Zeichenkette, über die unterschrieben
 * wird. Muss auf jedem Gerät bitgleich herauskommen, darum:
 *  - feste Häkchen-Reihenfolge ({@link ROLE_MATRIX_PERMISSION_FLAGS}), Werte als
 *    0/1 (nur `=== true` zählt),
 *  - die sichtbaren Einstellungs-Sektionen entdoppelt und sortiert,
 *  - die Rollen nach `id`+`name` sortiert (mit einfachem `<`/`>`, NIE
 *    `localeCompare` — das hinge an der Gerätesprache),
 *  - JSON als Rahmen, damit Namen/Farben mit Sonderzeichen (`|`, Anführungs-
 *    zeichen) die Feld-Grenzen nicht verschieben können.
 *
 * Die Form ist bewusst so gewählt, dass sie die SPEICHER-Runde übersteht: die
 * Normalisierung in `loadSpaces` füllt fehlende Häkchen mit `false` auf und
 * lässt `id`/`name`/`color` unangetastet — genau das, was hier auch passiert.
 * (Lehre „gespeicherte Form ≠ signierte Form": wer aus dem Speicher sendet,
 * muss dieselben Bytes erzeugen wie beim Unterschreiben.)
 *
 * Liefert `null`, wenn die Eingabe nicht als Matrix taugt (kein Array oder über
 * {@link MAX_ROLE_MATRIX_ENTRIES}) — der Aufrufer behandelt das wie „kein
 * gültiger Nachweis".
 */
export function canonicalRoleMatrix(
  customRoles: unknown,
  opts?: { admin?: readonly unknown[] },
): string | null {
  return houseRoles('canonicalRoleMatrix', { customRoles: T(customRoles), opts: T(opts) });
}

/**
 * Vom Gründer (oder einem Bevollmächtigten) signierter Nachweis über die GANZE
 * Rechte-Matrix eines Hauses. Reist am Haus mit (`Space.roleMatrix`) und im Sync
 * (`SpaceSyncPayload.roleMatrix`); jeder Empfänger prüft ihn eigenständig gegen
 * den lokal-vertrauten `founderId`.
 *
 * `matrix` ist die kanonische Form ({@link canonicalRoleMatrix}) der Matrix, die
 * er deckt — sie steht MIT im Nachweis, damit ein Gerät ohne Krypto sofort sagen
 * kann, ob sein Nachweis noch zur gespeicherten Matrix passt
 * ({@link roleMatrixIsCurrent}). Beim Empfang wird sie zusätzlich gegen die
 * tatsächlich mitgereiste Matrix geprüft — ein echter Nachweis lässt sich also
 * nicht abschreiben und die Matrix drumherum verändern.
 */
export interface RoleMatrixGrant {
  v: 1;
  space_id: string;
  /** Kanonische Form der gedeckten Matrix (siehe {@link canonicalRoleMatrix}). */
  matrix: string;
  /** Ausstell-Zeitpunkt (ms) — LWW-Anker UND Teil der Signatur. */
  updated_at: number;
  /** Der GRÜNDER des Hauses = Autoritäts-Anker, gegen den der Empfänger prüft. */
  founder_id: string;
  /**
   * Schlüssel-Material des UNTERZEICHNERS: beim Gründer-Pfad das des Gründers,
   * beim Vollmacht-Pfad das des Bevollmächtigten — welcher Fall gilt, sagt
   * `issuer_id`. (Feld-Namen wie bei `RoleGrant`/`RoomRightsGrant`, damit alle
   * drei Nachweise dieselbe Ketten-Prüfung teilen.)
   */
  founder_identity_public_key_jwk: JsonWebKey;
  founder_account_key_jwk: JsonWebKey;
  founder_account_key_cert: string;
  account_signature: string;
  /** Geräte-ID des Bevollmächtigten, der signiert hat. Fehlt = der Gründer selbst. */
  issuer_id?: string;
  /** Die vom GRÜNDER signierte Vollmacht, die `issuer_id` das Unterschreiben erlaubt. */
  delegation?: RoleDelegation;
}

/**
 * Kanonischer Signier-String (an EINER Stelle definiert). Der Vollmacht-Pfad hat
 * ein EIGENES Präfix und trägt zusätzlich die `issuer_id` — getrennte Präfixe
 * schließen jede Verwechslung der beiden Formen aus (Cross-Protocol-Schutz).
 * Beide Präfixe sind verschieden von denen des Rollen-Nachweises (863) und der
 * Raum-Rechte (898): eine Unterschrift aus einem Verfahren lässt sich nicht ins
 * andere umdeuten. Die Matrix steht als LETZTES Feld, alle davor haben ein
 * festes Format (IDs, Zahl) — es gibt also keine verschiebbare Feld-Grenze.
 */
export function roleMatrixCanonical(
  g: Pick<RoleMatrixGrant, "space_id" | "matrix" | "updated_at" | "founder_id" | "issuer_id">,
): string {
  return houseRoles('roleMatrixCanonical', { g: T(g) });
}

/**
 * Stellt einen Matrix-Nachweis aus. Ohne `delegation` signiere ich als GRÜNDER
 * (dann muss ich der Gründer sein, sonst verwirft ihn jeder Empfänger), mit
 * `delegation` als BEVOLLMÄCHTIGTER.
 *
 * Liefert `null`, wenn nicht signiert werden kann (kein Konto-Schlüssel/
 * -Zertifikat, keine Berechtigung, unbrauchbare Matrix) — der Aufrufer speichert
 * die Matrix dann ohne Nachweis; sie bleibt lokal gültig und wird beim nächsten
 * Anlauf nachbeglaubigt (Bestandsschutz-Regel oben).
 */
export async function createRoleMatrixGrant(args: {
  spaceId: string;
  customRoles: unknown;
  founderId: string;
  /** Stempel (ms); Default `Date.now()`. */
  updatedAt?: number;
  delegation?: RoleDelegation | null;
  allowTouch?: boolean;
  /** 2912am: admin rights the founder switched on ({@link ROLE_MATRIX_ADMIN_FLAGS}). */
  admin?: readonly string[];
}): Promise<RoleMatrixGrant | null> {
  const out = await houseRolesAsync<RoleMatrixGrant | null>('createRoleMatrixGrant', { args: T(args) }, roleRules);
  if (out?.delegation && args.delegation) out.delegation = ownRecord(out.delegation, [args.delegation]);
  return out;
}

/**
 * Empfänger-Prüfung gegen den ERWARTETEN (lokal-vertrauten) Gründer. Prüft Form,
 * die Bindung an Haus/Zeit-Anker, die LÜCKENLOSE Bindung an genau die
 * mitgereiste Matrix (`expected.customRoles`), die Vollmacht-Lage und die volle
 * Konto-Schlüssel-Kette. Der Nachweis selbst hat KEINEN Ablauf — eine Änderung
 * ist ein neuerer Nachweis (LWW über `updated_at`).
 *
 * `grandfathered: true` = dieser Nachweis liegt bei uns schon GESPEICHERT; dann
 * genügt, dass die Vollmacht zum `updated_at` wirksam war. Bei einem NEU
 * eingehenden Nachweis (Default) muss sie ZUSÄTZLICH JETZT noch wirksam sein —
 * sonst wären Widerruf und Ablauf per Rückdatierung von `updated_at` wirkungslos
 * (identische Begründung wie bei `verifyRoleGrant`/`verifyRoomRightsGrant`).
 */
export async function verifyRoleMatrixGrant(
  grant: RoleMatrixGrant | null | undefined,
  expected: {
    spaceId: string;
    founderId: string;
    /** Die Matrix, die der Nachweis decken soll (roh, wie gespeichert/empfangen). */
    customRoles: unknown;
    /** Verifizierte, separat bekannte Vollmachten (für Widerruf-Durchsetzung). */
    knownDelegations?: readonly RoleDelegation[];
    /** „Jetzt" für die Zukunfts-Grenze; Default `Date.now()`. */
    now?: number;
    grandfathered?: boolean;
    /**
     * 3005: the matrix whose founder-only rights ({@link
     * ROLE_MATRIX_FOUNDER_ONLY_FLAGS}) are already known as the founder's — a
     * DELEGATE-signed grant may carry those, but no more. Absent = none: a
     * delegate's matrix with any founder-only right fails. The founder's own
     * grant (no `issuer_id`) is never limited by it.
     */
    founderOnlyBase?: { customRoles: unknown; matrix?: unknown } | null;
  },
): Promise<boolean> {
  return houseRolesAsync('verifyRoleMatrixGrant', { grant: T(grant), expected: T(expected) }, roleRules);
}

/**
 * Darf ICH in diesem Haus die Rechte-Matrix unterschreiben — und womit? Ergebnis
 * `{ allowed, delegation }`: der Gründer bekommt `delegation: null`
 * (Gründer-Pfad), ein Bevollmächtigter seine gegen den Gründer geprüfte und
 * JETZT wirksame Vollmacht. Alle anderen `allowed: false` — ihre Änderung bliebe
 * ohne Nachweis und würde von jedem Empfänger verworfen.
 */
export async function resolveRoleMatrixSigner(args: {
  spaceId: string;
  founderId: string;
  roleDelegations: unknown;
  myDeviceId: string;
  now?: number;
}): Promise<{ allowed: boolean; delegation: RoleDelegation | null }> {
  const out = await houseRolesAsync<{ allowed: boolean; delegation: RoleDelegation | null }>('resolveRoleMatrixSigner', { args: T(args) }, roleRules);
  return { ...out, delegation: ownRecord(out.delegation, Array.isArray(args.roleDelegations) ? args.roleDelegations : []) };
}

/**
 * Sende-Pfad: die aktuelle Matrix eines Hauses unterschreiben (Gründer- oder
 * Vollmacht-Pfad, automatisch gewählt). `allowTouch: true` bei einer bewussten
 * Bedien-Aktion (einmaliger Beglaubigungs-Touch auf Fingerabdruck-Konten),
 * `false` für die stille Nachbeglaubigung im Hintergrund.
 *
 * Liefert `null`, wenn ich nicht unterschreiben darf oder (noch) nicht kann.
 */
export async function signSpaceRoleMatrix(
  space: { id: string; founderId: string; customRoles?: unknown; roleDelegations?: unknown; roleMatrix?: RoleMatrixGrant },
  opts?: {
    allowTouch?: boolean;
    now?: number;
    /**
     * 2912am: the admin rights to sign. Absent = keep what the stored matrix
     * carries (a role edit does not switch them off by the way).
     */
    admin?: readonly string[];
  },
): Promise<RoleMatrixGrant | null> {
  const out = await houseRolesAsync<RoleMatrixGrant | null>('signSpaceRoleMatrix', { space: T(space), opts: T(opts) }, roleRules);
  if (out?.delegation) out.delegation = ownRecord(out.delegation, Array.isArray(space?.roleDelegations) ? space.roleDelegations : []);
  return out;
}

/**
 * Passt der gespeicherte Nachweis noch zur gespeicherten Matrix? Reine
 * Zeichenketten-Prüfung, KEINE Krypto — dafür billig genug, um bei jeder
 * Haus-Änderung zu laufen (die Signatur des eigenen Nachweises muss man sich
 * nicht beweisen; eingehende prüft der Empfangs-Pfad).
 *
 * `false` heißt „neu unterschreiben": kein Nachweis (Bestands-Haus), Nachweis
 * vom falschen Gründer (nach Übergabe/Nachfolge) oder die Matrix wurde seither
 * geändert.
 */
export function roleMatrixIsCurrent(
  space: { founderId?: string; customRoles?: unknown; roleMatrix?: RoleMatrixGrant },
): boolean {
  return houseRoles('roleMatrixIsCurrent', { space: T(space) });
}

/**
 * EMPFANGS-GATE: Welche Matrix gilt nach diesem Sync — die lokale oder die
 * eingehende? Nur eine gültig unterschriebene Matrix kann die lokale ablösen.
 *
 *  1. Eingehender Nachweis gültig UND neuer als der lokale (bzw. lokal gibt es
 *     keinen gültigen) → die EINGEHENDE Matrix gilt.
 *  2. Sonst gilt die LOKALE Matrix weiter — mitsamt ihrem Nachweis, wenn er noch
 *     zu ihr passt (Bestandsschutz: lokal Gespeichertes wird nie angetastet).
 *
 * Eine UNSIGNIERTE eingehende Matrix wandert also nie ein — genau die Lücke, die
 * 925 schließt. Für Bestands-Häuser heißt das: die lokal bekannte Matrix bleibt
 * stehen (kein Rechte-Verlust), bis der Gründer sie nachbeglaubigt; danach
 * propagiert sie wieder normal. Ein frisch beigetretenes Gerät bekommt die
 * Matrix erst mit dem ersten unterschriebenen Sync — bis dahin gilt „keine
 * eigenen Rollen", also fail-closed.
 */
export async function resolveIncomingRoleMatrix(args: {
  spaceId: string;
  /** Der bereits AUFGELÖSTE (berechtigte) Gründer — nie der roh eingehende. */
  founderId: string;
  localCustomRoles: unknown;
  localGrant: RoleMatrixGrant | undefined;
  incomingCustomRoles: unknown;
  incomingGrant: RoleMatrixGrant | undefined;
  /** Verifizierte Vollmachten des Hauses (für den Vollmacht-Pfad + Widerruf). */
  knownDelegations?: readonly RoleDelegation[];
  now?: number;
}): Promise<{ customRoles: unknown[]; roleMatrix?: RoleMatrixGrant; via: "incoming" | "local" }> {
  const out = await houseRolesAsync<{ customRoles: unknown[]; roleMatrix?: RoleMatrixGrant; via: "incoming" | "local" }>('resolveIncomingRoleMatrix', { args: T(args) }, roleRules);
  // The caller's own list and grant come back, not copies of them.
  const list = out.via === "incoming" ? args.incomingCustomRoles : args.localCustomRoles;
  const customRoles = Array.isArray(list) && JSON.stringify(list) === JSON.stringify(out.customRoles) ? list : out.customRoles;
  const roleMatrix = out.roleMatrix ? ownRecord(out.roleMatrix, [args.localGrant, args.incomingGrant]) : undefined;
  return { customRoles, ...(roleMatrix ? { roleMatrix } : {}), via: out.via };
}
