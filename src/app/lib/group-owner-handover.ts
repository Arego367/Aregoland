/**
 * Owner handover of a Circle group (2950n, card 11.41) — the signed artefact.
 *
 * WHY. Until here the owner could leave and the group stayed without anybody
 * who may take people in, take them out, rename it or remove moments. Aras
 * decided (2950n „b"): whoever owns the group and leaves while others stay
 * hands it over — to a member she picks, or, without a pick, to the member
 * who has been in the group longest, adults first.
 *
 * WHAT IT IS. One link per handover, a chain over time:
 *
 *     { group_id, from_member_id, to_member_id, issued_at } signed by an ACCOUNT key
 *
 * Every receiver checks a link on its own, without the leaving owner being
 * online and without any server (S2):
 *
 *  - **Anchor route** (bound id `group-g…`, first link only): the signing
 *    account key fits the founder anchor IN the id — the same question
 *    `verifyGroupFounderProof` asks (11.35). Nobody but the founder's account
 *    can start a chain.
 *  - **Certificate route** (every later link, and every link of an old-kind
 *    group): the member device under `from_member_id` certified this account
 *    key (`verifyAccountKeyCertificate`, the chain from the group actor proof
 *    11.38 / account-key-cert 1559). The member id IS the fingerprint of that
 *    device key, so nobody else can bring such a certificate.
 *
 * Link n+1 must start where link n ended (`from` = previous `to`), so the
 * chain proves a line of owners back to the founder (bound) or back to the
 * owner the receiver's own mirror names (old kind — there is no anchor; the
 * mirror is, as everywhere for the old kind, the trust base).
 *
 * Own domain prefix in the signed text (`group-owner-handover`), so no
 * signature of another procedure over the same account key reads as a
 * handover (cross-protocol, like `group-founder`).
 *
 * This module is pure: no store, no identity. Building (needs the own keys)
 * and adopting (writes the mirror) live in `group-ownership.ts`, the one place
 * that answers „who owns the group".
 */
import { judgeAccountKeyAgainstPin, type AccountKeySuccession } from "@/app/lib/account-key-lineage";
import { verifyAccountKeyCertificate } from "@/app/lib/account-key-cert";
import { houseRoles, houseRolesAsync, houseText, type HouseSyncRules } from "@/app/lib/core/house-core";

// 4011b: the link's sentence, its comparison, the chain's check, its tip, the
// one that stays and the successor run in the core
// (`core/src/cards/house/owner_handover.rs`, start module) — the signature on
// the core's own verifier. Card 2's judgement and certificate check and the
// caller's callbacks are answered here.

/** One handover — „the owner entry `from` passes the group to `to`". */
export interface GroupOwnerHandover {
  v: 1;
  group_id: string;
  from_member_id: string;
  to_member_id: string;
  /** ms — part of the signature; links only move forward in time. */
  issued_at: number;
  /** The account key that signed. */
  account_key_jwk: JsonWebKey;
  /** Anchor route: succession chain of that key, OUTSIDE the signature (1843). */
  account_key_lineage?: AccountKeySuccession[];
  /** Certificate route: the device key of `from_member_id` … */
  from_identity_public_key_jwk?: JsonWebKey;
  /** … and its certificate over `account_key_jwk`. */
  from_account_key_cert?: string;
  sig: string;
}

/** A chain longer than this is junk, not a group history (a packet must not grow without bound). */
export const HANDOVER_CHAIN_CAP = 64;

/** The signed sentence. JSON inside the prefix — no member id can shift a field boundary. */
export function ownerHandoverCanonical(
  l: Pick<GroupOwnerHandover, "group_id" | "from_member_id" | "to_member_id" | "issued_at">,
): string {
  return houseRoles<string>("ownerHandoverCanonical", { l: houseText(l) });
}

/**
 * 2950ah: is this the SAME link — every field, not only the signature? A
 * P-256 signature does not bind its key: for any (r,s) and any message a key
 * can be computed under which exactly those bytes verify. So a link that kept
 * a stored signature but changed `to_member_id` and brought such a key would
 * pass a signature-only comparison. Whole-link equality closes that: the
 * signed sentence, the key, its lineage, the certificate route and the
 * signature must all be the stored ones.
 */
export function sameHandoverLink(a: GroupOwnerHandover | null | undefined, b: GroupOwnerHandover | null | undefined): boolean {
  return houseRoles<boolean>("sameHandoverLink", { a: houseText(a), b: houseText(b) });
}

