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

import {
  primaryRole,
  memberRoleList,
  type SpaceMember,
} from "@/app/lib/spaces-domain";
import { founderSiblingPersona, localFounderId } from "@/app/lib/founder-signing";

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Toleranz gegen Uhren-Versatz für Zeitstempel aus der ZUKUNFT. Ein signierter
 * `granted_at` lässt sich nicht wie im Roster-Merge kappen (das bräche die
 * Signatur), darum wird ein zu weit vorausdatierter Nachweis VERWORFEN. Ohne die
 * Grenze könnte ein Bevollmächtigter seinen Grant weit in die Zukunft datieren
 * und damit jeden späteren Gründer-Grant per `granted_at`-LWW dauerhaft
 * überstimmen. Ehrliche Geräte liegen im Sekunden-Bereich; ein verstellt-schnelles
 * Gerät heilt sich selbst (der nächste Sync bringt denselben Nachweis erneut,
 * dann liegt er nicht mehr in der Zukunft).
 */
const FUTURE_TOLERANCE_MS = 5 * 60 * 1000;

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
  const capsCsv = [...d.capabilities].sort().join(",");
  return `space-role-delegation|${d.space_id}|${d.delegate_device_id}|${d.founder_id}|${capsCsv}|${d.issued_at}|${d.expires_at}`;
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
  const identity = hausIdentity(args.spaceId);
  const accountKeyJwk = getAccountPublicKeyJwk(identity?.deviceId);
  if (!identity || !accountKeyJwk || !identity.publicKeyJwk || !identity.deviceId) return null;
  if (!args.delegateDeviceId || args.delegateDeviceId === identity.deviceId) return null;
  // 3510aw: on the founder's other device, sign AS the founder device (founder-signing.ts).
  const founderId = localFounderId(args.spaceId) || identity.deviceId;
  const viaSibling = founderId !== identity.deviceId ? founderSiblingPersona(args.spaceId, founderId) : null;
  if (founderId !== identity.deviceId && !viaSibling) return null;
  const cert = viaSibling ? viaSibling.accountKeyCert : await ensureAccountKeyCert({ allowTouch: args.allowTouch ?? false }, identity.deviceId);
  if (!cert) return null;
  const issued_at = typeof args.now === "number" ? args.now : Date.now();
  const ttlDays = args.ttlDays && args.ttlDays > 0 ? args.ttlDays : DELEGATION_TTL_DAYS;
  const capabilities = args.capabilities ? [...args.capabilities] : [CAP_ASSIGN_ROLES];
  const base = {
    space_id: args.spaceId,
    delegate_device_id: args.delegateDeviceId,
    capabilities,
    issued_at,
    expires_at: issued_at + ttlDays * DAY_MS,
    founder_id: founderId,
  };
  const account_signature = await signWithAccountKey(roleDelegationCanonical(base), identity.deviceId);
  if (!account_signature) return null;
  return {
    v: 1,
    ...base,
    founder_identity_public_key_jwk: viaSibling ? viaSibling.identityPublicKeyJwk : identity.publicKeyJwk,
    founder_account_key_jwk: accountKeyJwk,
    founder_account_key_cert: cert,
    account_signature,
  };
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
  const d = delegation;
  if (!d || d.v !== 1) return false;
  if (d.space_id !== expected.spaceId) return false;
  if (d.founder_id !== expected.founderId) return false;
  if (typeof d.delegate_device_id !== "string" || !d.delegate_device_id) return false;
  if (expected.delegateDeviceId && d.delegate_device_id !== expected.delegateDeviceId) return false;
  // Der Gründer bevollmächtigt sich nicht selbst (er darf ohnehin alles).
  if (d.delegate_device_id === d.founder_id) return false;
  if (!Array.isArray(d.capabilities)) return false;
  if (typeof d.issued_at !== "number" || !Number.isFinite(d.issued_at)) return false;
  if (typeof d.expires_at !== "number" || !Number.isFinite(d.expires_at)) return false;
  return verifyStoredAccountKeyChain({
    senderDeviceId: d.founder_id,
    identityPublicKeyJwk: d.founder_identity_public_key_jwk,
    accountKeyJwk: d.founder_account_key_jwk,
    accountKeyCert: d.founder_account_key_cert,
    payload: roleDelegationCanonical(d),
    accountSignature: d.account_signature,
  });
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
  return delegationCapsAt(delegations, delegateDeviceId, at).includes(capability);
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
  let best: RoleDelegation | null = null;
  for (const d of delegations) {
    if (d.delegate_device_id !== delegateDeviceId) continue;
    if (d.issued_at > at) continue; // zu diesem Zeitpunkt noch nicht ausgestellt
    if (!best || d.issued_at > best.issued_at) best = d;
  }
  if (!best) return [];
  if (at >= best.expires_at) return [];              // abgelaufen
  if (!Array.isArray(best.capabilities)) return [];
  return [...best.capabilities];                     // leer = widerrufen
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
  // SCHRITT 1 — ohne Krypto: pro Bevollmächtigtem den neuesten wohlgeformten
  // Kandidaten wählen und die Menge DECKELN. Der Deckel muss VOR der
  // Verifikation greifen: sonst erzwänge ein Payload mit 100.000 erfundenen
  // `delegate_device_id`s ebenso viele volle Konto-Schlüssel-Ketten-Prüfungen auf
  // dem Haupt-Thread (die ersten Kettenglieder sind mit öffentlich mitreisendem
  // Gründer-Material billig zu bestehen) — die App fröre ein.
  const candidates = new Map<string, RoleDelegation>();
  const collect = (raw: unknown) => {
    if (!Array.isArray(raw)) return;
    for (const item of raw) {
      const d = item as RoleDelegation;
      if (!d || typeof d !== "object") continue;
      if (typeof d.delegate_device_id !== "string" || !d.delegate_device_id) continue;
      if (typeof d.issued_at !== "number" || !Number.isFinite(d.issued_at)) continue;
      const prev = candidates.get(d.delegate_device_id);
      if (!prev || d.issued_at > prev.issued_at) candidates.set(d.delegate_device_id, d);
    }
  };
  collect(local);
  // 3510ce: what we already keep (same delegate, same issue time) is not new.
  const kept = new Set(Array.isArray(local)
    ? (local as RoleDelegation[]).filter((d) => d && typeof d === "object").map((d) => `${d.delegate_device_id}|${d.issued_at}`)
    : []);
  collect(incoming);
  // Beim Deckeln WIDERRUFE bevorzugt behalten (leere Capabilities): ginge ein
  // Widerruf durch Verdrängung verloren, könnte die am Grant mitreisende
  // Inline-Vollmacht wieder greifen — der Entzug verpuffte. Sonst: neueste zuerst.
  const capped = [...candidates.values()]
    .sort((a, b) => {
      const aRev = Array.isArray(a.capabilities) && a.capabilities.length === 0 ? 0 : 1;
      const bRev = Array.isArray(b.capabilities) && b.capabilities.length === 0 ? 0 : 1;
      if (aRev !== bRev) return aRev - bRev;
      return b.issued_at - a.issued_at;
    })
    .slice(0, MAX_ROLE_DELEGATIONS);

  // SCHRITT 2 — jetzt erst die (gedeckelte) Menge kryptografisch prüfen.
  const verified: RoleDelegation[] = [];
  for (const d of capped) {
    // 3510ce: a NEW delegation signed with a retired account key is refused; a
    // withdrawal (empty capabilities) still counts — a retired key can only
    // take rights back that way, never hand any out.
    const isNew = !kept.has(`${d.delegate_device_id}|${d.issued_at}`);
    const withdrawal = Array.isArray(d.capabilities) && d.capabilities.length === 0;
    if (isNew && !withdrawal && await signedWithRetiredKey(d)) continue;
    if (await verifyRoleDelegation(d, { spaceId, founderId })) verified.push(d);
  }
  return verified.sort((a, b) => b.issued_at - a.issued_at);
}

