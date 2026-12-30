/**
 * Who sent a pocket money packet about a child (11.14): the child, a guardian
 * of it or neither. The rule is the core's (`core/src/cards/circle/family.rs`);
 * the caller hands in the facts it reads.
 */

import { queryCard, CoreCard } from "@/app/lib/core/app-core";

/** What {@link familySenderRole} is asked with. */
export interface FamilySenderFacts {
  /** The named sender is the account on the line. */
  line: boolean;
  me: string;
  child: string;
  sender: string;
  isChild: boolean;
  /** The child's device ids, and those of them linked to me. */
  aliases: string[];
  linked: string[];
  /** My own guardians, and the guardians in the child's round. */
  guardians: string[];
  round?: string[];
  /** Those of the ids above proven to be the sender's account. */
  proven: string[];
}

/** The role of a pocket money packet's sender, or the check that held it. */
export type FamilySenderRole = { role: 'child' | 'guardian' } | { role: null; why: 'line' | 'child' | 'guardians' | 'round' };

/** 4477xd: the rule is the core's, one for web and native. */
export function familySenderRole(facts: FamilySenderFacts): FamilySenderRole {
  return queryCard<FamilySenderRole>(CoreCard.Circle, { familySender: facts });
}
