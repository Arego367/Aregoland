/**
 * Aregoland — Rollen-/Gründer-Signatur für den Haus-Sync (Aufgabe 863, Card 5.x).
 *
 * PROBLEM: Rollen (`admin`/`guest`/Custom) und die Gründerschaft (`founderId` +
 * die `founder`-Rolle) reisten im Haus-Sync UNSIGNIERT. Der Empfänger merged sie
 * per Last-Write-Wins über `member.updatedAt` (`mergeSpaceRoster`) bzw. übernimmt
 * `founderId` roh aus dem Payload (`use-inbox-listener`). Ein umgebautes
 * Mitglieds-Gerät kann so behaupten, es sei Gründer/Admin — der 1:1-Transport ist
 * zwar authentifiziert, der INHALT aber nicht autorisiert. `spaces-domain.ts`
 * sagt es im Kommentar an `mergeSpaceRoster` selbst: die Gründer-Rolle per LWW
 * herabzustufen sei „ein eigenes, breiteres Thema (Sync-Payload-Authentizität)".
 * Das ist dieses Modul.
 *
 * VERFAHREN (kein Fremd-Baustein — vorhandene Krypto):
 *  - Die Arego-ID IST der SHA-256-Fingerabdruck des öffentlichen Schlüssels
 *    (`isKeySelfCertifying`) — `founderId` bindet damit selbst-zertifizierend an
 *    einen Schlüssel. Kein Verzeichnis-Lookup, der Gründer muss nicht online sein.
 *  - Signiert wird über die KONTO-SCHLÜSSEL-KETTE (834, `verifyAccountKeyChain`):
 *    Geräte-Schlüssel (hash-gebunden an die ID) beglaubigt EINMAL den touch-freien
 *    Konto-Schlüssel, der Konto-Schlüssel signiert danach den Alltag ohne Touch.
 *    So kann der Gründer viele Grants (Migration/Nachrücken) ohne Fingerabdruck-
 *    Spam ausstellen. Blaupause: `DelegationGrant` (space-cloud-delegation.ts).
 *
 * ZWEI ARTEFAKTE + die GRÜNDER-ROLLE als Anker:
 *  - {@link RoleGrant}: der Gründer signiert „Gerät G trägt in Haus S die Rollen R"
 *    (admin/guest/custom — NIE `founder`). Reist am Mitglied mit (`SpaceMember.roleGrant`).
 *  - {@link FounderTransfer}: der ABGEBENDE Gründer signiert eine manuelle Übergabe
 *    „S: alter Gründer → neuer Gründer". Reist am Haus mit (`Space.founderTransfer`).
 *  - Die `founder`-ROLLE selbst ist NICHT signiert, sondern am `founderId` verankert
 *    (`applyRosterRoles`): genau das Mitglied mit `deviceId === founderId` trägt sie.
 *
 * KEINE NACHFOLGE MEHR (1617): Bis dahin gab es zwei WEITERE Wege, auf denen ein
 * `founderId`-Wechsel durchkam — die Inaktivitäts-Nachfolge (der Empfänger
 * re-derivierte sie aus `heirOrder` + `founderLastSeen`) und die server-getriebene
 * Erben-Übergabe. Aras hat beide ersatzlos abbestellt (1617c): „Keine
 * Automatisierung, keine Erbfolge, nichts der gleichen." Ein Gründerwechsel geht
 * seitdem NUR über eine unterschriebene Übergabe, und die entsteht nur, wenn ein
 * Mensch bei uns den Antrag freigegeben hat.
 *
 * Damit sagt {@link resolveIncomingFounderId} noch auf ZWEI Wegen ja, und beide
 * hängen an etwas Nachprüfbarem: `first-sync` (es gibt lokal noch keinen Gründer
 * — TOFU, wie beim Beitritt) und `transfer` (Unterschrift des LOKAL bekannten
 * Gründers über genau diesen Wechsel). Jeder andere eingehende Wechsel wird
 * verworfen. Das ist keine Verschärfung nebenbei, sondern die ganze Wirkung des
 * Ausbaus: die zwei entfallenen Wege waren die einzigen, die einen Wechsel OHNE
 * Unterschrift des Abgebenden durchließen.
 *
 * ABGRENZUNG: Der `founderLastSeen`-Heartbeat ist nicht signiert. Er entscheidet
 * seit 1617 auch nichts mehr — er wird nur noch monoton gehalten
 * ({@link monotonicFounderLastSeen}) und trägt den Roster.
 *
 * EINE EBENE TIEFER (898): Die raum-gebundenen Wolke-Rechte nutzen dieselbe
 * Vollmacht ({@link RoleDelegation} mit {@link CAP_ASSIGN_ROOM_RIGHTS}) und
 * dieselbe Konto-Schlüssel-Kette — ihr eigener Nachweis liegt in
 * `space-room-rights-signature.ts`.
 */

import { hausIdentity } from '@/app/lib/identities/haus-identity';
import { verifyStoredAccountKeyChain, ensureAccountKeyCert } from "@/app/lib/account-key-cert";
import { signedWithRetiredKey } from "@/app/lib/founder-record-currency";
import {
  verifyFounderTransferApproval,
  type FounderTransferApproval,
  type ApprovalPublicKey,
} from "@/app/lib/founder-transfer-approval";
import { getAccountPublicKeyJwk, signWithAccountKey } from "@/app/lib/account-key";
import type { SpaceMember } from "@/app/lib/spaces-domain";
import { founderSiblingPersona, localFounderId } from "@/app/lib/founder-signing";
import { houseRoles, houseRolesAsync, houseText as T, type HouseSyncRules } from "@/app/lib/core/house-core";