/**
 * Eingebaute Rollen-Namen. Eine Custom-Rolle darf sie NICHT bespielen — sonst
 * könnte eine Rolle namens `guest` (die Fail-Closed-Standardrolle, die JEDES
 * unbekannte Mitglied trägt) jedem Beliebigen Rechte verleihen.
 */
const BUILTIN_ROLE_NAMES = new Set(["founder", "admin", "guest"]);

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
  const safeRoles = (args.customRoles ?? []).filter(
    (cr) => typeof cr?.name === "string" && !BUILTIN_ROLE_NAMES.has(cr.name as string),
  );
  const out: string[] = [];
  for (const m of args.members ?? []) {
    if (!m?.deviceId || m.deviceId === args.founderId) continue;
    const roles = [m.role, ...(m.roles ?? [])].filter((r): r is string => !!r);
    // `admin` ist nachweis-geschützt (863) — der klassische „zweite Hand"-Fall.
    if (roles.includes("admin") || roles.includes("founder")) { out.push(m.deviceId); continue; }
    const viaCustom = roles.some((r) =>
      safeRoles.some((cr) => cr.name === r && cr.permissions?.manageRoles === true));
    if (viaCustom) out.push(m.deviceId);
  }
  return [...new Set(out)].sort();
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
  const { delegations, now } = args;
  // Soll-Satz je Gerät (Vereinigung beider Kreise), stabil sortiert.
  const desired = new Map<string, Set<string>>();
  const want = (ids: readonly string[] | undefined, cap: string) => {
    for (const id of ids ?? []) {
      if (!id) continue;
      (desired.get(id) ?? desired.set(id, new Set()).get(id)!).add(cap);
    }
  };
  want(args.entitledDeviceIds, CAP_ASSIGN_ROLES);
  want(args.roomRightsDeviceIds, CAP_ASSIGN_ROOM_RIGHTS);

  const same = (a: readonly string[], b: readonly string[]) =>
    a.length === b.length && [...a].sort().join(",") === [...b].sort().join(",");

  const issue: string[] = [];
  const capabilities: Record<string, string[]> = {};
  for (const [id, caps] of desired) {
    const wanted = [...caps].sort();
    capabilities[id] = wanted;
    const current = delegationCapsAt(delegations, id, now);
    // Satz weicht ab (neu, erweitert oder verkleinert) → neu ausstellen.
    if (!same(current, wanted)) { issue.push(id); continue; }
    // Läuft sie bald ab? Dann jetzt erneuern (die neueste zählt).
    let newest: RoleDelegation | null = null;
    for (const d of delegations) {
      if (d.delegate_device_id !== id) continue;
      if (!newest || d.issued_at > newest.issued_at) newest = d;
    }
    if (newest && newest.expires_at - now <= DELEGATION_RENEW_BEFORE_MS) issue.push(id);
  }
  const revoke: string[] = [];
  const seen = new Set<string>();
  for (const d of delegations) {
    const id = d.delegate_device_id;
    if (seen.has(id) || desired.has(id)) continue;
    seen.add(id);
    if (delegationCapsAt(delegations, id, now).length > 0) revoke.push(id);
  }
  return { issue: issue.sort(), revoke: revoke.sort(), capabilities };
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
  const rolesCsv = [...g.roles].sort().join(",");
  if (g.issuer_id) {
    return `space-role-grant-d|${g.space_id}|${g.target_device_id}|${g.founder_id}|${g.issuer_id}|${rolesCsv}|${g.granted_at}`;
  }
  return `space-role-grant|${g.space_id}|${g.target_device_id}|${g.founder_id}|${rolesCsv}|${g.granted_at}`;
}

