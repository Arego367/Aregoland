/**
 * The web side of card 11's area parts in the core (`core/src/cards/circle/`:
 * `pinboard`, `bring`, `poll`, `food`, the moments' parts, `groupTimetable`):
 * how the adapters (`pinboard.ts`, `bring-list.ts`, `poll.ts`, `food-offers.ts`,
 * `moment-*.ts`, `moments.ts`, `group-timetable.ts`) ask and act — and the
 * group attachments (`attachments`, `attachmentHead`, 4006).
 *
 * Records cross as JSON text — the stored records keep the member order and
 * the exact strings the members sent. While a part runs it may need answers
 * that are not the core's own (`ask.rs`): whether two device ids are one
 * account (`isSenderAccountProven`, card 4), what `Date.parse` makes of a
 * stamp that is not in the `toISOString` form, for the moments' feed
 * (4000b) a group's members, its handed-over owners, its founder anchor and
 * proof, and a fresh id, and an id the web draws where its code drew one
 * only in some branch (`rid`, the group timetable). It then answers `{need}`; the
 * answers are given here and it is asked again. Where the web code threw a
 * `TypeError` (a `null` in a stored list), the core refuses and this file
 * throws the `TypeError`.
 */
import { actCard, queryCard, CoreCard, CoreRefused } from "@/app/lib/core/app-core";
import { isSenderAccountProven } from "@/app/lib/task-invitations";
import { handedOverOwnerIds, loadGroupMembers } from "@/app/lib/menschen-group-members";
import { founderAnchorOf } from "@/app/lib/group-founder-binding";
import { isProvenFounderActor } from "@/app/lib/group-actor-proof";
import { loadTasks } from "@/app/lib/tasks";
import { getRoomTask, parseRoomTaskPhotoContainer, roomTaskPhotoSenders } from "@/app/lib/room-tasks";

/**
 * The area parts of card 11 in the core, the moments' records of this device
 * (4000a), their feed store (4000b), the cost split (`costSplit`) and the
 * budget (`groupBudget`, 4004a), the food offers (`food`, 4002a), the timetables per group
 * (`groupTimetable`, 4003a), the house
 * timetable (`timetable`, 4003, START module) and the area switches
 * (`areaSwitches`, 4005, START module beside the groups, asked synchronously
 * from the start on by `group-areas.ts` and `group-area-gate.ts`), the group
 * attachments' records (`attachments`, 4006) and their head and sender
 * binding (`attachmentHead`, START module: the line reads every head).
 */
export type CircleAreaPart = "pinboard" | "bring" | "poll" | "momentView" | "momentLabels" | "momentKeep" | "momentFeed" | "costSplit" | "groupBudget" | "food" | "groupTimetable" | "timetable" | "school" | "areaSwitches" | "attachments" | "attachmentHead";

/** A rule the core needs answered, with its arguments as JSON text (`null` = `undefined`). */
interface CircleNeed {
  key: string;
  fn: string;
  args: (string | null)[];
}

/**
 * 4000b: a web function that may throw answers with its error's name; the
 * core throws it where the code uses the answer — a batched run must not throw
 * for a question the code never reaches.
 */
function tried(fn: () => unknown): unknown {
  try {
    return fn();
  } catch (err) {
    return { $throws: err instanceof Error ? err.name : "Error" };
  }
}

/**
 * 4000c: an answer whose rule lives in a web file that imports this one
 * (`moments.ts`: whether a device is mine, whether a sender is known) —
 * registered there on first use, so neither file calls the other at load.
 */
export function registerCircleRule(name: string, rule: (...args: unknown[]) => unknown): void {
  RULES[name] = rule;
}

