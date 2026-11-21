/**
 * „Momente aufbewahren" — the cleanup rule of the moments (1490bq, card 11.8,
 * 0.1.105, Q209/Q210/Q217).
 *
 * WHAT IT DOES. The person chooses on Einstellungen › Kreis when originals may
 * leave this device: never (default), when free space runs low, by age, or
 * whichever comes first — and per group an exception. A moment that is due
 * keeps its small version here; its original stays in the person's OWN cloud,
 * and „Original laden" fetches it back. The entry moves into the cold archive.
 * Every moment stays visible.
 *
 * ONLY WITH THE OWN CLOUD (Q217). Without it the rule does nothing, says so on
 * the settings page, and no notice appears. The rule stays set and takes hold
 * as soon as a cloud is there.
 *
 * NEVER THE ONLY COPY (851). An original is taken off only when its media id is
 * proven to lie in the own cloud as THIS device's copy, sealed with the current
 * secret (`listOwnBinaryItemIdsInCloud`) — checked when the round is announced
 * and again right before it runs. No Aregoland server on any way here.
 *
 * NEVER SILENT (940, Q210). Nothing happens without an announcement first: a
 * round is announced {@link MOMENT_KEEP_NOTICE_DAYS} days ahead („Am 24. Oktober
 * räumt die App auf.") and runs on that day unless the person says „Diesmal
 * nicht"; a year can be kept out with „Behalten", and „Jetzt schon" runs it at
 * once. Only what was announced is touched — a moment that becomes due after
 * the announcement waits for the next round.
 *
 * WHERE IT LIVES. The rule is a setting of this device (its space, its cloud
 * copies) and stays here. The round lives as a flag in the moments database:
 * losing it costs a new announcement, never a cleanup without one.
 */

import { localKey } from "@/app/lib/local-store";
import { whenCards } from "@/app/lib/core/app-core";
import { circleAct, circleAsk, circleRead, jsonOrNull } from "@/app/lib/core/circle-core";
import { readMomentMediaFlag, writeMomentMediaFlag, getMomentMedia } from "@/app/lib/moment-media";
import { readAllArchivedMoments } from "@/app/lib/moment-archive";
import {
  archiveWarmMoments,
  listMomentPendingRooms,
  loadMomentPending,
  loadMoments,
  reduceMomentOriginalToCloud,
  type Moment,
} from "@/app/lib/moments";

export type MomentKeepMode = "all" | "space" | "age" | "both";
export type MomentKeepAge = "3m" | "1y" | "2y" | "5y";
export type MomentKeepFreeGb = 1 | 2 | 5 | 10;
/** Per group: „Wie oben" / „Nie auslagern" / „Älter als 3 Monate" / „Älter als 1 Jahr". */
export type MomentKeepGroup = "same" | "never" | "3m" | "1y";

export interface MomentKeepRule {
  mode: MomentKeepMode;
  freeGb: MomentKeepFreeGb;
  age: MomentKeepAge;
  /** Only groups that differ from „Wie oben" stand here. */
  groups: Record<string, MomentKeepGroup>;
}

export const MOMENT_KEEP_AGES: readonly MomentKeepAge[] = ["3m", "1y", "2y", "5y"];
export const MOMENT_KEEP_FREE_GB: readonly MomentKeepFreeGb[] = [1, 2, 5, 10];
export const MOMENT_KEEP_GROUP_CHOICES: readonly MomentKeepGroup[] = ["same", "never", "3m", "1y"];

export const DEFAULT_MOMENT_KEEP_RULE: MomentKeepRule = { mode: "all", freeGb: 2, age: "1y", groups: {} };

/** Days between the announcement and the cleanup — the draft's 18 → 24 October. */
export const MOMENT_KEEP_NOTICE_DAYS = 6;
/** After a round ran or was stopped, the next one is announced no sooner than this. */
export const MOMENT_KEEP_PAUSE_DAYS = 30;

/** The gear in „Alle Momente" fires this; `App.tsx` opens Einstellungen › Kreis with „Momente aufbewahren" open. */
export const OPEN_MOMENT_KEEP_EVENT = "aregoland-open-moment-keep";

