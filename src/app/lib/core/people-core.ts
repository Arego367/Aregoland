/**
 * The web side of card 4 (Menschen) in the core (N2, 3642p / 3882a;
 * `core/src/cards/people/`): how the people adapters (`auth/contacts.ts`,
 * `contact-categories.ts`, `contact-notes.ts`, `contact-shares.ts`,
 * `contact-bans.ts`, `contact-tombstone-prune.ts`; part 2, 3882b: `contact-requests.ts`,
 * `contact-request-policy.ts`, `contact-request-resend.ts`, `contact-outbox.ts`,
 * `contact-pairing.ts`, `pairing-offers.ts`; part 3, 3882c: `chats.ts`, `chat-mute.ts`,
 * `message-marks.ts`, `message-time.ts`, `chat-read-sync.ts`, `chat-mirror-sync.ts`) ask and act.
 *
 * Card 4 lives in the start module (card 0.134.5): the contacts are read at
 * start. Records and a person's texts cross as JSON text — the stored records
 * keep the member order and the exact strings the caller gave; device ids
 * cross as strings. Where the code threw a `TypeError` (a `null` in a stored
 * list, a stored text where a list belongs), the core refuses and this file
 * throws the `TypeError`.
 */
import { actCard, queryCard, CoreCard, CoreRefused } from "@/app/lib/core/app-core";

/** The parts of card 4 in the core. */
export type PeoplePart = "contacts" | "blocked" | "categories" | "notes" | "shares" | "bans" | "sweep" | "requests" | "policy" | "resend" | "outbox" | "offers" | "chats" | "history" | "signals" | "removals" | "historyRestore" | "marks" | "time" | "read" | "persons" | "menschen" | "list" | "family" | "wire" | "reject" | "audience" | "birthday" | "search" | "consent" | "ownName" | "absence" | "added" | "crisis" | "visibility" | "link" | "pairing" | "houseRows" | "listOrder" | "purge" | "fold" | "small" | "profileShare" | "sharedProfiles";

function rethrown(err: unknown): unknown {
  if (err instanceof CoreRefused && err.rule === "people-type-error") {
    return new TypeError("A stored people record has a shape the code cannot read");
  }
  return err;
}

export function peopleAsk<T>(part: PeoplePart, question: Record<string, unknown>): T {
  try {
    return queryCard<T>(CoreCard.People, { [part]: question });
  } catch (err) {
    throw rethrown(err);
  }
}

export function peopleAct<T>(part: PeoplePart, action: Record<string, unknown>): T {
  try {
    return actCard<T>(CoreCard.People, { [part]: action });
  } catch (err) {
    throw rethrown(err);
  }
}

/** What a chat rule may ask while it runs (`core/src/cards/people/chat_signals.rs`): a fact by name and its arguments. */
export type ChatFact = "deleted" | "groupRemoved" | "groupSince" | "members" | "proven";
type ChatFacts = Partial<Record<ChatFact, (...args: string[]) => unknown>>;
const CHAT_MAX_ROUNDS = 1000;

/** Ask a chat rule; a fact it still needs is read here and the question goes again. */
export function chatRule<T>(part: "signals" | "removals", question: Record<string, unknown>, facts: ChatFacts = {}): T {
  const f: Record<string, unknown> = {};
  for (let round = 0; round < CHAT_MAX_ROUNDS; round++) {
    const out = peopleAsk<{ v?: T; need?: [ChatFact, ...string[]][] }>(part, { ...question, f });
    if (!out.need) return out.v as T;
    for (const entry of out.need) f[JSON.stringify(entry)] = facts[entry[0]]?.(...(entry.slice(1) as string[])) ?? null;
  }
  throw new Error(`${part}: ${String(question.q)} asked for facts without end`);
}

/** A number JSON cannot carry (NaN, ±Infinity) crosses as its text. */
export function num(v: number): number | string {
  return Number.isFinite(v) ? v : String(v);
}