/**
 * 4010c: the rules of this file and of `space-role-matrix-signature.ts` run on
 * the core (`core/src/cards/house/roles.rs`, card 6 6.141 part 3c). What the
 * core asks of this device: card 2's signature checks (the stored account key
 * chain, a retired account key, our approval of a hand-over) and, for a record
 * this device signs, the house identity with its account key, the founder this
 * device knows, the founder-sibling persona, the certificate and the signature.
 */
/**
 * Where the core answers with one of the caller's own records (a chain link, a
 * grant, a delegation, a matrix), the caller gets that very object back — the
 * answer crossed as JSON, and callers compare and keep records by identity.
 */
export function ownRecord<T>(out: T, pool: readonly unknown[]): T {
  if (!out || typeof out !== "object") return out;
  const text = JSON.stringify(out);
  for (const p of pool) if (p && typeof p === "object" && JSON.stringify(p) === text) return p as T;
  return out;
}

/** {@link ownRecord} for each element of a list. */
export function ownRecords<T>(out: T[], pool: readonly unknown[]): T[] {
  return out.map((x) => ownRecord(x, pool));
}

const listOf = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

export const roleRules: HouseSyncRules = {
  chain: (sender: string, identity: JsonWebKey, account: JsonWebKey, cert: string, payload: string, sig: string) =>
    verifyStoredAccountKeyChain({ senderDeviceId: sender, identityPublicKeyJwk: identity, accountKeyJwk: account, accountKeyCert: cert, payload, accountSignature: sig }),
  retired: (record: { founder_account_key_jwk?: JsonWebKey | null }) => signedWithRetiredKey(record),
  approval: (approval: FounderTransferApproval, urkunde: FounderTransfer, keys?: readonly ApprovalPublicKey[]) => verifyFounderTransferApproval(approval, urkunde, keys),
  // The identity and the persona cross as JSON text: their keys keep their member order.
  signer: (spaceId: string) => {
    const identity = hausIdentity(spaceId);
    return identity ? JSON.stringify({ deviceId: identity.deviceId, publicKeyJwk: identity.publicKeyJwk, accountKeyJwk: getAccountPublicKeyJwk(identity.deviceId) }) : null;
  },
  founder: (spaceId: string) => localFounderId(spaceId),
  sibling: (spaceId: string, founderId: string) => JSON.stringify(founderSiblingPersona(spaceId, founderId)),
  cert: (allowTouch: boolean, deviceId: string) => ensureAccountKeyCert({ allowTouch }, deviceId),
  sign: (canonical: string, deviceId: string) => signWithAccountKey(canonical, deviceId),
};

const DAY_MS = 24 * 60 * 60 * 1000;

// ── RoleDelegation (Rollen-Vollmacht) ────────────────────────────────────────

/**
 * Capability der Rollen-Vollmacht. Eigenes Array (statt Bool), damit später
 * feinere Rechte ohne Format-Bruch dazukommen — wie bei `DelegationGrant`
 * (Haus-Wolke, 6.74). LEERES Array = WIDERRUF (die Vollmacht besteht als
 * signierte Aussage weiter, erlaubt aber nichts mehr).
 */
export const CAP_ASSIGN_ROLES = "assign-roles";

/**
 * Zweite Capability derselben Vollmacht (898): „darf die raum-gebundenen
 * Wolke-Rechte vergeben" (sehen/hochladen/löschen pro Raum pro Mitglied,
 * `space-room-rights-signature.ts`). Bewusst KEIN zweites Vollmacht-Format —
 * genau dafür ist `capabilities` ein Array. Der Gründer stellt sie den
 * CAP_MANAGE-Verwaltern aus, die ohnehin das Speicher-Geheimnis halten und die
 * Rechte an der Brücke durchsetzen.
 *
 * WICHTIG: Pro Bevollmächtigtem gibt es immer nur EINE wirksame Vollmacht (die
 * neueste gewinnt, {@link mergeRoleDelegations}) — beide Befugnisse müssen daher
 * gemeinsam in derselben Vollmacht stehen. {@link planDelegationChanges} bildet
 * die Vereinigung; wer nur eine der beiden verliert, bekommt eine neue Vollmacht
 * mit dem verkleinerten Satz statt eines Voll-Widerrufs.
 */
export const CAP_ASSIGN_ROOM_RIGHTS = "assign-room-rights";

/**
 * Standard-Laufzeit einer Vollmacht in Tagen. Wie beim Haus-Wolke-Nachweis
 * (`DEFAULT_TTL_DAYS`): lang genug, dass nicht ständig erneuert wird, kurz genug,
 * dass eine vergessene/verlorene Vollmacht von selbst stirbt (zweite Sicherung
 * neben dem aktiven Widerruf).
 */
export const DELEGATION_TTL_DAYS = 30;

/**
 * Ab wann vor Ablauf erneuert wird. Großzügig, damit ein Gerät, das eine Weile
 * nicht online war, die Erneuerung noch mitbekommt, bevor die Vollmacht reißt.
 */
export const DELEGATION_RENEW_BEFORE_MS = 7 * DAY_MS;

/** Obergrenze der Vollmacht-Liste am Haus — Schutz vor Flutung durch manipulierte
 *  Payloads (die Liste ist pro Bevollmächtigtem ohnehin auf den neuesten Eintrag
 *  reduziert, das hier deckelt die Zahl verschiedener IDs). */
export const MAX_ROLE_DELEGATIONS = 200;

