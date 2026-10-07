/**
 * 3004: Does a STRICTLY NEWER `space_sync` carry a value for a field its
 * sender may not change (`spaceSyncSenderMay`) that differs from the one held
 * here? Then the listener keeps the local value — and must not take the
 * sync's house version either.
 *
 * A plain member's sync moves the stored counter one step (bounded meta,
 * 2945). Taken while its founder-only fields were dropped, this device looked
 * up to date: the founder's edit with the same or a lower counter (in flight,
 * or re-sent on the next probe) was then refused as "not newer", and the old
 * name / features / visibility stayed until the founder's next change. Same
 * remedy as the channel/room deletions (`syncLeavesDeletionsOpen`, 2957bu):
 * everything else of the sync applies, only the version stays.
 *
 * Only the plain fields the listener compares 1:1 are read (identity, tags,
 * visibility, features, reactions, join identity, founder-gone action) — not
 * the recipient-filtered lists, and not `founderLastSeen` (a monotonic stamp
 * that differs between any two devices). A field missing from the payload
 * (guest payload) says nothing.
 */

import { ALL_FEATURES_ON, normalizeFeatures, type SpaceSyncGatedField } from "@/app/lib/spaces-domain";
import { normalizeFounderGoneAction } from "@/app/lib/space-founder-gone";

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export function syncLeavesGatedFieldsOpen(args: {
  local: Record<string, unknown> | undefined;
  incoming: Record<string, unknown>;
  may: (field: SpaceSyncGatedField) => boolean;
  strictlyNewer: boolean;
}): boolean {
  const { local, incoming, may } = args;
  if (!args.strictlyNewer || !local) return false;
  const has = (k: string) => incoming[k] !== undefined && incoming[k] !== null;
  const differs = (k: string, norm: (v: unknown) => unknown) => has(k) && !same(norm(incoming[k]), norm(local[k]));
  const str = (fallback: string) => (v: unknown) => (typeof v === "string" ? v : fallback);
  if (!may("identity") && (
    differs("name", str(""))
    || differs("description", str(""))
    || differs("template", str("community"))
    || differs("color", str(""))
  )) return true;
  if (!may("tags") && differs("tags", v => (Array.isArray(v) ? v : []))) return true;
  if (!may("visibility") && differs("visibility", str("private"))) return true;
  if (!may("features") && differs("features", v => normalizeFeatures(v, ALL_FEATURES_ON))) return true;
  if (!may("restrictReactions") && differs("restrictReactions", v => v === true)) return true;
  if (!may("joinIdentity") && differs("joinIdentityRequirement", str("displayName"))) return true;
  if (!may("founderGoneAction") && differs("founderGoneAction", normalizeFounderGoneAction)) return true;
  return false;
}
