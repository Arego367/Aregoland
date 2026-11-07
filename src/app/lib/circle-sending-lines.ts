/**
 * 4393 (0.1.68 „It says what did not arrive and to whom"; Aras 4393c/s, draft
 * `Kreis-Zeile-Was-Wem-4393.html`): the lines under „Nicht zugestellt" in the
 * row above the group list — one per not-delivered Sendung of mine into the
 * group, „‹what› · an ‹first names›".
 *
 * WHAT comes from the waiting entry itself (the queue carries the object): its
 * kind and its own title or date on this device. WHOM are the persons whose
 * devices did not acknowledge it — devices folded to persons (card 4's
 * delivery index), a person counts once all of its devices' trying ended.
 * Names are first names from this device's contacts, else the group's member
 * list; nothing comes from the wire.
 *
 * The fold per Sendung is the row's own ({@link readCircleGroupStates}): a
 * Sendung stands here exactly when it makes the row's X.
 */
import { foldSendingState } from "@/app/lib/sending-state";
import { readCirclePendingItems, type CirclePendingItem } from "@/app/lib/circle-receipt-queues";
import { buildDeliveryIndex } from "@/app/lib/delivery-targets";
import { tryingEnded } from "@/app/lib/delivery-pipeline";
import { resolveKnownSenderName } from "@/app/lib/app-helpers";
import { loadGroupMembers } from "@/app/lib/menschen-group-members";
import { loadMoments } from "@/app/lib/moments";
import { loadPinboardEntries } from "@/app/lib/pinboard";
import type { CircleQueueName } from "@/app/lib/circle-receipts";

type T = (key: string, vars?: Record<string, string | number>) => string;

export interface CircleSendingLine {
  /** The Sendung (`groupId|key`) — stable across reads, a React key. */
  id: string;
  what: string;
  /** First names, one per person, in the order the entries lie. */
  names: string[];
}

/** „05.11." from a stamp; `null` when it does not read. */
export function dayMonth(stamp: unknown): string | null {
  if (typeof stamp !== "string") return null;
  const t = Date.parse(stamp);
  if (!Number.isFinite(t)) return null;
  const d = new Date(t);
  return `${String(d.getDate()).padStart(2, "0")}.${String(d.getMonth() + 1).padStart(2, "0")}.`;
}

function text(v: unknown, max = 40): string | null {
  if (typeof v !== "string") return null;
  const s = v.replace(/\s+/g, " ").trim();
  if (!s) return null;
  return s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s;
}

export interface WhatLookups {
  /** The moment's „TT.MM." by its id, from this device's feed. */
  momentDay(momentId: string): string | null;
  /** The pinboard entry's text whose photo an attachment carries. */
  pinboardOfAttachment(groupId: string | null, attachmentId: string): string | null;
}

/** What one waiting entry is, in the row's words (0.1.68 label list). Pure. */
export function circleSendingWhat(queue: CircleQueueName, item: object, look: WhatLookups, t: T, groupId: string | null = null): string {
  const o = item as Record<string, unknown>;
  const inner = (o.item ?? null) as Record<string, unknown> | null;
  switch (queue) {
    case "moment": {
      const moment = o.moment as Record<string, unknown> | undefined;
      const day = dayMonth(moment?.createdAt) ?? (typeof o.momentId === "string" ? look.momentDay(o.momentId) : null);
      return day ? t("kreis.sendingLineMoment", { date: day }) : t("kreis.sendingLineMomentBare");
    }
    case "pinboard": {
      const title = text(o.text) ?? text(o.link);
      return title ? t("kreis.sendingLinePinboard", { title }) : t("kreis.sendingLinePinboardBare");
    }
    case "attachment": {
      const title = typeof o.attachmentId === "string" ? look.pinboardOfAttachment(groupId, o.attachmentId) : null;
      return title ? t("kreis.sendingLinePinboard", { title }) : t("kreis.sendingLinePinboardBare");
    }
    case "bring": {
      const title = text(o.title);
      return title ? t("kreis.sendingLineBring", { title }) : t("kreis.sendingLineBringBare");
    }
    case "food": {
      const title = text(o.title);
      return title ? t("kreis.sendingLineFood", { title }) : t("kreis.sendingLineFoodBare");
    }
    case "meal": {
      const meals = Array.isArray(o.meals) ? (o.meals as Array<Record<string, unknown>>) : [];
      const title = text(meals[0]?.name);
      return title ? t("kreis.sendingLineMeal", { title }) : t("kreis.sendingLineMealBare");
    }
    case "poll": {
      const title = text(o.question);
      return title ? t("kreis.sendingLinePoll", { title }) : t("kreis.sendingLinePollBare");
    }
    case "timetable": return t("kreis.sendingLineTimetable");
    case "cost": {
      const title = text(inner?.note) ?? text(inner?.title);
      return title ? t("kreis.sendingLineCost", { title }) : t("kreis.sendingLineCostBare");
    }
    case "budget": return t("kreis.sendingLineBudget");
    case "areas": return t("kreis.sendingLineAreas");
    case "timeline": return t("kreis.sendingLineTimeline");
  }
}