/**
 * Vom GRÜNDER signierte Rollen-Vollmacht: „Gerät D darf in Haus S Rollen vergeben,
 * gültig bis T". Aras-Entscheidung (863e, Weg b): ein Mitglied mit dem Recht
 * „Rollen verwalten" soll weiter Rollen vergeben können — aber fälschungssicher.
 *
 * Die Vollmacht kommt IMMER nur vom Gründer (`founder_id` muss der lokal-vertraute
 * Gründer sein) — ein Bevollmächtigter kann sie nicht weitergeben: eine von ihm
 * signierte „Vollmacht" trüge seine eigene ID als `founder_id` und fällt beim
 * Empfänger durch. Damit ist der Baum genau zwei Ebenen tief (Gründer →
 * Bevollmächtigter → Mitglied), so wie in 863i festgehalten.
 *
 * Sie reist am Haus mit (`Space.roleDelegations`) UND selbst-tragend an jedem
 * Grant, den sie deckt (`RoleGrant.delegation`) — damit ein Empfänger den Grant
 * auch dann prüfen kann, wenn er die Vollmacht noch nicht separat gesehen hat.
 */
export interface RoleDelegation {
  v: 1;
  space_id: string;
  delegate_device_id: string;
  /** `[CAP_ASSIGN_ROLES]` = darf vergeben; `[]` = WIDERRUF. */
  capabilities: string[];
  /** Ausstell-Zeitpunkt (ms) — LWW-Anker der Vollmacht-Lage. */
  issued_at: number;
  expires_at: number;
  founder_id: string;
  founder_identity_public_key_jwk: JsonWebKey;
  founder_account_key_jwk: JsonWebKey;
  founder_account_key_cert: string;
  account_signature: string;
}

/**
 * Kanonischer Signier-String einer Vollmacht. `founder_id` bindet an genau diesen
 * Gründer, `capsCsv` sortiert (Array-Reihenfolge darf die Signatur nicht ändern).
 */
export function roleDelegationCanonical(
  d: Pick<RoleDelegation, "space_id" | "delegate_device_id" | "capabilities" | "issued_at" | "expires_at" | "founder_id">,
): string {
  return houseRoles('roleDelegationCanonical', { d: T(d) });
}

/**
 * Gründer-Pfad: stellt eine Vollmacht für `delegateDeviceId` aus (oder WIDERRUFT
 * sie mit `capabilities: []`). Signiert touch-frei über die Konto-Schlüssel-Kette,
 * damit die automatische Ausstellung/Erneuerung im Hintergrund läuft (kein neuer
 * Bedien-Schritt für den Gründer — 863f). Liefert null, wenn nicht signiert werden
 * kann; der Aufrufer lässt es dann und versucht es beim nächsten Lauf erneut.
 */
export async function createRoleDelegation(args: {
  spaceId: string;
  delegateDeviceId: string;
  /** Weglassen = volle Vollmacht; `[]` = Widerruf. */
  capabilities?: readonly string[];
  ttlDays?: number;
  allowTouch?: boolean;
  now?: number;
}): Promise<RoleDelegation | null> {
  return houseRolesAsync('createRoleDelegation', { args: T(args) }, roleRules);
}

/**
 * Empfänger-Prüfung einer Vollmacht gegen den ERWARTETEN (lokal-vertrauten)
 * Gründer. Prüft nur Form + Krypto-Kette — NICHT Ablauf/Widerruf: das entscheidet
 * {@link delegationAllowsAt} zum jeweiligen Zeitpunkt (ein Widerruf ist selbst
 * eine gültig signierte Vollmacht mit leeren Capabilities und muss aufbewahrt
 * werden, sonst wirkt er nicht).
 */
export async function verifyRoleDelegation(
  delegation: RoleDelegation | null | undefined,
  expected: { spaceId: string; founderId: string; delegateDeviceId?: string },
): Promise<boolean> {
  return houseRolesAsync('verifyRoleDelegation', { delegation: T(delegation), expected: T(expected) }, roleRules);
}

/**
 * Vollmacht-Lage eines Bevollmächtigten ZUM ZEITPUNKT `at` (Punkt-in-der-Zeit).
 * `delegations` müssen bereits gegen den Gründer VERIFIZIERT sein.
 *
 * Genommen wird die NEUESTE Vollmacht, die zum Zeitpunkt `at` schon ausgestellt
 * war (`issued_at <= at`); sie erlaubt das Vergeben, wenn sie die Capability trägt
 * und zu `at` noch nicht abgelaufen war. Daraus folgt genau die Vorgabe aus 863f:
 * ein WIDERRUF (neuere Vollmacht mit leeren Capabilities) macht spätere Vergaben
 * ungültig, lässt aber die VOR dem Widerruf ausgestellten Grants stehen — für
 * deren `granted_at` ist die alte, damals gültige Vollmacht die maßgebliche.
 */
export function delegationAllowsAt(
  delegations: readonly RoleDelegation[],
  delegateDeviceId: string,
  at: number,
  capability: string = CAP_ASSIGN_ROLES,
): boolean {
  return houseRoles('delegationAllowsAt', { delegations: T(delegations), delegateDeviceId: T(delegateDeviceId), at: T(at), capability: T(capability) });
}

/**
 * Die zum Zeitpunkt `at` WIRKSAMEN Befugnisse eines Bevollmächtigten — dieselbe
 * Punkt-in-der-Zeit-Auswahl wie {@link delegationAllowsAt}, nur als Satz statt
 * als Ja/Nein. Leerer Satz = keine Vollmacht, widerrufen oder abgelaufen.
 * `delegations` müssen bereits gegen den Gründer VERIFIZIERT sein.
 */
export function delegationCapsAt(
  delegations: readonly RoleDelegation[],
  delegateDeviceId: string,
  at: number,
): string[] {
  return houseRoles('delegationCapsAt', { delegations: T(delegations), delegateDeviceId: T(delegateDeviceId), at: T(at) });
}

/**
 * Vereinigt lokale + eingehende Vollmachten: verifiziert jede gegen den Gründer
 * (ungültige fliegen raus — ein manipuliertes Gerät kann die Liste also nicht mit
 * Fantasie-Vollmachten füllen) und behält pro Bevollmächtigtem die NEUESTE
 * (`issued_at`-LWW; ein Widerruf gewinnt so über die ältere Vollmacht). Gedeckelt
 * auf {@link MAX_ROLE_DELEGATIONS} (neueste zuerst).
 */
