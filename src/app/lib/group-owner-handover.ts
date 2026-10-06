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
import { verifyData } from "@/app/auth/crypto";
import { judgeAccountKeyAgainstPin, type AccountKeySuccession } from "@/app/lib/account-key-lineage";
import { verifyAccountKeyCertificate } from "@/app/lib/account-key-cert";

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

/** Same clock tolerance as the founder proof (`FUTURE_TOLERANCE_MS`, 11.35). */
const FUTURE_TOLERANCE_MS = 5 * 60 * 1000;

/** A chain longer than this is junk, not a group history (a packet must not grow without bound). */
export const HANDOVER_CHAIN_CAP = 64;

/** The signed sentence. JSON inside the prefix — no member id can shift a field boundary. */
export function ownerHandoverCanonical(
  l: Pick<GroupOwnerHandover, "group_id" | "from_member_id" | "to_member_id" | "issued_at">,
): string {
  return "group-owner-handover|v1|" + JSON.stringify({
    group_id: l.group_id, from: l.from_member_id, to: l.to_member_id, issued_at: l.issued_at,
  });
}

function wellFormed(raw: unknown): raw is GroupOwnerHandover {
  const l = raw as GroupOwnerHandover | null;
  return !!l
    && l.v === 1
    && typeof l.group_id === "string" && !!l.group_id
    && typeof l.from_member_id === "string" && !!l.from_member_id
    && typeof l.to_member_id === "string" && !!l.to_member_id
    && l.from_member_id !== l.to_member_id
    && typeof l.issued_at === "number" && Number.isFinite(l.issued_at)
    && !!l.account_key_jwk && typeof l.account_key_jwk === "object"
    && typeof l.sig === "string" && !!l.sig;
}

/** JSON with sorted object keys — two equal JWKs compare equal whatever their key order. */
function stableJson(v: unknown): string {
  if (Array.isArray(v)) return "[" + v.map(stableJson).join(",") + "]";
  if (v && typeof v === "object") {
    const o = v as Record<string, unknown>;
    return "{" + Object.keys(o).sort().filter((k) => o[k] !== undefined).map((k) => JSON.stringify(k) + ":" + stableJson(o[k])).join(",") + "}";
  }
  return JSON.stringify(v) ?? "null";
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
  if (!a || !b) return false;
  return a.v === b.v
    && ownerHandoverCanonical(a) === ownerHandoverCanonical(b)
    && a.sig === b.sig
    && stableJson(a.account_key_jwk) === stableJson(b.account_key_jwk)
    && stableJson(a.account_key_lineage ?? null) === stableJson(b.account_key_lineage ?? null)
    && stableJson(a.from_identity_public_key_jwk ?? null) === stableJson(b.from_identity_public_key_jwk ?? null)
    && (a.from_account_key_cert ?? null) === (b.from_account_key_cert ?? null);
}

async function certifiedByFrom(l: GroupOwnerHandover): Promise<boolean> {
  if (!l.from_identity_public_key_jwk || typeof l.from_account_key_cert !== "string") return false;
  return verifyAccountKeyCertificate({
    deviceId: l.from_member_id,
    identityPublicKeyJwk: l.from_identity_public_key_jwk,
    accountKeyJwk: l.account_key_jwk,
    accountKeyCert: l.from_account_key_cert,
  });
}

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
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > HANDOVER_CHAIN_CAP) return null;
  if (!raw.every(wellFormed)) return null;
  const chain = raw as GroupOwnerHandover[];
  const now = ctx.now ?? Date.now();
  let start = 0;
  if (!ctx.anchor) {
    if (!ctx.isRoot) return null;
    start = -1;
    for (let i = chain.length - 1; i >= 0; i--) if (ctx.isRoot(chain[i].from_member_id)) { start = i; break; }
    if (start < 0) return null;
  } else if (!ctx.root || chain[0].from_member_id !== ctx.root) {
    return null;
  }
  try {
    for (let i = start; i < chain.length; i++) {
      const l = chain[i];
      if (l.group_id !== ctx.groupId) return null;
      if (l.issued_at > now + FUTURE_TOLERANCE_MS) return null;
      if (i > start) {
        const prev = chain[i - 1];
        if (l.from_member_id !== prev.to_member_id || l.issued_at < prev.issued_at) return null;
      }
      const anchorRoute = !!ctx.anchor && i === 0;
      if (anchorRoute) {
        const verdict = await judgeAccountKeyAgainstPin(ctx.anchor!, l.account_key_jwk, l.account_key_lineage);
        if (verdict !== "same" && verdict !== "successor") return null;
      } else if (!sameHandoverLink(ctx.known?.[i], l) && !(await certifiedByFrom(l))) {
        return null;
      }
      if (!(await verifyData(l.account_key_jwk, l.sig, ownerHandoverCanonical(l)))) return null;
    }
  } catch {
    return null;
  }
  return chain.slice(start);
}

/** The owner entry a (checked) chain ends at. */
export function handoverTip(chain: ReadonlyArray<GroupOwnerHandover> | null | undefined): string | null {
  return chain && chain.length ? chain[chain.length - 1].to_member_id : null;
}

/** Is `longer` the chain `shorter` plus links behind it (same signatures in front)? */
export function chainExtends(
  longer: ReadonlyArray<GroupOwnerHandover> | null | undefined,
  shorter: ReadonlyArray<GroupOwnerHandover> | null | undefined,
): boolean {
  const a = longer ?? [];
  const b = shorter ?? [];
  if (a.length < b.length) return false;
  return b.every((l, i) => sameHandoverLink(a[i], l));
}

/**
 * Which of two stored chains stays: the one that extends the other; on a fork
 * the one already here (chains only grow, and a fork can only come from a
 * device that signed twice — first come stays, like the founder stamp).
 */
export function longerChain<T extends ReadonlyArray<GroupOwnerHandover> | undefined>(here: T, incoming: T): T {
  if (!incoming?.length) return here;
  if (!here?.length) return incoming;
  return incoming.length > here.length && chainExtends(incoming, here) ? incoming : here;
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
  const rest = members.filter((m) => !!m.deviceId && !checks.isLeaving(m.deviceId));
  return rest.find((m) => !checks.isKnownChild(m.deviceId)) ?? rest[0] ?? null;
}