/** Fired when the rule or the round changes — the settings page and „Alle Momente" read again. */
export const MOMENT_KEEP_EVENT = "aregoland-moment-keep-changed";

/*
 * Card 11 (4000a): the rule's record, whether it acts, which originals are
 * due and the announced round's reading run in the core
 * (`core/src/cards/circle/moment_keep.rs`, cards module); those functions here
 * are adapters. The round's flag stays in the moments database (IndexedDB,
 * `moment-media.ts`) with the own cloud's proofs, the free space, the local
 * calendar day and running the round — the core has no door there.
 */
localKey("aregoland_moments_keep_rule", {
  stays: "device",
  why: "Wann Originale der Momente dieses Gerät verlassen dürfen, hängt an seinem Platz und an seinen eigenen Kopien in der Wolke.",
});

const ROUND_FLAG = "keep-round";
const PAUSE_FLAG = "keep-next-not-before";
const PLANNED_FLAG = "keep-planned-day";

const DAY_MS = 24 * 60 * 60 * 1000;

function notify(): void {
  if (typeof window === "undefined") return;
  try { window.dispatchEvent(new Event(MOMENT_KEEP_EVENT)); } catch { /* noop */ }
}

export function loadMomentKeepRule(): MomentKeepRule {
  return JSON.parse(circleRead<string>("momentKeep", { q: "rule" })) as MomentKeepRule;
}

/** `false`: the device did not take the setting — the caller says so. */
export function saveMomentKeepRule(rule: MomentKeepRule): boolean {
  // „Wie oben" left out; placed counts, shelf included (0.48): it reads back,
  // is retried, and the storage notice tells the person.
  const ok = circleAct<boolean>("momentKeep", { op: "saveRule", rule: jsonOrNull(rule) });
  if (ok) {
    // A changed rule ends the announced round: it was announced for the old rule.
    // The next one comes with its own announcement (no pause — the person acted).
    void (async () => {
      await writeMomentMediaFlag(ROUND_FLAG, null);
      await writeMomentMediaFlag(PAUSE_FLAG, null);
      await writeMomentMediaFlag(PLANNED_FLAG, null);
      notify();
    })();
  }
  return ok;
}

/** Does the rule ever take anything off? „Alles behalten" with no group exception does not. */
export function momentKeepRuleActs(rule: MomentKeepRule): boolean {
  return circleRead<boolean>("momentKeep", { q: "acts", rule: jsonOrNull(rule) });
}

/** A moment whose original lies here and could leave. */
export interface MomentKeepCandidate {
  mediaId: string;
  createdAt: string;
  groupId?: string;
  /** Bytes the original takes here (0 = unknown). */
  bytes: number;
}

/**
 * Which candidates are due under the rule — pure, so it can be proven alone.
 * Age: older than the rule's (or the group's own) age. Space: while less than
 * the chosen value is free, the oldest go first until the gap is covered.
 * „Beides" is whichever comes first. A group set to „Nie auslagern" gives
 * nothing; a group with its own age follows only that age.
 */
export function dueMomentMedia(
  candidates: readonly MomentKeepCandidate[],
  rule: MomentKeepRule,
  now: number,
  freeBytes: number | null,
): string[] {
  // Numbers as `String(n)`: NaN and the infinities do not cross as JSON.
  return JSON.parse(circleAsk<string>("momentKeep", {
    q: "due", candidates: jsonOrNull(candidates), rule: jsonOrNull(rule), now: String(now),
    free: freeBytes === null ? null : String(freeBytes),
  })) as string[];
}

/** An announced round: what goes on which day. */
export interface MomentKeepRound {
  /** The day it runs, `YYYY-MM-DD` in local time. */
  day: string;
  items: { mediaId: string; year: number }[];
  /** Years the person kept out with „Behalten". */
  kept: number[];
}

/** What „Alle Momente" shows: the day and the years with their count. */
export interface MomentKeepNotice {
  day: string;
  years: { year: number; count: number }[];
}