export async function mergeRoleDelegations(
  spaceId: string,
  founderId: string,
  local: unknown,
  incoming: unknown,
): Promise<RoleDelegation[]> {
  const out = await houseRolesAsync<RoleDelegation[]>('mergeRoleDelegations', { spaceId: T(spaceId), founderId: T(founderId), local: T(local), incoming: T(incoming) }, roleRules);
  return ownRecords(out, [...listOf(local), ...listOf(incoming)]);
}

/**
 * Wer darf „Rollen verwalten" — die Eingabe des Gründer-Planers. Bewusst NICHT
 * einfach `memberGrantsPerm`, weil dessen zweite Eingabe (`space.customRoles`,
 * die Rechte-Matrix) UNSIGNIERT aus dem Sync kommt und der Planer daraus
 * automatisch echte Vollmachten ausstellt. Zwei Härtungen:
 *
 *  1. Custom-Rollen, deren Name eine EINGEBAUTE Rolle überschreibt, zählen nicht.
 *     Ohne das genügte eine eingeschleuste Rolle namens `guest` mit
 *     `manageRoles: true`, damit das Gründer-Gerät jedem beliebigen Gast
 *     automatisch eine Vollmacht signiert (Rechte-Ausweitung ohne jede
 *     Gründer-Handlung).
 *  2. Die Mitglieds-ROLLEN selbst sind seit 863 nachweis-geschützt
 *     (`applyRosterRoles`) — wer eine Custom-Rolle trägt, hat sie also vom
 *     Gründer bzw. einem Bevollmächtigten bekommen.
 *
 * 925: Die zweite Eingabe — die Rechte-MATRIX (`customRoles[].permissions`) —
 * ist inzwischen selbst nachweis-geschützt (`space-role-matrix-signature.ts`):
 * eine eingehende Matrix ohne gültige Unterschrift wandert nicht mehr ein. Wer
 * eine echte Custom-Rolle trägt, kann ihr also nicht mehr per manipuliertem Sync
 * nachträglich `manageRoles` (oder irgendein anderes Recht) anhängen. Härtung 1
 * bleibt trotzdem stehen: sie kostet nichts und deckt auch den Fall ab, dass
 * eine Bestands-Matrix noch ohne Nachweis lokal liegt.
 */
export function entitledRoleManagers(args: {
  members: readonly RoleMember[] | undefined;
  customRoles: readonly { name?: unknown; permissions?: Record<string, unknown> }[] | undefined;
  founderId: string;
}): string[] {
  return houseRoles('entitledRoleManagers', { args: T(args) });
}

/**
 * Gründer-Planer für die automatische Vollmacht-Pflege (863f: „unsichtbare
 * Mechanik hinter dem bestehenden Recht" — kein neuer Knopf). Vergleicht die
 * aktuelle Vollmacht-Lage mit den Mitgliedern, die das Recht „Rollen verwalten"
 * tragen, und sagt, wem eine Vollmacht auszustellen (bzw. zu erneuern) und wem
 * sie zu widerrufen ist:
 *
 *  - `issue`: hat ein Recht, aber aktuell nicht (genau) die passende Vollmacht —
 *    ODER die laufende endet binnen {@link DELEGATION_RENEW_BEFORE_MS}
 *    (Erneuerung, damit das Recht nicht durch bloßen Ablauf stirbt). Welche
 *    Befugnisse die neue Vollmacht tragen soll, steht in `capabilities[id]`.
 *  - `revoke`: hat aktuell eine wirksame Vollmacht, aber KEIN Recht mehr —
 *    der Gründer stellt dann eine neuere Vollmacht mit leeren Capabilities aus.
 *    Aktiver Widerruf zusätzlich zum Ablauf, damit ein Entzug sofort wirkt statt
 *    erst nach bis zu {@link DELEGATION_TTL_DAYS} Tagen.
 *
 * 898: Zwei Rechte-Kreise gehen ein — „darf Rollen vergeben" (`entitledDeviceIds`)
 * und „darf Raum-Wolke-Rechte vergeben" (`roomRightsDeviceIds`). Da pro
 * Bevollmächtigtem nur die NEUESTE Vollmacht zählt, wird die VEREINIGUNG in eine
 * einzige Vollmacht geschrieben; verliert jemand nur einen der beiden Kreise,
 * ergibt sich eine Neuausstellung mit verkleinertem Satz (kein Voll-Widerruf).
 *
 * Rein rechnend, ohne Krypto/Storage — dadurch direkt testbar.
 */
export function planDelegationChanges(args: {
  delegations: readonly RoleDelegation[];
  /** Wer darf Rollen vergeben (863f). */
  entitledDeviceIds: readonly string[];
  /** 898: Wer darf Raum-Wolke-Rechte vergeben (die CAP_MANAGE-Verwalter). */
  roomRightsDeviceIds?: readonly string[];
  now: number;
}): { issue: string[]; revoke: string[]; capabilities: Record<string, string[]> } {
  return houseRoles('planDelegationChanges', { args: T(args) });
}

// ── RoleGrant ────────────────────────────────────────────────────────────────

/**
 * Vom Gründer signierter, selbst-tragender Rollen-Nachweis für GENAU ein Mitglied.
 * Reist am Mitglied mit (`SpaceMember.roleGrant`); jeder Empfänger prüft ihn
 * eigenständig gegen den lokal-vertrauten `founderId` (kein Verzeichnis, kein
 * Online-Gründer). `founder_id` ist der SHA-256-Fingerabdruck von
 * `founder_identity_public_key_jwk` — der Empfänger prüft die KETTE
 * (Geräte-Schlüssel → Konto-Schlüssel → Nutzlast) über {@link verifyAccountKeyChain}.
 * `founder` steht NIE in `roles` — die Gründer-Rolle ist am `founderId` verankert.
 */
