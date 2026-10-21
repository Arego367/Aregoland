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

import { hausIdentity } from '@/app/lib/identities/haus-identity';
import { verifyStoredAccountKeyChain, ensureAccountKeyCert } from "@/app/lib/account-key-cert";
import { getAccountPublicKeyJwk, signWithAccountKey } from "@/app/lib/account-key";

import {
  CAP_ASSIGN_ROLES,
  delegationAllowsAt,
  mergeRoleDelegations,
  verifyRoleDelegation,
  type RoleDelegation,
} from "@/app/lib/space-role-signature";
import { founderSiblingPersona } from "@/app/lib/founder-signing";
import { signedWithRetiredKey } from "@/app/lib/founder-record-currency";

/**
 * Toleranz gegen Uhren-Versatz für Zeitstempel aus der ZUKUNFT — wie beim
 * Rollen-Nachweis (863) und den Raum-Rechten (898). Ein signiertes `updated_at`
 * lässt sich nicht kappen (das bräche die Signatur), darum wird ein zu weit
 * vorausdatierter Nachweis VERWORFEN: sonst könnte ein Bevollmächtigter eine
 * Matrix weit in die Zukunft datieren und jede spätere echte Änderung des
 * Gründers per LWW dauerhaft überstimmen. Ein verstellt-schnelles Gerät heilt
 * sich selbst (derselbe Nachweis kommt beim nächsten Sync erneut, dann liegt er
 * nicht mehr in der Zukunft).
 */
const FUTURE_TOLERANCE_MS = 5 * 60 * 1000;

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
 * 2912am: how many of {@link ROLE_MATRIX_PERMISSION_FLAGS} are written ALWAYS
 * (as 0/1). The flags after them are written only up to the last one that is
 * set — an absent or `false` new flag adds nothing. So a matrix signed by an
 * older client (13 flags) still has the same canonical form here and keeps
 * verifying. Only a role that really carries a new flag gets a longer string;
 * an older receiver then fails closed (keeps its matrix), as described above.
 */
const ROLE_MATRIX_FIXED_FLAG_COUNT = 13;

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
function normalizeAdminFlags(admin: unknown): RoleMatrixAdminFlag[] {
  if (!Array.isArray(admin)) return [];
  return ROLE_MATRIX_ADMIN_FLAGS.filter((f) => admin.includes(f));
}

/**
 * 2912am: the admin rights a canonical matrix string carries ({@link
 * canonicalRoleMatrix} with `admin`). The old form (a bare list) carries none.
 */
