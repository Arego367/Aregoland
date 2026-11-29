/**
 * The web side of card 2's part `identityPlaces` (cover 4455 piece 5456;
 * `core/src/cards/account/identity_places.rs`): which own identity speaks for
 * a place, an item, a Kreis group or a conversation; what hidden identities
 * conceal; the start into the one view; the profile contact store; the
 * 6-month unused question. The adapters (`identities/resolver.ts`,
 * `item-identity.ts`, `hidden-identities.ts`, `kreis-identity.ts`,
 * `identity-place.ts`, `one-view.ts`, `identity-contacts.ts`,
 * `unused-profile.ts`) read the stores and hand the facts in; the core
 * decides.
 *
 * The facts every question carries (`here`, one JSON text): the active
 * profile's identity id, the identity list and its bindings as the registry
 * reads them, and the identities this device holds keys for with each one's
 * device id. The core answers with POSITIONS in those lists (or in the other
 * lists handed in), never with the ids themselves: an id goes back to the
 * caller exactly as it was stored. Records cross as JSON text, so a lone
 * surrogate keeps its bytes.
 */
import { queryCard, CoreCard, CoreRefused } from "@/app/lib/core/app-core";
import { activeSignalIdentityId } from "@/app/lib/signal/identity-scope";
import { listBindings, listIdentities, type IdentityBinding, type IdentityRecord } from "@/app/lib/identities/registry";
import { listIdentityKeyIds, readIdentityKeys } from "@/app/lib/identities/keys";
import { readLocal } from "@/app/lib/local-store";

/** What the core reads of this device's identities for one question. */
export interface IdentityHere {
  active: string | null;
  identities: IdentityRecord[];
  bindings: IdentityBinding[];
  /** `listIdentityKeyIds()` in its order, each with `readIdentityKeys(id)?.deviceId`. */
  keys: [string, string | null][];
}

export function identityHere(): IdentityHere {
  return {
    active: activeSignalIdentityId(),
    identities: listIdentities(),
    bindings: listBindings(),
    keys: listIdentityKeyIds().map((id) => [id, readIdentityKeys(id)?.deviceId ?? null]),
  };
}

/** `here` as it crosses. */
export function hereText(here: IdentityHere = identityHere()): string {
  return JSON.stringify(here);
}

const GROUP_MEMBERS_KEY_NAME = "aregoland_group_members";
const CHATS_KEY_NAME = "aregoland_chats";

/**
 * The Kreis groups' member device ids as stored (`aregoland_group_members`,
 * read raw — the group layer imports the proof modules that ask here): every
 * group whose entry is a list, with the member entries' device ids that are
 * texts. An unreadable store is none.
 */
export function groupMemberLists(): [string, string[]][] {
  try {
    const all = JSON.parse(readLocal(GROUP_MEMBERS_KEY_NAME) ?? "{}") as Record<string, unknown>;
    return Object.entries(all ?? {})
      .filter((e): e is [string, unknown[]] => Array.isArray(e[1]))
      .map(([groupId, list]) => [groupId, list.map((m) => (m as { deviceId?: unknown } | null)?.deviceId).filter((d): d is string => typeof d === "string" && d !== "")]);
  } catch {
    return [];
  }
}

/** One group's member device ids (the same read for one group). */
export function groupMembersOf(groupId: string): string[] {
  try {
    const all = JSON.parse(readLocal(GROUP_MEMBERS_KEY_NAME) ?? "{}") as Record<string, Array<{ deviceId?: unknown }>>;
    const list = all?.[groupId];
    return Array.isArray(list) ? list.map((m) => m?.deviceId).filter((d): d is string => typeof d === "string" && d !== "") : [];
  } catch {
    return [];
  }
}

/** The identity tag on a group's chat row (set where the group came in or was founded), raw read. */
export function chatRowTag(groupId: string): string | null {
  try {
    const rows = JSON.parse(readLocal(CHATS_KEY_NAME) ?? "[]") as Array<{ id?: unknown; identityId?: unknown }>;
    const row = Array.isArray(rows) ? rows.find((r) => r?.id === groupId) : undefined;
    return typeof row?.identityId === "string" && row.identityId ? row.identityId : null;
  } catch {
    return null;
  }
}

/** A number JSON cannot carry (NaN, ±Infinity) crosses as its text. */
export function num(v: number): number | string {
  return Number.isFinite(v) ? v : String(v);
}

/** One question of the part; a stored value the web code threw on comes back as the `TypeError`. */
export function identityPlacesAsk<T>(q: string, question: Record<string, unknown>): T {
  try {
    return queryCard<T>(CoreCard.Account, { identityPlaces: { q, ...question } });
  } catch (err) {
    if (err instanceof CoreRefused && err.rule === "identity-type-error") throw new TypeError("A stored identity value has a shape the code cannot read");
    throw err;
  }
}
