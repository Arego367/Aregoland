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
 * NACHFOLGE (Aras-Vorgabe: bleibt erhalten und muss weiter greifen): Bei der
 * Auto-Nachfolge (Gründer lange offline) signiert der ERBE mit seinem EIGENEN
 * Schlüssel — der Gründer ist ja weg. „Nur der Gründer signiert Gründer-Wechsel"
 * würde die Nachfolge also brechen. Stattdessen RE-DERIVIERT der Empfänger die
 * Berechtigung deterministisch aus dem lokalen Stand ({@link isLegitimateSuccessionA},
 * Spiegel des Nachfolge-Ticks in `SpacesScreen`) — wie es der Server-Deletion-Pfad
 * (System B) mit `getCurrentHeirAtIndex` schon tut. Der `founderLastSeen`-Zeitanker
 * wird empfangsseitig MONOTON (max) gehalten (`monotonicFounderLastSeen`): so kann
 * ein Angreifer ihn nicht zurückdrehen und keine Früh-Nachfolge auslösen.
 *
 * ABGRENZUNG (bewusst NICHT hier, Folge-Themen): Der `founderLastSeen`-Heartbeat
 * ist nicht selbst signiert (Rest-DoS „Haus einfrieren" durch einen Zukunfts-Stempel
 * — Verfügbarkeit, nicht Integrität); die REIHENFOLGE in `heirOrder` ist nicht
 * signiert (nur Admins sind überhaupt wählbar, da Admin-Rollen grant-geprüft sind);
 * `space-room-rights-sync` bleibt unsigniert.
 */

import { verifyAccountKeyChain, ensureAccountKeyCert } from "@/app/lib/account-key-cert";
import { getAccountPublicKeyJwk, signWithAccountKey } from "@/app/lib/account-key";
import { loadIdentity } from "@/app/auth/identity";
import { getCurrentHeirAtIndex } from "@/app/lib/space-heirs";
import {
  DEFAULT_INACTIVITY_SUCCESSION_DAYS,
  SUCCESSION_HEIR_STAGGER_DAYS,
  primaryRole,
  memberRoleList,
  type SpaceMember,
} from "@/app/lib/spaces-domain";

const DAY_MS = 24 * 60 * 60 * 1000;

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
  founder_id: string;
  founder_identity_public_key_jwk: JsonWebKey;
  founder_account_key_jwk: JsonWebKey;
  founder_account_key_cert: string;
  account_signature: string;
}

/**
 * Kanonischer Signier-String eines Rollen-Grants (an EINER Stelle definiert). Der
 * `founder_id` steht mit drin, damit die Signatur an genau diesen Gründer bindet;
 * `rolesCsv` = Rollen sortiert, damit die Array-Reihenfolge nichts ändert.
 */
export function roleGrantCanonical(
  g: Pick<RoleGrant, "space_id" | "target_device_id" | "roles" | "granted_at" | "founder_id">,
): string {
  const rolesCsv = [...g.roles].sort().join(",");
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
}): Promise<RoleGrant | null> {
  const identity = loadIdentity();
  const accountKeyJwk = getAccountPublicKeyJwk();
  if (!identity || !accountKeyJwk || !identity.publicKeyJwk || !identity.deviceId) return null;
  const cert = await ensureAccountKeyCert({ allowTouch: args.allowTouch ?? false });
  if (!cert) return null;
  const granted_at = typeof args.now === "number" ? args.now : Date.now();
  const roles = sanitizeGrantRoles(args.roles);
  const base = {
    space_id: args.spaceId,
    target_device_id: args.targetDeviceId,
    roles,
    granted_at,
    founder_id: identity.deviceId,
  };
  const account_signature = await signWithAccountKey(roleGrantCanonical(base));
  if (!account_signature) return null;
  return {
    v: 1,
    ...base,
    founder_identity_public_key_jwk: identity.publicKeyJwk,
    founder_account_key_jwk: accountKeyJwk,
    founder_account_key_cert: cert,
    account_signature,
  };
}

/**
 * Empfänger-Prüfung eines Rollen-Grants gegen den ERWARTETEN (lokal-vertrauten)
 * Gründer und das erwartete Ziel-Gerät. Prüft Form + die volle Konto-Schlüssel-
 * Kette (Geräte-ID hasht zum Schlüssel, Schlüssel beglaubigt Konto-Schlüssel,
 * Konto-Schlüssel signiert den Canonical). Kein Ablauf — ein Widerruf/Herabstufung
 * ist ein neuerer Grant (jüngeres `granted_at` gewinnt, siehe {@link computeBestGrants}).
 */