/** Card 2's answers to the chain's check. */
const CHAIN_RULES: HouseSyncRules = {
  judgePin: (anchor: string, jwk: JsonWebKey, lineage?: AccountKeySuccession[]) => judgeAccountKeyAgainstPin(anchor, jwk, lineage),
  deviceCert: (deviceId: string, identityPublicKeyJwk: JsonWebKey, accountKeyJwk: JsonWebKey, accountKeyCert: string) =>
    verifyAccountKeyCertificate({ deviceId, identityPublicKeyJwk, accountKeyJwk, accountKeyCert }),
};

/**
 * Check a chain that came from somewhere (wire, own store). Fail-closed: one
 * broken link and the answer is null — no „the first three hold" (a cut chain
 * would name a stale owner as the current one).
 *
 * `anchor` set (bound id): the chain must start at the founder — first link on
 * the anchor route, `from_member_id === root`. `anchor` null (old kind): the
 * chain is read from the LAST link whose `from` is an owner in the receiver's
 * own mirror (`isRoot`); the part before it is history this device already
 * lived through, and only the suffix is returned.
 */
export async function verifyOwnerHandoverChain(
  raw: unknown,
  ctx: {
    groupId: string; anchor: string | null; root?: string; isRoot?: (memberId: string) => boolean; now?: number;
    /**
     * 2950x: the chain this device already stored — checked link by link when
     * it arrived. A link that is the same link here (same place, same
     * signature) is not judged again against TODAY's list of retired account
     * keys: a member who rotated her key normally after handing over would
     * otherwise break the whole chain, and the successor would lose the group.
     * Its signature is still checked. A link this device never held is judged
     * in full, so a removed device's old key cannot write a new one.
     */
    known?: ReadonlyArray<GroupOwnerHandover> | null;
  },
): Promise<GroupOwnerHandover[] | null> {
  const { isRoot } = ctx;
  let start: number | null;
  try {
    start = await houseRolesAsync<number | null>("verifyOwnerHandoverChain", {
      raw: houseText(raw), groupId: houseText(ctx.groupId), anchor: houseText(ctx.anchor), root: houseText(ctx.root),
      now: houseText(ctx.now), known: houseText(ctx.known), hasRoot: houseText(!!isRoot),
    }, isRoot ? { ...CHAIN_RULES, isRoot: (id: string) => isRoot(id) } : CHAIN_RULES);
  } catch {
    return null; // fail-closed, as every broken link
  }
  // The core answers where the checked chain starts: the caller keeps its objects.
  return start === null || start === undefined ? null : (raw as GroupOwnerHandover[]).slice(start);
}

/** The owner entry a (checked) chain ends at. */
export function handoverTip(chain: ReadonlyArray<GroupOwnerHandover> | null | undefined): string | null {
  return houseRoles<string | null>("handoverTip", { chain: houseText(chain) });
}

/** Is `longer` the chain `shorter` plus links behind it (same signatures in front)? */
export function chainExtends(
  longer: ReadonlyArray<GroupOwnerHandover> | null | undefined,
  shorter: ReadonlyArray<GroupOwnerHandover> | null | undefined,
): boolean {
  return houseRoles<boolean>("chainExtends", { longer: houseText(longer), shorter: houseText(shorter) });
}

/**
 * Which of two stored chains stays: the one that extends the other; on a fork
 * the one already here (chains only grow, and a fork can only come from a
 * device that signed twice — first come stays, like the founder stamp).
 */
export function longerChain<T extends ReadonlyArray<GroupOwnerHandover> | undefined>(here: T, incoming: T): T {
  return houseRoles<"here" | "incoming">("longerChain", { here: houseText(here), incoming: houseText(incoming) }) === "incoming" ? incoming : here;
}

/**
 * The successor without a pick (Aras 2950n): the member who has been in the
 * group longest, adults first. „Longest" is the order of the owner's own member
 * list — `createGroup` writes the first members in the order they were picked
 * and `addGroupMember` appends, so on the owner's device the list IS the join
 * order (there is no join date per member). „Adult" cannot be known for another
 * person's account: the only age the app holds about others is that a member
 * is one of MY linked children (`isKnownChild`). So: the first member not known
 * as a child, else the first member at all — a group of children still gets an
 * owner instead of none.
 */
export function pickDefaultSuccessor<M extends { deviceId: string }>(
  members: ReadonlyArray<M>,
  checks: { isLeaving: (deviceId: string) => boolean; isKnownChild: (deviceId: string) => boolean },
): M | null {
  const i = houseRoles<number | null>("pickDefaultSuccessor", { members: houseText(members) }, {
    isLeaving: (id: string) => checks.isLeaving(id),
    isKnownChild: (id: string) => checks.isKnownChild(id),
  });
  return i === null || i === undefined ? null : members[i];
}