export interface RoleGrant {
  v: 1;
  space_id: string;
  target_device_id: string;
  /** Autorisierte Rollen (ohne `founder`). Reihenfolge irrelevant (kanonisch sortiert). */
  roles: string[];
  /** Ausstell-Zeitpunkt (ms) — LWW-Anker der Rollen, entkoppelt von `member.updatedAt`. */
  granted_at: number;
  /**
   * Der GRÜNDER des Hauses = der Autoritäts-Anker, gegen den der Empfänger prüft.
   * Beim Gründer-Pfad ist er auch der Unterzeichner; beim Vollmacht-Pfad (863f)
   * signiert `issuer_id`, und `founder_id` bindet den Grant weiterhin an das Haus.
   */
  founder_id: string;
  /**
   * Schlüssel-Material des UNTERZEICHNERS. Beim Gründer-Pfad sind das die
   * Gründer-Schlüssel (daher der Feld-Name), beim Vollmacht-Pfad die des
   * Bevollmächtigten — welcher Fall gilt, sagt `issuer_id`.
   */
  founder_identity_public_key_jwk: JsonWebKey;
  founder_account_key_jwk: JsonWebKey;
  founder_account_key_cert: string;
  account_signature: string;
  /**
   * 863f (Vollmacht-Pfad): Geräte-ID des Bevollmächtigten, der diesen Grant
   * signiert hat. Fehlt = vom Gründer selbst signiert (Bestands-Form).
   */
  issuer_id?: string;
  /**
   * 863f: Die vom GRÜNDER signierte Vollmacht, die `issuer_id` das Vergeben
   * erlaubt — reist selbst-tragend mit, damit ein Empfänger den Grant auch dann
   * prüfen kann, wenn er die Vollmacht noch nicht separat gesehen hat.
   */
  delegation?: RoleDelegation;
}

/**
 * Kanonischer Signier-String eines Rollen-Grants (an EINER Stelle definiert). Der
 * `founder_id` steht mit drin, damit die Signatur an genau diesen Gründer bindet;
 * `rolesCsv` = Rollen sortiert, damit die Array-Reihenfolge nichts ändert.
 *
 * 863f: Der Vollmacht-Pfad hat ein EIGENES Präfix (`space-role-grant-d`) und trägt
 * zusätzlich die `issuer_id`. Getrennte Präfixe schließen jede Verwechslung der
 * beiden Formen aus (Cross-Protocol-Schutz): eine Gründer-Signatur lässt sich nicht
 * als Vollmacht-Signatur umdeuten und umgekehrt. Die Bestands-Form (ohne
 * `issuer_id`) bleibt bit-identisch — vor 863f ausgestellte Grants verifizieren
 * unverändert.
 */
export function roleGrantCanonical(
  g: Pick<RoleGrant, "space_id" | "target_device_id" | "roles" | "granted_at" | "founder_id" | "issuer_id">,
): string {
  return houseRoles('roleGrantCanonical', { g: T(g) });
}

/** Rollen für einen Grant säubern: entdoppeln, Leeres + `founder` raus (nie granted). */

/**
 * Gründer-Pfad: stellt einen Rollen-Grant für `targetDeviceId` aus, signiert
 * touch-frei über die Konto-Schlüssel-Kette. `allowTouch` erlaubt bei einem
 * Fingerabdruck-Konto den EINMALIGEN Beglaubigungs-Touch (interaktive Rollen-
 * Änderung); aus dem Hintergrund (Migration) `allowTouch:false` → nur, wenn schon
 * ein Zertifikat existiert. Liefert null, wenn nicht signiert werden kann (kein
 * Konto-Schlüssel/Zertifikat) — der Aufrufer speichert die Rolle dann lokal ohne
 * Grant (Empfänger grandfathern sie bis ein Grant nachkommt).
 */
export async function createRoleGrant(args: {
  spaceId: string;
  targetDeviceId: string;
  roles: readonly (string | undefined)[];
  allowTouch?: boolean;
  now?: number;
  /**
   * 863f (Vollmacht-Pfad): meine eigene, vom Gründer signierte Vollmacht. Ist sie
   * gesetzt, signiere ich als BEVOLLMÄCHTIGTER (`issuer_id` = ich, `founder_id`
   * = der Gründer aus der Vollmacht) und hänge sie selbst-tragend an. Fehlt sie,
   * signiere ich als Gründer (Bestands-Pfad).
   */
  delegation?: RoleDelegation | null;
}): Promise<RoleGrant | null> {
  const out = await houseRolesAsync<RoleGrant | null>('createRoleGrant', { args: T(args) }, roleRules);
  if (out?.delegation && args.delegation) out.delegation = ownRecord(out.delegation, [args.delegation]);
  return out;
}

/**
 * 3005d: do these grant roles include a role that carries a founder-only right?
 * Such an assignment needs the founder's signature ({@link verifyRoleGrant}).
 */
export function roleGrantCarriesFounderOnly(
  roles: readonly unknown[] | undefined,
  founderOnlyRoles: readonly string[] | undefined,
): boolean {
  return houseRoles('roleGrantCarriesFounderOnly', { roles: T(roles), founderOnlyRoles: T(founderOnlyRoles) });
}