/** Rollen für einen Grant säubern: entdoppeln, Leeres + `founder` raus (nie granted). */
function sanitizeGrantRoles(roles: readonly (string | undefined)[] | undefined): string[] {
  const out = [...new Set((roles ?? []).filter((r): r is string => !!r && r !== "founder"))];
  return out;
}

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
  const identity = hausIdentity(args.spaceId);
  const accountKeyJwk = getAccountPublicKeyJwk(identity?.deviceId);
  if (!identity || !accountKeyJwk || !identity.publicKeyJwk || !identity.deviceId) return null;
  const del = args.delegation ?? null;
  // Eine mitgegebene Vollmacht muss auf MICH lauten — sonst signiere ich einen
  // Grant, den ohnehin jeder Empfänger verwirft.
  if (del && del.delegate_device_id !== identity.deviceId) return null;
  // 3510aw: without a delegation I sign as the founder — on the founder's
  // other device AS the founder device (founder-signing.ts).
  const founderId = del ? del.founder_id : (localFounderId(args.spaceId) || identity.deviceId);
  const viaSibling = !del && founderId !== identity.deviceId ? founderSiblingPersona(args.spaceId, founderId) : null;
  if (!del && founderId !== identity.deviceId && !viaSibling) return null;
  const cert = viaSibling ? viaSibling.accountKeyCert : await ensureAccountKeyCert({ allowTouch: args.allowTouch ?? false }, identity.deviceId);
  if (!cert) return null;
  const granted_at = typeof args.now === "number" ? args.now : Date.now();
  const roles = sanitizeGrantRoles(args.roles);
  const base = {
    space_id: args.spaceId,
    target_device_id: args.targetDeviceId,
    roles,
    granted_at,
    founder_id: founderId,
    ...(del ? { issuer_id: identity.deviceId } : {}),
  };
  const account_signature = await signWithAccountKey(roleGrantCanonical(base), identity.deviceId);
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
 * 3005d: do these grant roles include a role that carries a founder-only right?
 * Such an assignment needs the founder's signature ({@link verifyRoleGrant}).
 */