export async function verifyRoleGrant(
  grant: RoleGrant | null | undefined,
  expected: { spaceId: string; founderId: string; targetDeviceId?: string },
): Promise<boolean> {
  if (!grant || grant.v !== 1) return false;
  if (grant.space_id !== expected.spaceId) return false;
  if (grant.founder_id !== expected.founderId) return false;
  if (expected.targetDeviceId && grant.target_device_id !== expected.targetDeviceId) return false;
  if (typeof grant.target_device_id !== "string" || !grant.target_device_id) return false;
  if (!Array.isArray(grant.roles)) return false;
  if (typeof grant.granted_at !== "number" || !Number.isFinite(grant.granted_at)) return false;
  return verifyAccountKeyChain({
    senderDeviceId: grant.founder_id,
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
 * wenn `old_founder_id` der lokal-vertraute Gründer ist UND die Kette aufgeht.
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
  const identity = loadIdentity();
  const accountKeyJwk = getAccountPublicKeyJwk();
  if (!identity || !accountKeyJwk || !identity.publicKeyJwk || !identity.deviceId) return null;
  const cert = await ensureAccountKeyCert({ allowTouch: args.allowTouch ?? false });
  if (!cert) return null;
  const transferred_at = typeof args.now === "number" ? args.now : Date.now();
  const base = {
    space_id: args.spaceId,
    old_founder_id: identity.deviceId,
    new_founder_id: args.newFounderId,
    transferred_at,
  };
  const account_signature = await signWithAccountKey(founderTransferCanonical(base));
  if (!account_signature) return null;
  return {
    v: 1,
    ...base,
    old_founder_identity_public_key_jwk: identity.publicKeyJwk,
    old_founder_account_key_jwk: accountKeyJwk,
    old_founder_account_key_cert: cert,
    account_signature,
  };
}

/**
 * Empfänger-Prüfung einer Übergabe: `old_founder_id` MUSS der lokal-vertraute
 * aktuelle Gründer sein (sonst könnte ein Fremder eine Übergabe „von sich" bauen),
 * `new_founder_id` das behauptete Ziel, und die Konto-Kette muss aufgehen.
 */
export async function verifyFounderTransfer(
  transfer: FounderTransfer | null | undefined,
  expected: { spaceId: string; currentFounderId: string; newFounderId: string },
): Promise<boolean> {
  if (!transfer || transfer.v !== 1) return false;
  if (transfer.space_id !== expected.spaceId) return false;
  if (transfer.old_founder_id !== expected.currentFounderId) return false;
  if (transfer.new_founder_id !== expected.newFounderId) return false;
  if (typeof transfer.transferred_at !== "number" || !Number.isFinite(transfer.transferred_at)) return false;
  return verifyAccountKeyChain({
    senderDeviceId: transfer.old_founder_id,
    identityPublicKeyJwk: transfer.old_founder_identity_public_key_jwk,
    accountKeyJwk: transfer.old_founder_account_key_jwk,
    accountKeyCert: transfer.old_founder_account_key_cert,
    payload: founderTransferCanonical(transfer),
    accountSignature: transfer.account_signature,
  });
}

// ── Nachfolge-Re-Derivation (System A, Inaktivität) ───────────────────────────

type RoleMember = { deviceId: string; role?: string; roles?: (string | undefined)[] };

/**
 * Re-Derivation der Inaktivitäts-Nachfolge (System A) — EXAKTER Spiegel des
 * Nachfolge-Ticks in `SpacesScreen` (`heirOrder` gefiltert auf aktuelle Admins,
 * Staffelung `days + k*SUCCESSION_HEIR_STAGGER_DAYS`). Der Empfänger akzeptiert
 * einen `founderId`-Wechsel auf `newFounderId` nur, wenn dieser genau der Erbe an
 * seiner Staffel-Position wäre und die (lokal-monotone) Gründer-Inaktivität die
 * Schwelle reißt. `founderLastSeen` fehlt → false (fail-closed: ohne Zeitanker
 * keine Nachfolge). Die Admin-Rollen sind grant-geprüft, also kann sich kein
 * Nicht-Admin über einen gefälschten `heirOrder` einschleusen.
 */
export function isLegitimateSuccessionA(args: {
  localMembers: RoleMember[];
  heirOrder: string[] | undefined;
  localFounderId: string;
  founderLastSeen: string | undefined;
  inactivityDays: number | undefined;
  newFounderId: string;
  now: number;
}): boolean {
  const { localMembers, heirOrder, localFounderId, founderLastSeen, newFounderId, now } = args;
  if (!newFounderId || newFounderId === localFounderId) return false;
  const order = heirOrder ?? [];
  if (!founderLastSeen || order.length === 0) return false;
  const lastTs = Date.parse(founderLastSeen);
  if (!Number.isFinite(lastTs)) return false;
  const ageMs = now - lastTs;
  const days = args.inactivityDays ?? DEFAULT_INACTIVITY_SUCCESSION_DAYS;
  if (ageMs < days * DAY_MS) return false;
  const adminIds = new Set(localMembers.filter((m) => m.role === "admin").map((m) => m.deviceId));
  const adminHeirs = order.filter((id) => adminIds.has(id));
  const k = adminHeirs.indexOf(newFounderId);
  if (k < 0) return false;
  return ageMs >= (days + k * SUCCESSION_HEIR_STAGGER_DAYS) * DAY_MS;
}

/**
 * Entscheidet den zu übernehmenden `founderId`. Lokalen Gründer behalten, AUSSER:
 *  - Erst-Sync (kein lokaler Gründer) → dem eingehenden vertrauen (TOFU, wie beim
 *    Beitritt über die Gründer-Freigabe).
 *  - gültige signierte Übergabe vom lokalen Gründer → wechseln.
 *  - re-derivierte Inaktivitäts-Nachfolge (System A) → wechseln.
 *  - Server-Deletion-Nachfolge (System B): lokaler `founderDeletion`-Stand + der
 *    erwartete Erbe (`getCurrentHeirAtIndex`) — spiegelt den `space_heir_accepted`-
 *    Guard, damit ein bereits server-bestätigter Wechsel auch über den Voll-Sync
 *    an Dritt-Geräte propagiert.
 * Sonst: lokalen Gründer BEHALTEN (der eingehende Wechsel wird verworfen).
 */
export async function resolveIncomingFounderId(args: {
  spaceId: string;
  localFounderId: string | undefined;
  incomingFounderId: string | undefined;
  incomingTransfer?: FounderTransfer | null;
  localMembers: RoleMember[];
  heirOrder: string[] | undefined;
  founderLastSeen: string | undefined;
  inactivityDays: number | undefined;
  founderDeletion?: { oldFounderId: string; currentHeirIndex: number } | null;
  now: number;
}): Promise<{ founderId: string; changed: boolean; oldFounderId?: string; via: string }> {
  const local = args.localFounderId;
  const incoming = args.incomingFounderId;
  if (!local) return { founderId: incoming ?? "", changed: !!incoming, via: "first-sync" };
  if (!incoming || incoming === local) return { founderId: local, changed: false, via: "unchanged" };
  if (
    args.incomingTransfer &&
    (await verifyFounderTransfer(args.incomingTransfer, {
      spaceId: args.spaceId,
      currentFounderId: local,
      newFounderId: incoming,
    }))
  ) {
    return { founderId: incoming, changed: true, oldFounderId: local, via: "transfer" };
  }
  if (
    isLegitimateSuccessionA({
      localMembers: args.localMembers,
      heirOrder: args.heirOrder,
      localFounderId: local,
      founderLastSeen: args.founderLastSeen,
      inactivityDays: args.inactivityDays,
      newFounderId: incoming,
      now: args.now,
    })
  ) {
    return { founderId: incoming, changed: true, oldFounderId: local, via: "succession-a" };
  }
  if (args.founderDeletion) {
    const expected = getCurrentHeirAtIndex(
      args.localMembers as { deviceId: string; role: string }[],
      args.heirOrder,
      args.founderDeletion.oldFounderId,
      args.founderDeletion.currentHeirIndex,
    );
    if (expected && expected === incoming) {
      return { founderId: incoming, changed: true, oldFounderId: local, via: "succession-b" };
    }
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
 */
export async function computeBestGrants(
  spaceId: string,
  founderId: string,
  localMembers: { deviceId: string; roleGrant?: RoleGrant }[] | undefined,
  incomingMembers: { deviceId: string; roleGrant?: RoleGrant }[] | undefined,
): Promise<Map<string, RoleGrant>> {
  const best = new Map<string, RoleGrant>();
  const consider = async (deviceId: string, grant: RoleGrant | undefined) => {
    if (!grant) return;
    if (!(await verifyRoleGrant(grant, { spaceId, founderId, targetDeviceId: deviceId }))) return;
    const cur = best.get(deviceId);
    if (!cur || grant.granted_at > cur.granted_at) best.set(deviceId, grant);
  };
  for (const m of localMembers ?? []) await consider(m.deviceId, m.roleGrant);
  for (const m of incomingMembers ?? []) await consider(m.deviceId, m.roleGrant);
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
    bestGrants: Map<string, RoleGrant>;
    localById: Map<string, SpaceMember>;
  },
): SpaceMember[] {
  const { founderId, oldFounderId, bestGrants, localById } = args;
  return mergedMembers.map((m) => {
    if (m.deviceId === founderId) {
      return { ...m, role: "founder" as SpaceMember["role"], roles: ["founder"], roleGrant: undefined };
    }
    if (oldFounderId && m.deviceId === oldFounderId) {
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
