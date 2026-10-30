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

import type { SpaceSyncGatedField } from "@/app/lib/spaces-domain";
import { houseLine, houseText } from "@/app/lib/core/house-core";

/** The fields the rule reads — only they cross into the core (4008a). */
const GATED_FIELDS = [
  "name", "description", "template", "color", "tags", "visibility", "features",
  "restrictReactions", "joinIdentityRequirement", "founderGoneAction",
] as const;

const fieldsOf = (v: unknown) => (v && typeof v === "object"
  ? Object.fromEntries(GATED_FIELDS.map(k => [k, (v as Record<string, unknown>)[k]]))
  : v);

// 4008a: the rule is the core's (`core/src/cards/house/line/gated.rs`); the
// caller's `may` is asked field by field, as before.
export function syncLeavesGatedFieldsOpen(args: {
  local: Record<string, unknown> | undefined;
  incoming: Record<string, unknown>;
  may: (field: SpaceSyncGatedField) => boolean;
  strictlyNewer: boolean;
}): boolean {
  const view = { local: fieldsOf(args.local), incoming: fieldsOf(args.incoming), strictlyNewer: args.strictlyNewer };
  return houseLine<boolean>("syncLeavesGatedFieldsOpen", { args: houseText(view) }, {
    may: (field: SpaceSyncGatedField) => args.may(field),
  });
}
