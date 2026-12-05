/**
 * 5937 (6:P27): the house's plain fields (name, description, template, colour,
 * tags, visibility, features, reactions, join requirement, founder-gone
 * action) carry their own change stamps — `Space.fieldStamps`, field → ISO
 * time of the edit, sent to members in the house sync.
 *
 * The house version orders whole states, not edits: the founder's offline
 * description edit lost against an admin's strictly newer state (a chat made
 * meanwhile), and the admin's old description overwrote it at the founder
 * and from there everywhere. Now a sync takes such a field only with the
 * newer edit of it (`plainFieldsPick`), and a device that kept a newer own
 * edit against a winning sync counts one own change and shows its state to
 * the members (`ownNewer`, wired in `use-inbox-listener.ts`).
 *
 * The rules are the core's (`core/src/cards/house/line/stamps.rs`); these are
 * adapters — values cross as JSON text.
 */

import type { SpaceSyncGatedField } from "@/app/lib/spaces-domain";
import { houseLine, houseText } from "@/app/lib/core/house-core";

/** Field → ISO stamp of its last edit. */
export type SpaceFieldStamps = Record<string, string>;

/** The fields the rules read — only they cross into the core. */
const FIELDS = [
  "name", "description", "template", "color", "tags", "visibility", "features",
  "restrictReactions", "joinIdentityRequirement", "founderGoneAction", "fieldStamps",
] as const;

const fieldsOf = (v: unknown) => (v && typeof v === "object"
  ? Object.fromEntries(FIELDS.map(k => [k, (v as Record<string, unknown>)[k]]))
  : undefined);

/**
 * The stamps a locally edited house is stored with: every plain field whose
 * value differs from `before` (and that the change did not stamp itself) gets
 * `now`. `undefined` = none.
 */
export function plainFieldStamps(before: unknown, after: unknown, now = new Date().toISOString()): SpaceFieldStamps | undefined {
  const view = { before: fieldsOf(before), after: fieldsOf(after), now };
  // Beside the save, never in its way: a failed stamp leaves the edit
  // unstamped (it then follows the version as before).
  try {
    return houseLine<SpaceFieldStamps | null>("plainFieldStamps", { args: houseText(view) }) ?? undefined;
  } catch (err) {
    console.warn("[5937] plainFieldStamps failed", err);
    return undefined;
  }
}

export interface PlainFieldsPick {
  /** The fields to take from the incoming sync. */
  take: Set<string>;
  /** The stamps to store with the merged house (`undefined` = none). */
  stamps: SpaceFieldStamps | undefined;
  /** This device holds a newer own edit the (winning) sender lacks. */
  ownNewer: boolean;
}

/**
 * Which plain fields a received sync brings. `fallbackTake` is the version's
 * word (the newer path `true`, the not-newer path `false`) for fields nobody
 * stamped; `may(group)` the sender's right (`spaceSyncSenderMay`).
 */
export function plainFieldsPick(args: {
  local: unknown;
  incoming: unknown;
  may: (field: SpaceSyncGatedField) => boolean;
  fallbackTake: boolean;
  now?: string;
}): PlainFieldsPick {
  const view = {
    local: fieldsOf(args.local), incoming: fieldsOf(args.incoming),
    fallbackTake: args.fallbackTake, now: args.now ?? new Date().toISOString(),
  };
  const out = houseLine<{ take: string[]; stamps: SpaceFieldStamps | null; ownNewer: boolean }>(
    "plainFieldsPick", { args: houseText(view) },
    { may: (field: SpaceSyncGatedField) => args.may(field) },
  );
  return { take: new Set(out.take), stamps: out.stamps ?? undefined, ownNewer: out.ownNewer };
}