export function roleGrantCarriesFounderOnly(
  roles: readonly unknown[] | undefined,
  founderOnlyRoles: readonly string[] | undefined,
): boolean {
  if (!Array.isArray(roles) || !founderOnlyRoles?.length) return false;
  return roles.some((r) => typeof r === "string" && founderOnlyRoles.includes(r));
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
 * `founder` kommt über keinen der Pfade in die Rollen (siehe `sanitizeGrantRoles`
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
  if (!grant || grant.v !== 1) return false;
  if (grant.space_id !== expected.spaceId) return false;
  if (grant.founder_id !== expected.founderId) return false;
  if (expected.targetDeviceId && grant.target_device_id !== expected.targetDeviceId) return false;
  if (typeof grant.target_device_id !== "string" || !grant.target_device_id) return false;
  if (!Array.isArray(grant.roles)) return false;
  if (typeof grant.granted_at !== "number" || !Number.isFinite(grant.granted_at)) return false;
  // Zukunfts-Grenze (siehe FUTURE_TOLERANCE_MS): ein vorausdatierter Nachweis
  // dürfte sonst jeden späteren echten Grant per LWW überstimmen.
  const now = typeof expected.now === "number" ? expected.now : Date.now();
  if (grant.granted_at > now + FUTURE_TOLERANCE_MS) return false;

  // Wer hat unterschrieben — der Gründer selbst oder ein Bevollmächtigter?
  const issuerId = typeof grant.issuer_id === "string" && grant.issuer_id ? grant.issuer_id : null;
  if (issuerId) {
    // Der Gründer signiert nie über den Vollmacht-Pfad (er braucht keine).
    if (issuerId === grant.founder_id) return false;
    // (b) Die selbst-tragende Vollmacht muss vom erwarteten Gründer kommen und
    //     auf genau diesen Unterzeichner lauten.
    const inline = grant.delegation;
    if (!(await verifyRoleDelegation(inline, {
      spaceId: expected.spaceId,
      founderId: expected.founderId,
      delegateDeviceId: issuerId,
    }))) {
      return false;
    }
    // (c) Vollmacht-Lage ZUM Ausstell-Zeitpunkt: die separat bekannten
    //     Vollmachten kommen mit hinein, damit ein Widerruf greift, auch wenn der
    //     Sender ihn aus seinem Payload weggelassen hat.
    const pool: RoleDelegation[] = [inline as RoleDelegation, ...(expected.knownDelegations ?? [])];
    if (!delegationAllowsAt(pool, issuerId, grant.granted_at)) return false;
    // (d) Bei einem NEU eingehenden Nachweis zusätzlich: die Vollmacht muss auch
    //     JETZT noch wirksam sein — sonst wären Widerruf und Ablauf per
    //     Rückdatierung von `granted_at` aushebelbar (siehe `grandfathered`).
    if (!expected.grandfathered && !delegationAllowsAt(pool, issuerId, now)) return false;
    // (e) 3005d: a delegate cannot put anyone (himself included) into a role
    //     that carries a founder-only right — otherwise he lands on the
    //     founder-published `__moderate__` list or moderates the Wünsche.
    if (!expected.grandfathered && roleGrantCarriesFounderOnly(grant.roles, expected.founderOnlyRoles)) return false;
  }

  // (a) Krypto-Kette gegen den tatsächlichen Unterzeichner.
  return verifyStoredAccountKeyChain({
    senderDeviceId: issuerId ?? grant.founder_id,
    identityPublicKeyJwk: grant.founder_identity_public_key_jwk,
    accountKeyJwk: grant.founder_account_key_jwk,
    accountKeyCert: grant.founder_account_key_cert,
    payload: roleGrantCanonical(grant),
    accountSignature: grant.account_signature,
  });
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
  return `space-founder-transfer|${t.space_id}|${t.old_founder_id}|${t.new_founder_id}|${t.transferred_at}`;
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
  const identity = hausIdentity(args.spaceId);
  const accountKeyJwk = getAccountPublicKeyJwk(identity?.deviceId);
  if (!identity || !accountKeyJwk || !identity.publicKeyJwk || !identity.deviceId) return null;
  // 3510bh: on the founder's other device the hand-over is signed AS the
  // founding device (founder-signing.ts) — the seat moves inside the account.
  const oldFounderId = localFounderId(args.spaceId) || identity.deviceId;
  const viaSibling = oldFounderId !== identity.deviceId ? founderSiblingPersona(args.spaceId, oldFounderId) : null;
  if (oldFounderId !== identity.deviceId && !viaSibling) return null;
  const cert = viaSibling ? viaSibling.accountKeyCert : await ensureAccountKeyCert({ allowTouch: args.allowTouch ?? false }, identity.deviceId);
  if (!cert) return null;
  const transferred_at = typeof args.now === "number" ? args.now : Date.now();
  const base = {
    space_id: args.spaceId,
    old_founder_id: oldFounderId,
    new_founder_id: args.newFounderId,
    transferred_at,
  };
  const account_signature = await signWithAccountKey(founderTransferCanonical(base), identity.deviceId);
  if (!account_signature) return null;
  return {
    v: 1,
    ...base,
    old_founder_identity_public_key_jwk: viaSibling ? viaSibling.identityPublicKeyJwk : identity.publicKeyJwk,
    old_founder_account_key_jwk: accountKeyJwk,
    old_founder_account_key_cert: cert,
    account_signature,
  };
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
  if (!transfer || transfer.v !== 1) return false;
  if (transfer.space_id !== expected.spaceId) return false;
  if (transfer.old_founder_id !== expected.currentFounderId) return false;
  if (transfer.new_founder_id !== expected.newFounderId) return false;
  if (typeof transfer.transferred_at !== "number" || !Number.isFinite(transfer.transferred_at)) return false;
  // Die Freigabe ZUERST: sie ist billig (eine Signatur gegen eine kurze Liste)
  // und sie ist die Bedingung, die der Abgebende nicht selbst herstellen kann.
  if (!(await verifyFounderTransferApproval(transfer.approval, transfer, approvalKeys))) return false;
  return verifyStoredAccountKeyChain({
    senderDeviceId: transfer.old_founder_id,
    identityPublicKeyJwk: transfer.old_founder_identity_public_key_jwk,
    accountKeyJwk: transfer.old_founder_account_key_jwk,
    accountKeyCert: transfer.old_founder_account_key_cert,
    payload: founderTransferCanonical(transfer),
    accountSignature: transfer.account_signature,
  });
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
  if (!incoming) return true; // nothing to compare — the verification decides
  if (!localTransfer || localTransfer.space_id !== spaceId) return true;
  const floor = localTransfer.transferred_at;
  if (typeof floor !== "number" || !Number.isFinite(floor)) return true;
  return typeof incoming.transferred_at === "number" && incoming.transferred_at > floor;
}

// ── Hand-over chain (2957) ───────────────────────────────────────────────────

/**
 * 2957: Upper bound of the hand-over chain kept on a house and read from a
 * sync. Every link costs one approval check and one account-key chain check on
 * the receiver, so an incoming chain is capped BEFORE any crypto runs (the
 * newest links are kept — they are the ones a device that fell behind needs).
 */
export const MAX_FOUNDER_TRANSFER_CHAIN = 32;

function isWellFormedTransfer(t: unknown, spaceId: string): t is FounderTransfer {
  const x = t as FounderTransfer | null;
  return !!x && typeof x === "object" && x.v === 1
    && x.space_id === spaceId
    && typeof x.old_founder_id === "string" && !!x.old_founder_id
    && typeof x.new_founder_id === "string" && !!x.new_founder_id
    && typeof x.transferred_at === "number" && Number.isFinite(x.transferred_at)
    && typeof x.account_signature === "string" && !!x.account_signature;
}

function transferChainKey(t: FounderTransfer): string {
  return `${founderTransferCanonical(t)}|${t.account_signature}`;
}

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
  const seen = new Set<string>();
  const out: FounderTransfer[] = [];
  const add = (t: unknown) => {
    if (!isWellFormedTransfer(t, spaceId)) return;
    const k = transferChainKey(t);
    if (seen.has(k)) return;
    seen.add(k);
    out.push(t);
  };
  if (Array.isArray(chain)) for (const t of chain) add(t);
  for (const t of links) add(t);
  // Stable sort: equal stamps keep their insertion order.
  out.sort((a, b) => a.transferred_at - b.transferred_at);
  return out.slice(-MAX_FOUNDER_TRANSFER_CHAIN);
}