export function roleMatrixAdminFlags(matrix: unknown): RoleMatrixAdminFlag[] {
  // The string may come from the wire before any check — a cap keeps a giant
  // one from being parsed (a real matrix is far below it, see MAX_ROLE_MATRIX_ENTRIES).
  if (typeof matrix !== "string" || !matrix.startsWith("{") || matrix.length > 2_000_000) return [];
  try {
    const parsed = JSON.parse(matrix) as { admin?: unknown };
    return normalizeAdminFlags(parsed?.admin);
  } catch {
    return [];
  }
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
  const g = space?.roleMatrix;
  if (!g || !space.founderId || g.founder_id !== space.founderId) return false;
  return roleMatrixAdminFlags(g.matrix).includes(flag);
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
 * 3005: the founder-only rights a matrix carries, as `role:<name>:<flag>` and
 * `admin:<flag>`. Keyed by role NAME — the name is what binds a role to its
 * members (`memberCanModerateBlocks`), so a renamed role is a new key.
 */
function founderOnlyRights(customRoles: unknown, matrix: unknown): Set<string> {
  const out = new Set<string>();
  if (Array.isArray(customRoles)) {
    for (const raw of customRoles.slice(0, MAX_ROLE_MATRIX_ENTRIES)) {
      if (!raw || typeof raw !== "object") continue;
      const cr = raw as MatrixRoleLike;
      if (typeof cr.name !== "string") continue;
      const perms = (cr.permissions ?? {}) as Record<string, unknown>;
      for (const f of ROLE_MATRIX_FOUNDER_ONLY_FLAGS) {
        if (perms[f] === true) out.add(`role:${cr.name}:${f}`);
      }
    }
  }
  for (const f of roleMatrixAdminFlags(matrix)) out.add(`admin:${f}`);
  return out;
}

/**
 * 3005: does `incoming` carry a founder-only right that `base` (the matrix the
 * founder's rights are known from) does not? `base` absent = none known.
 */
export function roleMatrixAddsFounderOnly(
  incoming: { customRoles: unknown; matrix: unknown },
  base?: { customRoles: unknown; matrix?: unknown } | null,
): boolean {
  const have = base ? founderOnlyRights(base.customRoles, base.matrix) : new Set<string>();
  for (const r of founderOnlyRights(incoming.customRoles, incoming.matrix)) {
    if (!have.has(r)) return true;
  }
  return false;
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
  const out = new Set<string>();
  const roles = space?.customRoles;
  if (Array.isArray(roles)) {
    for (const raw of roles.slice(0, MAX_ROLE_MATRIX_ENTRIES)) {
      if (!raw || typeof raw !== "object") continue;
      const cr = raw as MatrixRoleLike;
      if (typeof cr.name !== "string" || !cr.name) continue;
      if (cr.name === "founder" || cr.name === "admin" || cr.name === "guest") continue;
      const perms = (cr.permissions ?? {}) as Record<string, unknown>;
      if (ROLE_MATRIX_FOUNDER_ONLY_FLAGS.some((f) => perms[f] === true)) out.add(cr.name);
    }
  }
  if (space && ROLE_MATRIX_ADMIN_FLAGS.some((f) => roleMatrixAdminAllows(space, f))) out.add("admin");
  return [...out].sort();
}

/** Die Form, in der eine Rolle in der Matrix steht (nur was signiert wird). */
type MatrixRoleLike = {
  id?: unknown;
  name?: unknown;
  color?: unknown;
  permissions?: Record<string, unknown>;
};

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
  // 2912am: admin rights the founder switched on; none = the old form.
  const admin = normalizeAdminFlags(opts?.admin);
  const frame = (rows: unknown[]) => (admin.length ? JSON.stringify({ roles: rows, admin }) : JSON.stringify(rows));
  if (customRoles === undefined || customRoles === null) return frame([]);
  if (!Array.isArray(customRoles)) return null;
  if (customRoles.length > MAX_ROLE_MATRIX_ENTRIES) return null;
  const rows: [string, string, string, string, string[]][] = [];
  for (const raw of customRoles) {
    if (!raw || typeof raw !== "object") return null;
    const cr = raw as MatrixRoleLike;
    const perms = (cr.permissions ?? {}) as Record<string, unknown>;
    const bits = ROLE_MATRIX_PERMISSION_FLAGS.map((k) => (perms[k] === true ? "1" : "0")).join("");
    // 2912am: the newer flags only up to the last one set (absent = false).
    const flags = bits.slice(0, ROLE_MATRIX_FIXED_FLAG_COUNT) + bits.slice(ROLE_MATRIX_FIXED_FLAG_COUNT).replace(/0+$/, "");
    const rawSections = Array.isArray(perms.visibleSettingsSections) ? perms.visibleSettingsSections : [];
    const sections = [...new Set(rawSections.filter((s): s is string => typeof s === "string"))].sort();
    rows.push([
      typeof cr.id === "string" ? cr.id : "",
      typeof cr.name === "string" ? cr.name : "",
      typeof cr.color === "string" ? cr.color : "",
      flags,
      sections,
    ]);
  }
  rows.sort((a, b) => {
    const ka = `${a[0]}\u0000${a[1]}`;
    const kb = `${b[0]}\u0000${b[1]}`;
    return ka < kb ? -1 : ka > kb ? 1 : 0;
  });
  return frame(rows);
}

/**
 * 2912am: the canonical form of `customRoles` with the admin rights a given
 * canonical string carries — "does this signed string cover exactly these roles?".
 */