/**
 * Empfänger-Prüfung eines Rollen-Grants gegen den ERWARTETEN (lokal-vertrauten)
 * Gründer und das erwartete Ziel-Gerät. Prüft Form + die volle Konto-Schlüssel-
 * Kette (Geräte-ID hasht zum Schlüssel, Schlüssel beglaubigt Konto-Schlüssel,
 * Konto-Schlüssel signiert den Canonical). Der Grant selbst hat KEINEN Ablauf —
 * eine Herabstufung/ein Widerruf ist ein neuerer Grant (jüngeres `granted_at`
 * gewinnt, siehe {@link computeBestGrants}).
 *
 * 863f — zwei Unterzeichner-Pfade:
 *  - OHNE `issuer_id`: der GRÜNDER hat signiert (Bestands-Form). Die Kette wird
 *    gegen `founder_id` geprüft.
 *  - MIT `issuer_id`: ein BEVOLLMÄCHTIGTER hat signiert. Dann muss (a) die
 *    Kette gegen `issuer_id` aufgehen, (b) die mitgereiste Vollmacht vom
 *    erwarteten Gründer stammen und auf genau diesen Unterzeichner lauten, und
 *    (c) `delegationAllowsAt` zum `granted_at` grünes Licht geben (nicht
 *    widerrufen, nicht abgelaufen). `knownDelegations` bringt dabei die separat
 *    bekannten Vollmachten ein — nur so wirkt ein WIDERRUF, den der Sender in
 *    seinem Payload weggelassen hat.
 *
 * `founder` kommt über keinen der Pfade in die Rollen (siehe `sanitize_roles` im Kern,
 * beim Anwenden) — die Gründer-Rolle hängt allein am `founderId`.
 */
export async function verifyRoleGrant(
  grant: RoleGrant | null | undefined,
  expected: {
    spaceId: string;
    founderId: string;
    targetDeviceId?: string;
    /** Verifizierte, separat bekannte Vollmachten (für Widerruf-Durchsetzung). */
    knownDelegations?: readonly RoleDelegation[];
    /** „Jetzt" für die Zukunfts-Grenze; Default `Date.now()`. */
    now?: number;
    /**
     * `true` = dieser Nachweis liegt bei uns bereits GESPEICHERT (Bestandsschutz).
     * Dann genügt, dass die Vollmacht zum `granted_at` wirksam war — so bleiben
     * „vor dem Widerruf vergebene Rollen stehen" (863f-Vorgabe).
     *
     * `false` (Default, NEU eingehender Nachweis) = die Vollmacht muss ZUSÄTZLICH
     * JETZT noch wirksam sein. Ohne diese zweite Prüfung wäre Widerruf und Ablauf
     * wirkungslos: `granted_at` steht im selbst signierten Canonical, ein
     * Ex-Bevollmächtigter könnte also beliebig viele neue Nachweise in sein
     * früheres Gültigkeitsfenster ZURÜCKDATIEREN. Ein ehrlicher Nachweis erreicht
     * uns im laufenden Betrieb, solange die Vollmacht gilt; ein nach Widerruf/
     * Ablauf eintreffender wird fail-closed verworfen (der Empfänger behält dann
     * die lokal bekannte Rolle).
     */
    grandfathered?: boolean;
    /**
     * 3005d: roles that carry a founder-only right in this house
     * (`founderOnlyRoleNames`, space-role-matrix-signature.ts). Only the
     * FOUNDER may put a member into one: a NEW delegate-signed grant that
     * carries one is refused (the receiver keeps the member's previous role).
     * Founder-signed grants and stored ones (`grandfathered`) are untouched.
     */
    founderOnlyRoles?: readonly string[];
  },
): Promise<boolean> {
  return houseRolesAsync('verifyRoleGrant', { grant: T(grant), expected: T(expected) }, roleRules);
}

// ── FounderTransfer (manuelle Übergabe) ───────────────────────────────────────

/**
 * Vom ABGEBENDEN Gründer signierte manuelle Übergabe. Reist am Haus mit
 * (`Space.founderTransfer`); der Empfänger akzeptiert den `founderId`-Wechsel nur,
 * wenn `old_founder_id` der lokal-vertraute Gründer ist, die Kette aufgeht UND
 * eine gültige Freigabe von uns dranhängt (1617s).
 */
export interface FounderTransfer {
  v: 1;
  space_id: string;
  old_founder_id: string;
  new_founder_id: string;
  transferred_at: number;
  old_founder_identity_public_key_jwk: JsonWebKey;
  old_founder_account_key_jwk: JsonWebKey;
  old_founder_account_key_cert: string;
  account_signature: string;
  /**
   * 1617s: UNSERE Freigabe. Sie entsteht erst, wenn ein Mensch bei uns den
   * Antrag freigegeben hat, und der Server hängt sie beim Ausliefern der Urkunde
   * an. Ohne sie wirkt der Wechsel auf keinem fremden Gerät.
   */
  approval?: FounderTransferApproval;
}

export function founderTransferCanonical(
  t: Pick<FounderTransfer, "space_id" | "old_founder_id" | "new_founder_id" | "transferred_at">,
): string {
  return houseRoles('founderTransferCanonical', { t: T(t) });
}

/**
 * Gründer-Pfad: der aktuelle Gründer (= ich) signiert die Übergabe an
 * `newFounderId`. `allowTouch` wie bei {@link createRoleGrant}. Liefert null, wenn
 * nicht signiert werden kann — der Aufrufer wechselt den Gründer dann NICHT
 * (sonst stünde die Übergabe ohne Nachweis da und Empfänger würden sie verwerfen).
 */
export async function createFounderTransfer(args: {
  spaceId: string;
  newFounderId: string;
  allowTouch?: boolean;
  now?: number;
}): Promise<FounderTransfer | null> {
  return houseRolesAsync('createFounderTransfer', { args: T(args) }, roleRules);
}