/** The answers the web gives (see the head). */
const RULES: Record<string, (...args: unknown[]) => unknown> = {
  accountProven: (a, b) => isSenderAccountProven(a as string, b as string),
  // The moments' moderation rule (4000b): card 11's groups in the start module, card 4's proofs.
  groupMembers: (id) => tried(() => loadGroupMembers(id as string)),
  handedOver: (id) => tried(() => [...handedOverOwnerIds(id as string)]),
  founderAnchor: (id) => tried(() => founderAnchorOf(id as string)),
  founderActor: (g, d) => tried(() => isProvenFounderActor(g as string, d as string)),
  // A new moment's or comment's id (`newMomentId` in `moments.ts`): 12 random bytes.
  freshId: (prefix) => {
    const bytes = new Uint8Array(12);
    crypto.getRandomValues(bytes);
    return `${prefix as string}${Array.from(bytes).map((b) => b.toString(16).padStart(2, "0")).join("")}`;
  },
  // An id the web draws where its code drew one only in some branch (a new
  // lesson of the group timetable, 4003a) — the same draw as `rid` there.
  rid: (prefix) => {
    const r = crypto.getRandomValues(new Uint8Array(8));
    return `${prefix as string}-${Array.from(r, (b) => b.toString(16).padStart(2, "0")).join("")}`;
  },
  // `localeCompare` is the platform's (ICU, 4004a): the rank of each text in
  // `[...texts].sort((a, b) => a.localeCompare(b))`, one rank for texts it calls equal.
  collate: (list) => {
    const texts = list as string[];
    const rank = new Map<string, number>();
    let r = -1;
    let prev: string | undefined;
    for (const t of [...texts].sort((a, b) => a.localeCompare(b))) {
      if (prev === undefined || prev.localeCompare(t) !== 0) r++;
      rank.set(t, r);
      prev = t;
    }
    return texts.map((t) => rank.get(t));
  },
  // A shared task's attachment senders (4006, 5.60): its invited members and
  // its author; `null` when the task is not here. Throws as `loadTasks` does.
  taskAllowed: (id) => {
    // 4894: a house task's photos (`room~<house>~<task>`): its creator and the house's editors.
    const room = typeof id === "string" ? parseRoomTaskPhotoContainer(id) : null;
    if (room) {
      const rt = getRoomTask(room.spaceId, room.taskId);
      return rt ? roomTaskPhotoSenders(room.spaceId, rt) : null;
    }
    const task = loadTasks().find((t) => t.id === id);
    return task ? [...(task.invitedMembers ?? []).map((m) => m.deviceId), ...(task.invitedBy ? [task.invitedBy] : [])] : null;
  },
  // NaN does not cross as JSON: `null`.
  dateParse: (s) => {
    const ms = Date.parse(s as string);
    return Number.isNaN(ms) ? null : ms;
  },
};

function rethrown(err: unknown): unknown {
  // The area switches read the group lists with card 4's rules (4005).
  if (err instanceof CoreRefused && (err.rule === "cooking-type-error" || err.rule === "people-type-error")) {
    return new TypeError("Cannot read properties of null (a stored Kreis area record)");
  }
  // `toISOString()` of an invalid date (an album's day, `moment-labels.ts`).
  if (err instanceof CoreRefused && err.rule === "moment-range-error") {
    return new RangeError("Invalid time value");
  }
  // `JSON.parse` of a stored moment text that does not read (4000d: the sweep reads strictly).
  if (err instanceof CoreRefused && err.rule === "moment-syntax-error") {
    return new SyntaxError("Unexpected token in a stored moment record");
  }
  return err;
}

function asking<T>(run: (answers: Record<string, unknown>) => T | { need: CircleNeed[] }): T {
  const answers: Record<string, unknown> = {};
  for (;;) {
    let done: T | { need: CircleNeed[] };
    try {
      done = run(answers);
    } catch (err) {
      throw rethrown(err);
    }
    if (!done || typeof done !== "object" || !("need" in done)) return done as T;
    for (const n of done.need) {
      answers[n.key] = RULES[n.fn](...n.args.map((a) => (a === null ? undefined : JSON.parse(a))));
    }
  }
}

/** A question of an area part (answered at once, or after the web's answers). */
export function circleAsk<T>(part: CircleAreaPart, question: Record<string, unknown>): T {
  return asking<T>((answers) => queryCard(CoreCard.Circle, { [part]: { ...question, answers } }));
}

/** A question that takes no answers (the plain readers). */
export function circleRead<T>(part: CircleAreaPart, question: Record<string, unknown>): T {
  try {
    return queryCard<T>(CoreCard.Circle, { [part]: question });
  } catch (err) {
    throw rethrown(err);
  }
}

/** An action of an area part (answered at once, or after the web's answers). */
export function circleAct<T>(part: CircleAreaPart, action: Record<string, unknown>): T {
  return asking<T>((answers) => actCard(CoreCard.Circle, { [part]: { ...action, answers } }));
}

/** `JSON.stringify(v) ?? null` — a value as the core takes it (`null` = `undefined`). */
export function jsonOrNull(v: unknown): string | null {
  return JSON.stringify(v) ?? null;
}