/**
 * 2957: Walks a hand-over chain from `startFounderId`. Each taken link must
 *  (1) be strictly newer than the previously taken one (and than `floor`, the
 *      hand-over this device accepted last — {@link transferIsNewer}),
 *  (2) start at the founder the walk has reached (`old_founder_id`), and
 *  (3) pass {@link verifyFounderTransfer} against exactly that founder.
 * Links at or before the floor, and links before the walk found its first
 * step, are history and skipped. Once the walk has started, a link that breaks
 * the chain (other old founder) or fails the verification ENDS it — the result
 * is the last founder reached with verified links only.
 */
async function walkFounderTransferChain(args: {
  spaceId: string;
  startFounderId: string;
  links: readonly FounderTransfer[];
  floor?: FounderTransfer | null;
  approvalKeys?: readonly ApprovalPublicKey[];
}): Promise<{ founderId: string; taken: FounderTransfer[] }> {
  let cur = args.startFounderId;
  let last: FounderTransfer | null | undefined = args.floor;
  const taken: FounderTransfer[] = [];
  for (const link of args.links) {
    if (!transferIsNewer(link, last, args.spaceId)) continue;
    if (link.old_founder_id !== cur) {
      if (taken.length) break;   // broken chain
      continue;                  // history before the walk's start
    }
    const ok = await verifyFounderTransfer(link, {
      spaceId: args.spaceId,
      currentFounderId: cur,
      newFounderId: link.new_founder_id,
    }, args.approvalKeys);
    if (!ok) break;
    taken.push(link);
    cur = link.new_founder_id;
    last = link;
  }
  return { founderId: cur, taken };
}