function canonicalLike(customRoles: unknown, matrix: unknown): string | null {
  return canonicalRoleMatrix(customRoles, { admin: roleMatrixAdminFlags(matrix) });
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
  if (g.issuer_id) {
    return `space-role-matrix-d|${g.space_id}|${g.founder_id}|${g.issuer_id}|${g.updated_at}|${g.matrix}`;
  }
  return `space-role-matrix|${g.space_id}|${g.founder_id}|${g.updated_at}|${g.matrix}`;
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
  const identity = hausIdentity(args.spaceId);
  const accountKeyJwk = getAccountPublicKeyJwk(identity?.deviceId);
  if (!identity || !accountKeyJwk || !identity.publicKeyJwk || !identity.deviceId) return null;
  if (!args.spaceId || !args.founderId) return null;
  const matrix = canonicalRoleMatrix(args.customRoles, { admin: args.admin });
  if (matrix === null) return null;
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
  const updated_at = typeof args.updatedAt === "number" ? args.updatedAt : Date.now();
  const base = {
    space_id: args.spaceId,
    matrix,
    updated_at,
    founder_id: del ? del.founder_id : args.founderId,
    ...(del ? { issuer_id: identity.deviceId } : {}),
  };
  const account_signature = await signWithAccountKey(roleMatrixCanonical(base), identity.deviceId);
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
  const g = grant;
  if (!g || g.v !== 1) return false;
  if (g.space_id !== expected.spaceId) return false;
  if (!expected.founderId || g.founder_id !== expected.founderId) return false;
  if (typeof g.matrix !== "string" || !g.matrix) return false;
  if (typeof g.updated_at !== "number" || !Number.isFinite(g.updated_at)) return false;
  // Der Nachweis muss GENAU die mitgereiste Matrix decken — sonst ließe sich ein
  // echter Nachweis abschreiben und die Matrix drumherum verändern.
  // 2912am: with the admin rights the signed string itself names — they are
  // covered by the signature like everything else in it.
  const canon = canonicalLike(expected.customRoles, g.matrix);
  if (canon === null || canon !== g.matrix) return false;
  const now = typeof expected.now === "number" ? expected.now : Date.now();
  if (g.updated_at > now + FUTURE_TOLERANCE_MS) return false;

  // Wer hat unterschrieben — der Gründer selbst oder ein Bevollmächtigter?
  const issuerId = typeof g.issuer_id === "string" && g.issuer_id ? g.issuer_id : null;
  if (issuerId) {
    // Der Gründer signiert nie über den Vollmacht-Pfad (er braucht keine).
    if (issuerId === g.founder_id) return false;
    // 3005: a delegate carries the founder-only rights forward, he never adds one.
    if (roleMatrixAddsFounderOnly({ customRoles: expected.customRoles, matrix: g.matrix }, expected.founderOnlyBase)) {
      return false;
    }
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
    if (!delegationAllowsAt(pool, issuerId, g.updated_at, CAP_ASSIGN_ROLES)) return false;
    if (!expected.grandfathered && !delegationAllowsAt(pool, issuerId, now, CAP_ASSIGN_ROLES)) return false;
  }

  return verifyStoredAccountKeyChain({
    senderDeviceId: issuerId ?? g.founder_id,
    identityPublicKeyJwk: g.founder_identity_public_key_jwk,
    accountKeyJwk: g.founder_account_key_jwk,
    accountKeyCert: g.founder_account_key_cert,
    payload: roleMatrixCanonical(g),
    accountSignature: g.account_signature,
  });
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
  const { spaceId, founderId, myDeviceId } = args;
  if (!spaceId || !founderId || !myDeviceId) return { allowed: false, delegation: null };
  if (myDeviceId === founderId) return { allowed: true, delegation: null };
  const now = typeof args.now === "number" ? args.now : Date.now();
  const valid = await mergeRoleDelegations(spaceId, founderId, args.roleDelegations, []);
  if (!delegationAllowsAt(valid, myDeviceId, now, CAP_ASSIGN_ROLES)) {
    return { allowed: false, delegation: null };
  }
  const delegation = valid.find((d) => d.delegate_device_id === myDeviceId) ?? null;
  return delegation ? { allowed: true, delegation } : { allowed: false, delegation: null };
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
  const me = hausIdentity(space?.id)?.deviceId ?? "";
  if (!space?.id || !space.founderId || !me) return null;
  const now = typeof opts?.now === "number" ? opts.now : Date.now();
  const signer = await resolveRoleMatrixSigner({
    spaceId: space.id,
    founderId: space.founderId,
    roleDelegations: space.roleDelegations,
    myDeviceId: me,
    now,
  });
  if (!signer.allowed) return null;
  return createRoleMatrixGrant({
    spaceId: space.id,
    customRoles: space.customRoles,
    founderId: space.founderId,
    updatedAt: now,
    delegation: signer.delegation,
    allowTouch: opts?.allowTouch ?? false,
    admin: opts?.admin ?? roleMatrixAdminFlags(space.roleMatrix?.matrix),
  });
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
  const g = space?.roleMatrix;
  if (!g || typeof g.matrix !== "string") return false;
  if (!space.founderId || g.founder_id !== space.founderId) return false;
  const canon = canonicalLike(space.customRoles, g.matrix);
  if (canon === null || canon !== g.matrix) return false;
  // 3005: a delegate's matrix that carries founder-only rights is only accepted
  // where those rights are already known — a fresh device has none and refuses
  // it. The founder re-signs it as his own (`maintainRoleMatrix`, founder
  // device only), so it reaches every device again.
  if (g.issuer_id && roleMatrixAddsFounderOnly({ customRoles: space.customRoles, matrix: g.matrix })) return false;
  return true;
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
  const now = typeof args.now === "number" ? args.now : Date.now();
  const localList = Array.isArray(args.localCustomRoles) ? args.localCustomRoles : [];
  const keepLocal = async (): Promise<{ customRoles: unknown[]; roleMatrix?: RoleMatrixGrant; via: "local" }> => {
    // Den lokalen Nachweis nur mitführen, wenn er noch zur lokalen Matrix passt
    // (Bestandsschutz: `grandfathered`, die Vollmacht musste nur damals gelten).
    const ok = await verifyRoleMatrixGrant(args.localGrant, {
      spaceId: args.spaceId,
      founderId: args.founderId,
      customRoles: localList,
      knownDelegations: args.knownDelegations,
      now,
      grandfathered: true,
      // 3005: what lies here was gated on the way in — it is its own base.
      founderOnlyBase: { customRoles: localList, matrix: args.localGrant?.matrix },
    });
    // 2945: a local grant that no longer fits (old founder, matrix changed
    // locally since) still stays on the house as the TIME FLOOR — otherwise it
    // would be dropped at the first sync and an older signed matrix could be
    // replayed at the next one. Carrying it is harmless: `roleMatrixIsCurrent`
    // says "re-sign" for it, and every receiver checks it against the matrix.
    const floor = args.localGrant;
    const keepFloor = !ok && !!floor && floor.v === 1 && floor.space_id === args.spaceId
      && typeof floor.updated_at === "number" && Number.isFinite(floor.updated_at);
    return {
      customRoles: localList,
      ...(ok || keepFloor ? { roleMatrix: args.localGrant } : {}),
      via: "local",
    };
  };

  const incoming = args.incomingGrant;
  if (!incoming || typeof incoming.updated_at !== "number") return keepLocal();
  // Billige Vorprüfung: ein eingehender Nachweis, der nicht neuer ist als unser
  // eigener gültiger, kann ohnehin nichts ändern — dann sparen wir die Krypto.
  const localFits = !!args.localGrant
    && args.localGrant.founder_id === args.founderId
    && typeof args.localGrant.updated_at === "number"
    && canonicalLike(localList, args.localGrant.matrix) === args.localGrant.matrix;
  if (localFits && incoming.updated_at <= (args.localGrant as RoleMatrixGrant).updated_at) {
    return keepLocal();
  }
  // 2945: Auch ein lokaler Nachweis, der nicht mehr zur lokalen Matrix passt
  // (vom abgelösten Gründer, oder die Matrix wurde seither lokal geändert),
  // bleibt die UNTERGRENZE der Zeit. Sonst ließ sich jede ältere, längst
  // überholte unterschriebene Matrix wieder einspielen, sobald der lokale Stand
  // nicht „passte" — ein Rechte-Rückbau per Wiederholung.
  const floorGrant = args.localGrant;
  if (floorGrant && floorGrant.space_id === args.spaceId
    && typeof floorGrant.updated_at === "number" && Number.isFinite(floorGrant.updated_at)
    && incoming.updated_at <= floorGrant.updated_at) {
    return keepLocal();
  }
  const incomingList = Array.isArray(args.incomingCustomRoles) ? args.incomingCustomRoles : [];
  // 3005: the founder-only rights known here — the local matrix, with the admin
  // switches of a local grant from THIS founder (a former founder's switches do
  // not carry over). A delegate's incoming matrix may carry these, not more.
  const localAdminMatrix = args.localGrant && args.localGrant.founder_id === args.founderId
    ? args.localGrant.matrix
    : undefined;
  const ok = await verifyRoleMatrixGrant(incoming, {
    spaceId: args.spaceId,
    founderId: args.founderId,
    customRoles: incomingList,
    knownDelegations: args.knownDelegations,
    now,
    grandfathered: false,
    founderOnlyBase: { customRoles: localList, matrix: localAdminMatrix },
  });
  if (!ok) return keepLocal();
  // 3510ce: a record signed with a retired account key is not taken anew —
  // the removed device still holds that key (founder-record-currency.ts).
  if (await signedWithRetiredKey(incoming)) return keepLocal();
  return { customRoles: incomingList, roleMatrix: incoming, via: "incoming" };
}
