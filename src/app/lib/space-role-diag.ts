/**
 * 5282 — WHY A ROLE CHANGE DID NOT TAKE, in the „Geräte-Abgleich" probe.
 *
 * 6:P31 (twice, 3005n and 5202ab): an admin assigned a role, his own list
 * showed it, the founder's and the member's lists kept the old one, and no
 * notice came. Every piece checks out on its own (the grant signs and
 * verifies against the founder with the delegation, measured in a scratch
 * run on 24.11.2026) — so the loss lies between the devices, and nothing
 * said where. These lines say it: the sender writes whether it signed, the
 * receiver whether the house state arrived, was admitted, and — per member
 * whose incoming role proof is newer than the one held — whether it was
 * taken or refused, with the first check that fails.
 *
 * Content-free like every probe line: shortened opaque ids, role COUNTS,
 * never a role name, never a member name. The probe is off by default and
 * records nothing then (`logDiag`). The reasons are a diagnosis only — the
 * decision itself stays with `computeBestGrants` in the core; this file
 * never changes what is taken.
 */
import { logDiag, shortId } from "@/app/lib/diagnostics";
import { delegationAllowsAt, roleGrantCarriesFounderOnly, type RoleDelegation, type RoleGrant } from "@/app/lib/space-role-signature";

/** The core's future limit of a signed stamp (`FUTURE_TOLERANCE_MS`, roles.rs). */
const FUTURE_TOLERANCE_MS = 5 * 60_000;

type GrantMember = { deviceId?: string; roleGrant?: RoleGrant | null };

const stampOf = (g: RoleGrant | null | undefined): number =>
  g && typeof g.granted_at === "number" && Number.isFinite(g.granted_at) ? g.granted_at : -Infinity;

const sameGrant = (a: RoleGrant | null | undefined, b: RoleGrant | null | undefined): boolean =>
  !!a && !!b && a.granted_at === b.granted_at && (a.issuer_id ?? "") === (b.issuer_id ?? "")
  && a.account_signature === b.account_signature;

/**
 * The first check a refused incoming grant fails, cheapest first. `signature`
 * = everything the shape checks pass (the key chain, a retired key or a
 * forged inline delegation — the core does not say which).
 */
export function roleGrantRefusalReason(
  grant: RoleGrant,
  ctx: { founderId: string; targetDeviceId: string; delegations: readonly RoleDelegation[]; founderOnlyRoles: readonly string[]; now: number },
): string {
  if (grant.target_device_id !== ctx.targetDeviceId) return "target";
  if (grant.founder_id !== ctx.founderId) return "founder";
  if (stampOf(grant) > ctx.now + FUTURE_TOLERANCE_MS) return "future";
  if (grant.issuer_id) {
    if (grant.issuer_id === grant.founder_id) return "issuer";
    if (!grant.delegation) return "no-delegation";
    const pool = [grant.delegation, ...ctx.delegations];
    if (!delegationAllowsAt(pool, grant.issuer_id, stampOf(grant))) return "not-at-stamp";
    if (!delegationAllowsAt(pool, grant.issuer_id, ctx.now)) return "not-now";
    if (roleGrantCarriesFounderOnly(grant.roles, ctx.founderOnlyRoles)) return "founder-only";
  }
  return "signature";
}

/**
 * Receiver: one line per member whose INCOMING role proof is newer than the
 * one held here — `house role taken` or `house role refused … why=`.
 * Members whose proof did not change say nothing (every sync carries all).
 */
export function logIncomingRoleGrants(args: {
  spaceId: string;
  sender: string;
  founderId: string;
  localMembers: readonly GrantMember[] | undefined;
  incomingMembers: readonly GrantMember[] | undefined;
  best: ReadonlyMap<string, RoleGrant>;
  delegations: readonly RoleDelegation[];
  founderOnlyRoles: readonly string[];
  now?: number;
}): void {
  const now = args.now ?? Date.now();
  const local = new Map<string, RoleGrant | null | undefined>();
  for (const m of args.localMembers ?? []) if (m?.deviceId) local.set(m.deviceId, m.roleGrant);
  for (const m of args.incomingMembers ?? []) {
    const id = m?.deviceId;
    const g = m?.roleGrant;
    if (!id || !g || typeof g !== "object") continue;
    const held = local.get(id);
    if (sameGrant(g, held) || stampOf(g) <= stampOf(held)) continue;
    const head = `space=${shortId(args.spaceId)} from=${shortId(args.sender)} member=${shortId(id)} by=${g.issuer_id ? `delegate:${shortId(g.issuer_id)}` : "founder"} roles=${Array.isArray(g.roles) ? g.roles.length : 0}`;
    if (sameGrant(args.best.get(id), g)) {
      logDiag("sync", "house role taken", head);
      continue;
    }
    let why = "signature";
    try {
      why = roleGrantRefusalReason(g, {
        founderId: args.founderId, targetDeviceId: id, delegations: args.delegations,
        founderOnlyRoles: args.founderOnlyRoles, now,
      });
    } catch { /* a malformed proof: the shape is the reason */ why = "shape"; }
    logDiag("sync", "house role refused", `${head} why=${why}`);
  }
}

/** Sender: whether a role change got its proof (`as=founder|delegate`) or not. */
export function logRoleSigned(spaceId: string, targetDeviceId: string, grant: RoleGrant | null | undefined, why?: string): void {
  if (grant) {
    logDiag("sync", "house role signed", `space=${shortId(spaceId)} member=${shortId(targetDeviceId)} as=${grant.issuer_id ? "delegate" : "founder"} roles=${Array.isArray(grant.roles) ? grant.roles.length : 0}`);
  } else {
    logDiag("sync", "house role not signed", `space=${shortId(spaceId)} member=${shortId(targetDeviceId)} why=${why ?? "-"}`);
  }
}