function localDay(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

async function readRound(): Promise<MomentKeepRound | null> {
  const r = await readMomentMediaFlag<MomentKeepRound>(ROUND_FLAG);
  await whenCards();
  const round = circleRead<string | null>("momentKeep", { q: "round", flag: jsonOrNull(r) });
  return round === null ? null : (JSON.parse(round) as MomentKeepRound);
}

function noticeOf(round: MomentKeepRound): MomentKeepNotice | null {
  const notice = circleRead<string | null>("momentKeep", { q: "notice", round: jsonOrNull(round) });
  return notice === null ? null : (JSON.parse(notice) as MomentKeepNotice);
}

/** Injected by the smoke; the app uses the own cloud and the browser's estimate. */
export interface MomentKeepDeps {
  cloudReady(): Promise<boolean>;
  ownIdsInCloud(): Promise<Set<string>>;
  freeBytes(): Promise<number | null>;
  now(): number;
}

function defaultDeps(): MomentKeepDeps {
  return {
    // Loaded at call time, like the diary's „Original laden": the backup chain is heavy and browser-bound.
    cloudReady: async () => {
      try {
        const { isOwnCloudReady } = await import("@/app/lib/cloud-backup-engine");
        return isOwnCloudReady();
      } catch {
        return false;
      }
    },
    ownIdsInCloud: async () => {
      const { listOwnBinaryItemIdsInCloud } = await import("@/app/lib/cloud-backup-engine");
      return listOwnBinaryItemIdsInCloud("kreis");
    },
    freeBytes: async () => {
      const { refreshStorageEstimate } = await import("@/app/lib/storage-persist");
      const s = await refreshStorageEstimate();
      return s.usageBytes !== null && s.quotaBytes !== null ? Math.max(0, s.quotaBytes - s.usageBytes) : null;
    },
    now: () => Date.now(),
  };
}

/** The notice for „Alle Momente" — `null` without the own cloud or without a round. */
export async function readMomentKeepNotice(deps: MomentKeepDeps = defaultDeps()): Promise<MomentKeepNotice | null> {
  if (!(await deps.cloudReady())) return null;
  const round = await readRound();
  return round ? noticeOf(round) : null;
}

/** Moments still waiting in an outbox keep their original: it still has to go out. */
function waitingMomentIds(): Set<string> {
  const ids = new Set<string>();
  for (const room of listMomentPendingRooms()) {
    for (const item of loadMomentPending(room)) if (item.kind === "post") ids.add(item.momentId);
  }
  return ids;
}

async function candidates(): Promise<{ list: MomentKeepCandidate[]; warmIds: Map<string, string> }> {
  const warm = loadMoments();
  const archived = await readAllArchivedMoments().catch(() => [] as Moment[]);
  const waiting = waitingMomentIds();
  const warmIds = new Map<string, string>();
  for (const m of warm) if (m.mediaId) warmIds.set(m.mediaId, m.id);
  const seen = new Set<string>();
  const list: MomentKeepCandidate[] = [];
  for (const m of [...warm, ...archived]) {
    // Only an original can leave: a small version (`mediaSmall`, „Bleibt klein")
    // is all there is, and bytes still on the entry are an old form.
    if (!m?.mediaId || m.mediaSmall || m.keepsSmall || m.photo || m.video || m.audio || m.mediaWaiting) continue;
    if (waiting.has(m.id) || seen.has(m.mediaId)) continue;
    seen.add(m.mediaId);
    list.push({ mediaId: m.mediaId, createdAt: m.createdAt, groupId: m.groupId, bytes: m.mediaBytes ?? 0 });
  }
  return { list, warmIds };
}

/** Does this medium's original still lie here, in full? */
async function originalHere(mediaId: string): Promise<boolean> {
  try {
    const media = await getMomentMedia(mediaId);
    return !!media && !media.inCloud && !!media.dataUrl;
  } catch {
    return false;
  }
}

/**
 * Announce a round if the rule makes something due — once a day at most, never
 * without the own cloud, never while a round stands or the pause after one
 * runs. Only originals proven in the own cloud are announced.
 */
export async function planMomentKeepRound(deps: MomentKeepDeps = defaultDeps()): Promise<MomentKeepNotice | null> {
  if (!(await deps.cloudReady())) return null;
  await whenCards();
  const rule = loadMomentKeepRule();
  if (!momentKeepRuleActs(rule)) return null;
  const standing = await readRound();
  if (standing) return noticeOf(standing);
  const now = deps.now();
  const notBefore = await readMomentMediaFlag<number>(PAUSE_FLAG);
  if (typeof notBefore === "number" && now < notBefore) return null;
  // Once a day: the look goes over every moment, the cold archive included.
  if ((await readMomentMediaFlag<string>(PLANNED_FLAG)) === localDay(now)) return null;
  const inCloud = await deps.ownIdsInCloud();
  // Nothing of this device in the cloud yet (first backup still running, or the
  // listing failed): nothing can be proven — look again after the next run.
  if (inCloud.size === 0) return null;
  await writeMomentMediaFlag(PLANNED_FLAG, localDay(now));
  const { list } = await candidates();
  const free = rule.mode === "space" || rule.mode === "both" ? await deps.freeBytes() : null;
  const due = dueMomentMedia(list, rule, now, free);
  if (!due.length) return null;
  const byId = new Map(list.map((c) => [c.mediaId, c]));
  const items: MomentKeepRound["items"] = [];
  for (const id of due) {
    if (!inCloud.has(id) || !(await originalHere(id))) continue;
    items.push({ mediaId: id, year: new Date(byId.get(id)!.createdAt).getFullYear() });
  }
  if (!items.length) return null;
  const round: MomentKeepRound = { day: localDay(now + MOMENT_KEEP_NOTICE_DAYS * DAY_MS), items, kept: [] };
  await writeMomentMediaFlag(ROUND_FLAG, round);
  notify();
  return noticeOf(round);
}

async function endRound(now: number): Promise<void> {
  await writeMomentMediaFlag(ROUND_FLAG, null);
  await writeMomentMediaFlag(PAUSE_FLAG, now + MOMENT_KEEP_PAUSE_DAYS * DAY_MS);
  notify();
}

/** „Diesmal nicht": the round ends untouched; the next one is announced after the pause. */
export async function stopMomentKeepRound(deps: MomentKeepDeps = defaultDeps()): Promise<void> {
  await endRound(deps.now());
}

/** „Behalten" on a year: its originals stay this round. */
export async function keepMomentKeepYear(year: number, deps: MomentKeepDeps = defaultDeps()): Promise<void> {
  const round = await readRound();
  if (!round) return;
  const { next, ends } = circleRead<{ next: string; ends: boolean }>("momentKeep", { q: "keepYear", round: jsonOrNull(round), year: jsonOrNull(year) });
  if (ends) { await endRound(deps.now()); return; }
  await writeMomentMediaFlag(ROUND_FLAG, JSON.parse(next) as MomentKeepRound);
  notify();
}

/**
 * Run the announced round — on its day, or at once with „Jetzt schon"
 * (`now: true`). Each original is checked again: still here, still proven in
 * the own cloud; what fails a check simply stays. Returns how many originals
 * left this device.
 */
export async function runMomentKeepRound(opts: { now?: boolean } = {}, deps: MomentKeepDeps = defaultDeps()): Promise<number> {
  if (!(await deps.cloudReady())) return 0;
  const round = await readRound();
  if (!round) return 0;
  const now = deps.now();
  if (!opts.now && localDay(now) < round.day) return 0;
  const inCloud = await deps.ownIdsInCloud();
  // The listing failed or is empty: nothing is proven — the round stays and tries again.
  if (inCloud.size === 0) return 0;
  const { warmIds } = await candidates();
  let reduced = 0;
  const toArchive: string[] = [];
  for (const it of round.items) {
    if (round.kept.includes(it.year) || !inCloud.has(it.mediaId)) continue;
    if (!(await reduceMomentOriginalToCloud(it.mediaId))) continue;
    reduced++;
    const warm = warmIds.get(it.mediaId);
    if (warm) toArchive.push(warm);
  }
  await archiveWarmMoments(toArchive);
  await endRound(now);
  return reduced;
}

/** The background step after a backup run and on opening „Alle Momente": run what is due, announce what comes. */
export async function tendMomentKeep(deps: MomentKeepDeps = defaultDeps()): Promise<void> {
  try {
    await runMomentKeepRound({}, deps);
    await planMomentKeepRound(deps);
  } catch {
    /* not cleaning up is always the safe side */
  }
}
