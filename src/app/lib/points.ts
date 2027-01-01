/**
 * Points (Vision#124): collect points for tasks and redeem them for rewards —
 * my own system, one per group, one per house, never mixed (Regel 169).
 *
 * Every rule runs in the core (`core/src/cards/circle/points.rs`, cards
 * module): who may write what, the balance, the expiry, the ranking. This file
 * is the adapter: it hands in the LOCAL day, tells the app of a change and
 * carries every change to my other devices.
 *
 * PRIVATE: a redemption and what somebody has left are known to that person
 * alone; the manager holds a request only while it waits. Before a record
 * goes to anybody else, ask {@link pointsFor} for the form that person may
 * have — `null` means not at all.
 */
import { circleAct, circleAsk, circleRead } from "@/app/lib/core/circle-core";
import { whenCards } from "@/app/lib/core/app-core";
import { localKey } from "@/app/lib/local-store";
import { definePot, registerSyncPot, syncRemove, syncUpsert, type SyncPot } from "@/app/lib/sync-engine";
import { toDateStr } from "@/app/lib/calendar-grid";

/** Which system: my own, a group's, a house's. */
export type PointsScope = "own" | `group:${string}` | `house:${string}`;
export type PointsExpire = "never" | "month" | "year";

export interface PointsSettings {
  /** Points per finished task. */
  task: number;
  /** Active days a week needs for the bonus. */
  goal: number;
  bonus: number;
  expire: PointsExpire;
}

/** What stands to choose; a stored value outside the usual ones stands among them. */
export interface PointsChoices {
  task: number[];
  goal: number[];
  bonus: number[];
}

export interface PointsReward {
  id: string;
  name: string;
  price: number;
}

export interface PointsSystem {
  scope: PointsScope;
  id: string;
  manager: string;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  versions: (PointsSettings & { from: string; fromDay: string })[];
  rewards: PointsReward[];
  /** Who managed it before, and until when. */
  past?: { manager: string; until: string }[];
  deleted?: boolean;
  /** The systems that ended here before this one; none of them comes back. */
  ended?: string[];
  relayed?: boolean;
  /** When it came in here from somebody else; stays on my devices. */
  here?: string;
  /** My own system gave way to this one: `true` until I have read it. Stays on my devices. */
  gaveWay?: boolean;
}

/** Earned, given or taken: every member holds it. */
export interface PointsEntry {
  id: string;
  scope: PointsScope;
  system: string;
  kind: "task" | "week" | "given" | "taken";
  member: string;
  points: number;
  day: string;
  booked: string;
  note?: string;
  quiet?: boolean;
  by: string;
  updatedAt: string;
  undone?: boolean;
  relayed?: boolean;
  here?: string;
}

/** Between the person and the manager only. */
export interface PointsRedemption {
  id: string;
  scope: PointsScope;
  system: string;
  member: string;
  status: "asked" | "confirmed" | "declined";
  askedAt: string;
  askedDay: string;
  reward?: string;
  name?: string;
  price?: number;
  decidedAt?: string;
  decidedDay?: string;
  here?: string;
}

interface PointsRecords {
  system: PointsSystem;
  entry: PointsEntry;
  redemption: PointsRedemption;
}
export type PointsKind = keyof PointsRecords;
export type PointsItem = { [K in PointsKind]: { kind: K; item: PointsRecords[K] } }[PointsKind];

/** Why something was not done (`no(…)` in the core). `early` and `contest` can heal: ask again later. */
export type PointsRefusal =
  | "none" | "exists" | "manager" | "shape" | "full" | "storage" | "collected" | "missing" | "waiting" | "decided"
  | "sender" | "known" | "early" | "contest";
export type PointsDone =
  | { ok: true; items: PointsItem[]; gone?: { kind: PointsKind; id: string }[] }
  | { ok: false; why: PointsRefusal; missing?: number };

/** What I earned in my own system: card 5 derives it (`rewardEarned`, `own-points.ts`). */
export interface PointsEarned {
  day: string;
  points: number;
  /** `older`: what is left of a finished week as a sum, on its Sunday. */
  kind: "task" | "week" | "older";
  note?: string;
  /** How many tasks an `older` line stands for. */
  count?: number;
}

export interface PointsLine {
  day: string;
  points: number;
  kind: PointsEntry["kind"] | "older" | "redeemed" | "expired";
  note: string | null;
  count: number | null;
}

export interface PointsPage {
  manager: string;
  manages: boolean;
  /** Mine gave way to the one `to` had set up before, and I have not read it yet; `manages`: they still do. */
  gaveWay: { to: string; manages: boolean } | null;
  settings: PointsSettings;
  choices: PointsChoices;
  /** Not redeemed yet, the set-aside ones included. */
  points: number;
  setAside: number;
  expiresOn: string | null;
  activeDays: number;
  lines: PointsLine[];
  rewards: (PointsReward & { state: "asked" | "declined" | null; declinedOn: string | null; missing: number })[];
  /** Only for the manager: what waits for a yes or no. */
  requests: { id: string; member: string; name: string; price: number; day: string }[];
  ranking: { member: string; points: number }[];
}