/** The newest of the hand-overs this device holds for `spaceId` (the floor). */
function newestLocalTransfer(
  spaceId: string,
  localTransfer: FounderTransfer | null | undefined,
  localChain: unknown,
): FounderTransfer | null {
  let best: FounderTransfer | null = isWellFormedTransfer(localTransfer, spaceId) ? localTransfer : null;
  if (Array.isArray(localChain)) {
    for (const t of localChain) {
      if (!isWellFormedTransfer(t, spaceId)) continue;
      if (!best || t.transferred_at > best.transferred_at) best = t;
    }
  }
  return best;
}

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
  const local = args.localFounderId;
  const incoming = args.incomingFounderId;
  // Cap BEFORE any crypto (newest links), then de-duplicate and order.
  const rawChain = Array.isArray(args.incomingChain)
    ? args.incomingChain.slice(-MAX_FOUNDER_TRANSFER_CHAIN)
    : [];
  const chain = appendFounderTransferChain(rawChain, [args.incomingTransfer], args.spaceId);
  if (!local) {
    if (incoming && chain.length) {
      const walked = await walkFounderTransferChain({
        spaceId: args.spaceId,
        startFounderId: chain[0].old_founder_id,
        links: chain,
        approvalKeys: args.approvalKeys,
      });
      if (walked.taken.length && walked.founderId === incoming) {
        return { founderId: incoming, changed: true, via: "first-sync", transfers: walked.taken };
      }
    }
    return { founderId: incoming ?? "", changed: !!incoming, via: "first-sync" };
  }
  if (!incoming || incoming === local) return { founderId: local, changed: false, via: "unchanged" };
  const floor = newestLocalTransfer(args.spaceId, args.localTransfer, args.localChain);
  if (chain.length) {
    const walked = await walkFounderTransferChain({
      spaceId: args.spaceId,
      startFounderId: local,
      links: chain,
      floor,
      approvalKeys: args.approvalKeys,
    });
    if (walked.taken.length && walked.founderId !== local) {
      const former = [local, ...walked.taken.slice(1).map((t) => t.old_founder_id)]
        .filter((id) => id !== walked.founderId);
      return {
        founderId: walked.founderId,
        changed: true,
        oldFounderId: local,
        via: "transfer",
        transfers: walked.taken,
        formerFounderIds: [...new Set(former)],
      };
    }
  }
  // Single hand-over (the path before 2957, also for senders without a chain).
  if (!transferIsNewer(args.incomingTransfer, floor, args.spaceId)) {
    return { founderId: local, changed: false, via: "rejected" };
  }
  if (
    args.incomingTransfer &&
    (await verifyFounderTransfer(args.incomingTransfer, {
      spaceId: args.spaceId,
      currentFounderId: local,
      newFounderId: incoming,
    }, args.approvalKeys))
  ) {
    return {
      founderId: incoming,
      changed: true,
      oldFounderId: local,
      via: "transfer",
      transfers: [args.incomingTransfer],
      formerFounderIds: [local],
    };
  }
  return { founderId: local, changed: false, via: "rejected" };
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
  const best = new Map<string, RoleGrant>();
  const at = typeof now === "number" ? now : Date.now();
  const consider = async (deviceId: string, grant: RoleGrant | undefined, grandfathered: boolean) => {
    if (!grant) return;
    const cur = best.get(deviceId);
    // Nur prüfen, was überhaupt gewinnen kann (spart Krypto bei Wiederholungen).
    if (cur && !(typeof grant.granted_at === "number" && grant.granted_at > cur.granted_at)) return;
    // 3510ce: an INCOMING grant signed with a retired account key is not taken
    // (the removed device holds that key); a kept local one stays — no member
    // loses a role it held.
    if (!grandfathered && await signedWithRetiredKey(grant)) return;
    if (!(await verifyRoleGrant(grant, {
      spaceId, founderId, targetDeviceId: deviceId, knownDelegations, now: at, grandfathered, founderOnlyRoles,
    }))) return;
    best.set(deviceId, grant);
  };
  // LOKAL gespeicherte Nachweise genießen Bestandsschutz (wir haben sie
  // seinerzeit unter einer damals gültigen Vollmacht übernommen) — EINGEHENDE
  // müssen zusätzlich zur JETZIGEN Vollmacht-Lage passen, sonst wären Widerruf
  // und Ablauf per Rückdatierung wirkungslos.
  for (const m of localMembers ?? []) await consider(m.deviceId, m.roleGrant, true);
  for (const m of incomingMembers ?? []) await consider(m.deviceId, m.roleGrant, false);
  return best;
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
  const { founderId, oldFounderId, bestGrants, localById } = args;
  // 2957: founders a chain passed in between. They were stepped down to admin
  // on every device that followed each hand-over — unless the current founder
  // has signed a role for them since (a grant verified against the current
  // founder is newer than that step-down, so it rules).
  const between = new Set<string>(args.formerFounderIds ?? []);
  return mergedMembers.map((m) => {
    if (m.deviceId === founderId) {
      return { ...m, role: "founder" as SpaceMember["role"], roles: ["founder"], roleGrant: undefined };
    }
    if ((oldFounderId && m.deviceId === oldFounderId) || (between.has(m.deviceId) && !bestGrants.has(m.deviceId))) {
      // Herabstufung des abgelösten Gründers — an den validierten Wechsel gekoppelt.
      return { ...m, role: "admin" as SpaceMember["role"], roles: ["admin"], roleGrant: undefined };
    }
    const grant = bestGrants.get(m.deviceId);
    if (grant) {
      const roles = sanitizeGrantRoles(grant.roles);
      const eff = roles.length ? roles : ["guest"];
      return { ...m, role: primaryRole(eff) as SpaceMember["role"], roles: eff, roleGrant: grant };
    }
    // Grandfather: den lokal bekannten Rollen-Stand behalten (ungeprüfte Änderung ignorieren).
    const local = localById.get(m.deviceId);
    const localRoles = local ? memberRoleList(local).filter((r) => r !== "founder") : [];
    const eff = localRoles.length ? localRoles : ["guest"];
    return { ...m, role: primaryRole(eff) as SpaceMember["role"], roles: eff, roleGrant: undefined };
  });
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
  if (!incoming) return local;
  if (!local) return incoming;
  const ti = Date.parse(incoming);
  const tl = Date.parse(local);
  if (!Number.isFinite(ti)) return local;
  if (!Number.isFinite(tl)) return incoming;
  return ti >= tl ? incoming : local;
}