/**
 * Empfänger-Prüfung einer Übergabe. VIER Bedingungen, und die vierte ist seit
 * 1617s dazugekommen:
 *
 *  1. `old_founder_id` MUSS der lokal-vertraute aktuelle Gründer sein — sonst
 *     könnte ein Fremder eine Übergabe „von sich" bauen.
 *  2. `new_founder_id` ist das behauptete Ziel.
 *  3. Die Konto-Kette des Abgebenden geht auf.
 *  4. **Eine gültige Freigabe von uns hängt dran** ({@link verifyFounderTransferApproval}).
 *
 * WARUM 4 NÖTIG IST, obwohl 1–3 aussehen wie genug: Sie belegen, dass der
 * Abgebende die Übergabe wirklich unterschrieben hat — nicht, dass er sie
 * unterschreiben DURFTE. `createFounderTransfer` braucht nur seinen eigenen
 * Konto-Schlüssel und keinen Server; er konnte den Wechsel damit auf allen
 * Geräten durchsetzen, auch nach einer ABLEHNUNG durch uns (Befund 1617p). Aras
 * (1617c): „nicht einfach selber machen."
 *
 * Was das für ALTE Urkunden heißt (**S15**): eine Urkunde ohne Freigabe wird
 * verworfen. Gemessen am 09.09.2026 auf dem laufenden Server: **0** Anträge
 * überhaupt, in jedem Status — über diesen Weg kann es also keine geben. Was
 * ich NICHT messen kann, sind Urkunden aus der bis 1617 möglichen direkten
 * Selbst-Übergabe: die lagen P2P auf Geräten. Sie treffen nur ein Gerät, das
 * einen damals vollzogenen Wechsel bis heute nicht kennt.
 */
export async function verifyFounderTransfer(
  transfer: FounderTransfer | null | undefined,
  expected: { spaceId: string; currentFounderId: string; newFounderId: string },
  approvalKeys?: readonly ApprovalPublicKey[],
): Promise<boolean> {
  return houseRolesAsync('verifyFounderTransfer', { transfer: T(transfer), expected: T(expected), approvalKeys: T(approvalKeys) }, roleRules);
}

type RoleMember = { deviceId: string; role?: string; roles?: (string | undefined)[] };

/**
 * 2945: Is `incoming` strictly newer than the hand-over this device already
 * accepted for `spaceId`? No local hand-over (or one for another house, or a
 * malformed one) puts no floor. `transferred_at` sits in the signed string of
 * the old founder, so it cannot be bent without breaking the signature.
 */
export function transferIsNewer(
  incoming: FounderTransfer | null | undefined,
  localTransfer: FounderTransfer | null | undefined,
  spaceId: string,
): boolean {
  return houseRoles('transferIsNewer', { incoming: T(incoming), localTransfer: T(localTransfer), spaceId: T(spaceId) });
}

// ── Hand-over chain (2957) ───────────────────────────────────────────────────

/**
 * 2957: Upper bound of the hand-over chain kept on a house and read from a
 * sync. Every link costs one approval check and one account-key chain check on
 * the receiver, so an incoming chain is capped BEFORE any crypto runs (the
 * newest links are kept — they are the ones a device that fell behind needs).
 */
export const MAX_FOUNDER_TRANSFER_CHAIN = 32;

/**
 * 2957: Adds hand-overs to a house's chain (`Space.founderTransferChain`):
 * only well-formed ones of THIS house, each once (same signed statement + same
 * signature), ordered by `transferred_at` (oldest first), capped to the newest
 * {@link MAX_FOUNDER_TRANSFER_CHAIN}. Pure — it does not verify; callers only
 * append hand-overs they verified (or created) themselves.
 */
export function appendFounderTransferChain(
  chain: unknown,
  links: readonly (FounderTransfer | null | undefined)[],
  spaceId: string,
): FounderTransfer[] {
  const out = houseRoles<FounderTransfer[]>('appendFounderTransferChain', { chain: T(chain), links: T(links), spaceId: T(spaceId) });
  return ownRecords(out, [...listOf(chain), ...links]);
}

/** The newest of the hand-overs this device holds for `spaceId` (the floor). */

/**
 * Entscheidet den zu übernehmenden `founderId`. Lokalen Gründer behalten, AUSSER:
 *  - Erst-Sync (kein lokaler Gründer) → dem eingehenden vertrauen (TOFU, wie beim
 *    Beitritt über die Gründer-Freigabe).
 *  - gültige signierte Übergabe vom lokalen Gründer → wechseln.
 *  - 2957: gültige Übergabe-KETTE ab dem lokalen Gründer → dem letzten
 *    erreichbaren Gründer folgen (ein Gerät, das eine Übergabe verpasst hat,
 *    kann sonst keiner späteren mehr folgen).
 * Sonst: lokalen Gründer BEHALTEN (der eingehende Wechsel wird verworfen).
 *
 * 1617: Hier standen zwei weitere Ausnahmen — die re-derivierte Inaktivitäts-
 * Nachfolge und der Server-Deletion-Erbe. Beide sind ausgebaut. Wer eine davon
 * wieder einbaut, baut damit einen Gründerwechsel OHNE Unterschrift des
 * Abgebenden ein; das ist genau das, was Aras abbestellt hat.
 *
 * 2957 — the chain adds no new kind of trust: every link is checked exactly
 * like the single hand-over (signature of the founder the walk has reached,
 * our approval, strictly newer than what came before). `transfers` returns the
 * links this device should now hold (to store as floor + chain); on a first
 * sync it is the incoming chain when it verifies from its own start up to the
 * founder taken on trust, so the floor against replays exists from the start.
 * `formerFounderIds` are all founders the change passed (to step them down).
 */