export const POINTS_EVENT = "aregoland-points-changed";

const SYSTEMS_KEY = localKey("aregoland_points_systems", { travels: "pot", pot: "points_system" });
const ENTRIES_KEY = localKey("aregoland_points_entries", { travels: "pot", pot: "points_entry" });
const REDEMPTIONS_KEY = localKey("aregoland_points_redemptions", { travels: "pot", pot: "points_redemption" });
/** The stores the core writes; `storesChangedBy` watches them on receive. */
export const POINTS_KEYS = [SYSTEMS_KEY, ENTRIES_KEY, REDEMPTIONS_KEY];

const POTS: { [K in PointsKind]: SyncPot<PointsRecords[K]> } = {
  system: definePot<PointsSystem>("points_system"),
  entry: definePot<PointsEntry>("points_entry"),
  redemption: definePot<PointsRedemption>("points_redemption"),
};

const today = (): string => toDateStr(new Date());

function told(): void {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(POINTS_EVENT));
}

function mirror({ kind, item }: PointsItem): void {
  if (kind === "system") syncUpsert(POTS.system, item);
  else if (kind === "entry") syncUpsert(POTS.entry, item);
  else syncUpsert(POTS.redemption, item);
}

/** One action; what it changed goes to my other devices and is answered for the send to the others. */
function act(action: Record<string, unknown>): PointsDone {
  const done = circleAct<PointsDone>("points", action);
  if (!done.ok) return done;
  for (const i of done.items) mirror(i);
  for (const g of done.gone ?? []) syncRemove(POTS[g.kind] as SyncPot<unknown>, g.id);
  if (done.items.length > 0 || (done.gone?.length ?? 0) > 0) told();
  return done;
}

// ── The manager ─────────────────────────────────────────────────────────────

/** For a group or a house; my own system stands by itself. */
export const createPoints = (scope: PointsScope, me: string, settings: PointsSettings): PointsDone =>
  act({ op: "create", scope, me, settings, today: today() });
export const setPointsSettings = (scope: PointsScope, me: string, settings: PointsSettings): PointsDone =>
  act({ op: "settings", scope, me, settings, today: today() });
/** Without `id` a new reward. */
export const savePointsReward = (scope: PointsScope, me: string, reward: { id?: string; name: string; price: number }): PointsDone =>
  act({ op: "reward", scope, me, ...reward });
export const removePointsReward = (scope: PointsScope, me: string, id: string): PointsDone => act({ op: "removeReward", scope, me, id });
/** Above 0 gives, below 0 takes. */
export const givePoints = (scope: PointsScope, me: string, member: string, points: number, note: string): PointsDone =>
  act({ op: "give", scope, me, member, points, note, today: today() });
export const decideRedemption = (scope: PointsScope, me: string, id: string, yes: boolean): PointsDone =>
  act({ op: "decide", scope, me, id, yes, today: today() });
export const handOverPoints = (scope: PointsScope, me: string, to: string): PointsDone => act({ op: "handOver", scope, me, to });
/** The manager left; `heir` is who follows by the member list. */
export const takeOverPoints = (scope: PointsScope, me: string, heir: string): PointsDone => act({ op: "takeOver", scope, me, heir });
export const endPoints = (scope: PointsScope, me: string): PointsDone => act({ op: "end", scope, me });

// ── A person ────────────────────────────────────────────────────────────────

export interface PointsFinished {
  task: string;
  /** The day of a series' occurrence. */
  occurrence?: string;
  day: string;
  /** The task's own points field; without it the setting counts. */
  points?: number;
  note?: string;
  /** Not everybody may see the task: its title stays on my devices. */
  quiet?: boolean;
}

export const bookPoints = (scope: PointsScope, me: string, finished: PointsFinished): PointsDone =>
  act({ op: "book", scope, me, finished, today: today() });
export const undoPoints = (scope: PointsScope, me: string, task: string, occurrence?: string): PointsDone =>
  act({ op: "undo", scope, me, task, occurrence });
/** What of a group's or house's tasks I finished, and which stand here (card 5's `rwFinished`). */
export interface PointsStanding {
  finished: (PointsFinished & { people: string[] })[];
  standing: { task: string; at?: string }[];
}
/** My points follow my finished tasks, on whichever device and by whoever's yes they became done. */
export const settlePoints = (scope: PointsScope, me: string, { finished, standing }: PointsStanding): PointsDone =>
  act({ op: "settle", scope, me, finished, standing, today: today() });