/** „Karin" · „Karin und Emma" · „Karin, Emma und Mia" · „Karin, Emma und 2 weitere". Pure. */
export function circleSendingNames(names: readonly string[], t: T): string {
  if (names.length <= 1) return names[0] ?? "";
  if (names.length === 2) return t("kreis.sendingNamesTwo", { a: names[0], b: names[1] });
  if (names.length === 3) return t("kreis.sendingNamesThree", { a: names[0], b: names[1], c: names[2] });
  return t("kreis.sendingNamesMore", { a: names[0], b: names[1], count: names.length - 2 });
}

function firstName(name: string | null | undefined): string | null {
  const s = typeof name === "string" ? name.trim() : "";
  if (!s) return null;
  return s.split(/\s+/)[0] ?? null;
}

/**
 * The lines of one group's row, oldest Sendung first. Empty when nothing of
 * mine into it ended — then the row shows no X either.
 */
export function readCircleGroupLines(groupId: string, t: T, now: number = Date.now()): CircleSendingLine[] {
  if (!groupId) return [];
  const bySending = new Map<string, CirclePendingItem[]>();
  for (const e of readCirclePendingItems()) {
    if (e.groupId !== groupId) continue;
    const list = bySending.get(e.key);
    if (list) list.push(e); else bySending.set(e.key, [e]);
  }
  if (bySending.size === 0) return [];
  let index: ReturnType<typeof buildDeliveryIndex> | null = null;
  const samePerson = (a: string, b: string) => a === b || (index ??= buildDeliveryIndex()).sameAccount(a, b);
  let members: ReturnType<typeof loadGroupMembers> | null = null;
  let moments: Map<string, string | null> | null = null;
  const look: WhatLookups = {
    momentDay: (id) => {
      moments ??= new Map(loadMoments().map((m) => [m.id, dayMonth(m.createdAt)] as const));
      return moments.get(id) ?? null;
    },
    pinboardOfAttachment: (g, attachmentId) => {
      if (!g) return null;
      const entry = loadPinboardEntries(g).find((p) => p.photoId === attachmentId);
      return entry ? text(entry.text) ?? text(entry.link) : null;
    },
  };
  // An AL-ID is never a name (3336), and a device id never shows.
  const asName = (n: string | null | undefined) => (n && !/^AL-[0-9A-Z-]+$/i.test(n.trim()) ? firstName(n) : null);
  const nameOf = (device: string): string => {
    const known = asName(resolveKnownSenderName(device));
    if (known) return known;
    members ??= loadGroupMembers(groupId);
    const member = members.find((m) => m.deviceId === device || samePerson(m.deviceId, device));
    return asName(member?.displayName) ?? t("kreis.sendingNameMember");
  };
  const lines: CircleSendingLine[] = [];
  for (const [key, entries] of bySending) {
    const fold = foldSendingState({
      recipients: [], parked: {}, reached: {},
      orders: entries.map((e) => ({ target: e.target, triesUntil: e.triesUntil })),
      samePerson, now,
    });
    if (fold.state !== "not-delivered") continue;
    // Persons: groups of devices; a person counts once all of its entries ended.
    const persons: string[][] = [];
    for (const e of entries) {
      const group = persons.find((g) => g.some((d) => samePerson(d, e.target)));
      if (group) { if (!group.includes(e.target)) group.push(e.target); } else persons.push([e.target]);
    }
    const names: string[] = [];
    for (const group of persons) {
      const mine = entries.filter((e) => group.includes(e.target));
      if (mine.length === 0 || !mine.every((e) => tryingEnded(e.triesUntil, now))) continue;
      const name = nameOf(group[0]);
      if (!names.includes(name)) names.push(name);
    }
    lines.push({ id: `${groupId}|${key}`, what: circleSendingWhat(entries[0].queue, entries[0].item, look, t, groupId), names });
  }
  return lines;
}