export async function resolveIncomingFounderId(args: {
  spaceId: string;
  localFounderId: string | undefined;
  incomingFounderId: string | undefined;
  incomingTransfer?: FounderTransfer | null;
  /** 2957: the sender's hand-over chain (`founderTransferChain` of the sync). */
  incomingChain?: unknown;
  now: number;
  /**
   * Nur für Prüfläufe: gegen welche Freigabe-Schlüssel geprüft wird. In der App
   * ruft niemand mit Argument — dann gilt die ausgelieferte Liste. Ohne diesen
   * Durchreicher ließe sich der Übergabe-Weg gar nicht mehr messen: ein Lauf
   * kennt den privaten Schlüssel des Servers nicht und soll ihn nicht kennen.
   */
  approvalKeys?: readonly ApprovalPublicKey[];
  /**
   * 2945: the hand-over this device accepted LAST for this house
   * (`Space.founderTransfer` of the local state). A transfer is only taken when
   * it is strictly newer — otherwise an ex-founder who still holds the old
   * certificate (A→B, later B→A) could present it again and retake the house:
   * every condition of {@link verifyFounderTransfer} would still hold.
   */
  localTransfer?: FounderTransfer | null;
  /** 2957: the local chain (`Space.founderTransferChain`); its newest link is
   *  part of the floor as well. */
  localChain?: unknown;
}): Promise<{
  founderId: string;
  changed: boolean;
  oldFounderId?: string;
  via: string;
  transfers?: FounderTransfer[];
  formerFounderIds?: string[];
}> {
  const out = await houseRolesAsync<{ founderId: string; changed: boolean; oldFounderId?: string; via: string; transfers?: FounderTransfer[]; formerFounderIds?: string[] }>(
    'resolveIncomingFounderId', { args: T(args) }, roleRules,
  );
  if (out.transfers) out.transfers = ownRecords(out.transfers, [...listOf(args.incomingChain), args.incomingTransfer]);
  return out;
}

// ── Rollen-Autorisierung (Grant regiert; sonst grandfather) ───────────────────

/**
 * Bildet je Geräte-ID den maßgeblichen (neuesten GÜLTIGEN) Grant aus lokalem und
 * eingehendem Stand — beide gegen den bereits aufgelösten `founderId` geprüft.
 * Ein Widerruf/Herabstufung ist ein neuerer Grant und gewinnt über `granted_at`;
 * ein alter, replay-ter Grant verliert. So sind die Rollen vom `member.updatedAt`-
 * LWW ENTKOPPELT (der die Rollen sonst falsch überstimmen könnte).
 *
 * 863f: `knownDelegations` sind die bereits verifizierten Vollmachten des Hauses
 * (aus {@link mergeRoleDelegations}). Sie entscheiden mit, ob ein von einem
 * BEVOLLMÄCHTIGTEN signierter Grant zählt — und sie sind der Grund, warum ein
 * Widerruf auch dann greift, wenn der Sender ihn in seinem Payload verschweigt.
 */
export async function computeBestGrants(
  spaceId: string,
  founderId: string,
  localMembers: { deviceId: string; roleGrant?: RoleGrant }[] | undefined,
  incomingMembers: { deviceId: string; roleGrant?: RoleGrant }[] | undefined,
  knownDelegations?: readonly RoleDelegation[],
  now?: number,
  /** 3005d: roles only the founder may assign (see {@link verifyRoleGrant}). */
  founderOnlyRoles?: readonly string[],
): Promise<Map<string, RoleGrant>> {
  const out = await houseRolesAsync<{ $map: [string, RoleGrant][] }>('computeBestGrants', {
    spaceId: T(spaceId), founderId: T(founderId), localMembers: T(localMembers), incomingMembers: T(incomingMembers),
    knownDelegations: T(knownDelegations), now: T(now), founderOnlyRoles: T(founderOnlyRoles),
  }, roleRules);
  const pool = [...(localMembers ?? []), ...(incomingMembers ?? [])].map((m) => m?.roleGrant);
  return new Map(out.$map.map(([k, g]) => [k, ownRecord(g, pool)]));
}

/**
 * POST-MERGE-Normalisierung der Rollen (läuft NACH `mergeSpaceRoster`). Rollen sind
 * autoritativ, nicht LWW:
 *  - `founderId`-Mitglied → `founder` (verankert, kein Grant).
 *  - alter Gründer bei validem Wechsel → `admin` (Herabstufung, wie die Übergabe).
 *  - Mitglied mit gültigem Grant → dessen Rollen (+ Grant angeheftet).
 *  - sonst GRANDFATHER: lokal bekannte Rollen behalten (ungeprüfte eingehende
 *    Rollen-ÄNDERUNG wird ignoriert), unbekannt → `guest` (fail-closed, keine
 *    Elevation ohne Grant). Ein verirrter `founder` bei einem Nicht-Gründer fällt weg.
 */
export function applyRosterRoles(
  mergedMembers: SpaceMember[],
  args: {
    founderId: string;
    oldFounderId?: string;
    /** 2957: founders a hand-over chain passed in between (step down to admin
     *  unless the current founder signed a role for them since). */
    formerFounderIds?: readonly string[];
    bestGrants: Map<string, RoleGrant>;
    localById: Map<string, SpaceMember>;
  },
): SpaceMember[] {
  // The two maps cross as `{$map: [[key, value], …]}`.
  const out = houseRoles<SpaceMember[]>('applyRosterRoles', {
    members: T(mergedMembers),
    args: T({ ...args, bestGrants: { $map: [...args.bestGrants] }, localById: { $map: [...args.localById] } }),
  });
  const grants = [...args.bestGrants.values()];
  return out.map((m) => (m.roleGrant ? { ...m, roleGrant: ownRecord(m.roleGrant, grants) } : m));
}

/**
 * Empfangsseitige Monotonie des `founderLastSeen`: der SPÄTERE der beiden Stempel
 * gewinnt. Verhindert, dass ein Angreifer den Zeitanker zurückdreht und eine
 * Früh-Nachfolge auslöst; echte Gründer-Heartbeats halten ihn frisch. (Ein
 * Zukunfts-Stempel bliebe „Haus einfrieren" — bewusst offen, siehe Kopf-Doku.)
 */
export function monotonicFounderLastSeen(
  local: string | undefined,
  incoming: string | undefined,
): string | undefined {
  return houseRoles('monotonicFounderLastSeen', { local: T(local), incoming: T(incoming) });
}