export const redeemPoints = (scope: PointsScope, me: string, reward: string, earned: PointsEarned[] = []): PointsDone =>
  act({ op: "redeem", scope, me, reward, earned, today: today() });

export type PointsOwed = { relay: boolean } & ({ kind: "system"; item: PointsSystem } | { kind: "entry"; item: PointsEntry });
export type PointsBundle = { item: unknown; relay: boolean }[];

// ── Between the people ──────────────────────────────────────────────────────

/** What came in from `sender` (already proven a member); see `Incoming` in the core. */
export const receivePoints = (
  kind: PointsKind,
  item: unknown,
  from: { sender: string; me: string; relay: boolean; mayCreate: boolean; heir?: string },
): PointsDone => act({ op: "receive", kind, item: item ?? {}, ...from, today: today() });

/** Entries a new member is given, in one go; `refused`: their places, with what a later try can heal. */
export const receivePointsBundle = (items: PointsBundle, sender: string): PointsDone & { refused?: { at: number; why: PointsRefusal }[] } =>
  act({ op: "receiveMany", items, sender, today: today() });

/** The record as each of `to` may have it, or `null`: not at all. A system's id is its scope. */
export const pointsFor = <K extends PointsKind>(kind: K, id: string, to: string[]): (PointsRecords[K] | null)[] =>
  circleAsk("points", { q: "outgoing", kind, id, to });

/** What I send a member who asks for what is here already, in the form they may have; `relay`: it is somebody else's. */
export const owedPoints = (scope: PointsScope, me: string, asker: string, members: string[]): PointsOwed[] =>
  circleAsk("points", { q: "owed", scope, me, asker, members });

/** After the manager changed or somebody left: other people's requests go where they no longer belong. */
export const tidyPoints = (scope: PointsScope, me: string, members?: string[]): PointsDone => act({ op: "tidy", scope, me, members });
/** I read that my system gave way; my other devices learn it, nobody else. */
export const readGaveWay = (scope: PointsScope): PointsDone => act({ op: "seen", scope });
/** The group or house is gone from here. */
export const dropPoints = (scope: PointsScope): PointsDone => act({ op: "dropScope", scope });
export const movePoints = (from: PointsScope, to: PointsScope): PointsDone => act({ op: "move", from, to });

// ── Reading ─────────────────────────────────────────────────────────────────

export const pointsSystem = (scope: PointsScope): PointsSystem | null => circleRead("points", { q: "system", scope });
export const pointsPage = (scope: PointsScope, me: string, members: string[], earned: PointsEarned[] = []): PointsPage | null =>
  circleAsk("points", { q: "page", scope, me, members, earned, today: today() });
/** What the page that sets points up starts with. */
export const pointsStart = (): { settings: PointsSettings; choices: PointsChoices } => circleRead("points", { q: "start" });
/** The manager's page of one person: collected and what for, never what was redeemed or is left. */
export const pointsPerson = (scope: PointsScope, me: string, member: string): { collected: number; lines: PointsLine[] } | null =>
  circleAsk("points", { q: "person", scope, me, member });
export const pointsRecords = <K extends PointsKind>(kind: K, scope?: PointsScope): PointsRecords[K][] =>
  circleRead("points", { q: "list", kind, scope });
export const waitingRedemptions = (scope: PointsScope, me: string): PointsRedemption[] => circleRead("points", { q: "waiting", scope, me });

// ── My other devices ────────────────────────────────────────────────────────

function wire<K extends PointsKind>(kind: K, idOf: (x: PointsRecords[K]) => string, updatedAtOf: (x: PointsRecords[K]) => string): void {
  // Taken as it comes, and not sent on again.
  const quietly = (action: Record<string, unknown>): boolean => {
    const done = circleAct<PointsDone>("points", action);
    if (done.ok) told();
    return done.ok || done.why === "known";
  };
  registerSyncPot<PointsRecords[K]>({
    pot: POTS[kind],
    idOf,
    updatedAtOf,
    applyUpsert: (item) => quietly({ op: "synced", kind, item }),
    applyRemove: (id) => quietly({ op: "drop", kind, id }),
    readState: () => pointsRecords(kind),
  });
}

let wired = false;
/** The three pots; the systems first, so an entry finds its own. */
export function initPointsSync(): void {
  if (wired) return;
  wired = true;
  void whenCards().then(() => {
    // Coming back into a group, an old record is new again: after `here`.
    const later = (at: string | undefined, here: string | undefined): string => ((here ?? "") > (at ?? "") ? here : at) ?? "";
    wire("system", (s) => s?.scope ?? "", (s) => later(s?.updatedAt, s?.here));
    wire("entry", (e) => e?.id ?? "", (e) => later(e?.updatedAt, e?.here));
    wire("redemption", (r) => r?.id ?? "", (r) => later(r?.decidedAt ?? r?.askedAt, r?.here));
  });
}
