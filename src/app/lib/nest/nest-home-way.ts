/**
 * 6775 (card 10 10.66, Aras 6604i): the own linked Nest found in the home
 * network under the name it announces, al-nest.local — nobody types an address.
 *
 * WHEN. `nest-auth.ts` asks here once a Nest has no address that works: a
 * stand-in (`nest-<id>.local`, resolves nowhere) or a stored address out of
 * reach (the router gave the Nest a new one). The look runs beside the request:
 * away from home the internet address and the line carry it without waiting.
 *
 * WHO COUNTS. A candidate's open `/nest/health` must name a key that certifies
 * itself and belongs to exactly the Nest looked for; until then nothing but
 * that open question goes to it. In a friend's home al-nest.local is the
 * friend's Nest. The rules (where to ask, whose it is, when to look again) are
 * the core's (`core/src/cards/cloud/nest_home.rs`).
 *
 * WHAT STAYS. The found address lives in memory only: never in the stored list,
 * which travels to the other devices. A change of network forgets it.
 *
 * An https browser page may not fetch http at home: no look there.
 *
 * ANOTHER NEST AT THE STORED ADDRESS (6775x). `al-nest.local` is a different
 * machine in every home, so away from home (or after the names changed hands)
 * another Nest may answer at the address stored for ours. Its open health says
 * so; then the stored address counts as out of reach until the network changes.
 */
import { CoreCard, cardsReady, queryCard, whenCards } from "@/app/lib/core/app-core";
import { logDiag, shortId } from "@/app/lib/diagnostics";
import { NATIVE_NETWORK_TYPE_EVENT, networkTypeLabel, subscribeNetworkType } from "@/app/lib/network-type";
import { searchAllHomeNests } from "@/app/lib/nest/nest-home-search";
import { noteSeal2, seal2For, type Seal2Key } from "@/app/lib/nest/nest-seal2";
import { isTauri } from "@/app/lib/tauri-bridge";

/** Fired on `window` when an own Nest was found at home, or its found address was given up. */
export const NEST_HOME_EVENT = "aregoland-nest-home";

export interface NestAtHome {
  /** The origin requests go to, e.g. `http://192.168.1.20:8765`. */
  origin: string;
  /** What a person reads, e.g. `http://al-nest.local:8765`. */
  shown: string;
  /** The Nest's own key, checked against its device id. */
  key: Seal2Key;
}

interface Look {
  nestId: string;
  found: NestAtHome | null;
  askedAt: number | null;
  misses: number;
  running: Promise<NestAtHome | null> | null;
}

/** By the origin of the Nest's entry (stored or stand-in). */
const looks = new Map<string, Look>();
/** The last diagnosis word per entry — a line only when it changes. */
const said = new Map<string, string>();

/** 6775x: stored addresses where another Nest answers → until when that stands without a new look. */
const anothers = new Map<string, number>();
const ANOTHERS_MS = 5 * 60 * 1000;

type Resolver = (origin: string) => string | null;
let resolver: Resolver | null = null;

/** The byte transport says which own Nest (no guest place) stands behind an entry's origin. */
export function setNestHomeResolver(fn: Resolver | null): void {
  resolver = fn;
}

const flow = <T>(q: string, args: Record<string, unknown> = {}): T => queryCard<T>(CoreCard.Cloud, { nestAuthFlow: { q, ...args } });
const flowJson = <T>(q: string, args: Record<string, unknown> = {}): T => JSON.parse(flow<string>(q, args)) as T;

/** Can this page fetch a plain http address at home at all? */
export function homeWayPossible(): boolean {
  if (isTauri()) return true;
  return typeof location !== "undefined" && location.protocol === "http:";
}

function originOf(url: string): string | null {
  try { return new URL(url).origin; } catch { return null; }
}

/** The entry's look, made anew when another Nest stands behind the origin now. */
function lookOf(origin: string): Look | null {
  const nestId = resolver?.(origin) ?? null;
  if (!nestId) { looks.delete(origin); return null; }
  const had = looks.get(origin);
  if (had && had.nestId === nestId) return had;
  const fresh: Look = { nestId, found: null, askedAt: null, misses: 0, running: null };
  looks.set(origin, fresh);
  return fresh;
}

function announce(): void {
  if (typeof window === "undefined") return;
  try { window.dispatchEvent(new Event(NEST_HOME_EVENT)); } catch { /* no window events here */ }
}

function say(origin: string, nestId: string, word: string): void {
  if (said.get(origin) === word) return;
  said.set(origin, word);
  logDiag("sync", "nest at home", `peer=${shortId(nestId)} ${word}`);
}

/** Where the Nest behind `url` was found at home — null when not (yet). */
export function nestAtHome(url: string): NestAtHome | null {
  const origin = originOf(url);
  return origin ? lookOf(origin)?.found ?? null : null;
}

/** The address a person reads for this entry: the one found at home, else its own. */
export function nestShownAddress(url: string): string {
  return nestAtHome(url)?.shown ?? url;
}

/** The found address carries nothing any more: given up, looked for again after a wait. */
export function forgetNestAtHome(url: string): void {
  const origin = originOf(url);
  const look = origin ? looks.get(origin) : undefined;
  if (!origin || !look?.found) return;
  look.found = null;
  look.misses = 1;
  look.askedAt = Date.now();
  say(origin, look.nestId, "lost");
  announce();
}

/** Another network: what was found belongs to the old one, and every Nest may be looked for at once. */
export function resetNestAtHome(): void {
  const had = [...looks.values()].some((l) => l.found);
  looks.clear();
  anothers.clear();
  if (had) announce();
}

/**
 * Looks for the Nest behind `url` in the home network. Answers at once when it
 * is known or no look is due; `force` (a person is waiting) shortens the wait.
 */
export async function lookForNestAtHome(url: string, force = false): Promise<NestAtHome | null> {
  if (!homeWayPossible()) return null;
  if (!cardsReady()) await whenCards();
  const origin = originOf(url);
  const look = origin ? lookOf(origin) : null;
  if (!origin || !look) return null;
  if (look.found) return look.found;
  if (look.running) return look.running;
  const now = Date.now();
  if (!flow<boolean>("homeDue", { askedAt: JSON.stringify(look.askedAt), misses: look.misses, now, force })) return null;
  look.askedAt = now;
  look.running = search(origin, look)
    .catch(() => null)
    .finally(() => { look.running = null; });
  return look.running;
}

async function openHealth(url: string, timeoutMs: number): Promise<unknown> {
  try {
    const res = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(timeoutMs) });
    return res.ok ? await res.json() : null;
  } catch {
    return null;
  }
}

type Check = { is: "own" | "foreign" | "none"; key: Seal2Key | null };

/** 6775x: does another Nest answer at this stored address, as far as known right now? */
export function addressIsAnothers(origin: string): boolean {
  return anothers.has(origin);
}

/**
 * 6775x: asks the open health at `origin` whose Nest answers there. `true` only
 * when it names a Nest of its own that is not `nestId` — no answer, an
 * unreadable one or a guest's place on that Nest (`?place=`) is no „another".
 * A known answer stands for {@link ANOTHERS_MS}, or until the network changes.
 */
export async function anotherNestAnswers(origin: string, nestId: string): Promise<boolean> {
  if ((anothers.get(origin) ?? 0) > Date.now()) return true;
  const { askMs } = flowJson<{ askMs: number }>("homeLimits");
  const whose = async (path: string): Promise<Check["is"]> => {
    const health = await openHealth(`${origin}${path}`, askMs);
    return flowJson<Check>("homeCheck", { want: nestId, health: JSON.stringify(health ?? null) }).is;
  };
  const other = await whose("/nest/health") === "foreign"
    && await whose(`/nest/health?place=${encodeURIComponent(nestId)}`) !== "own";
  if (other !== anothers.has(origin)) logDiag("sync", "nest address", `peer=${shortId(nestId)} ${other ? "another Nest answers there" : "its own again"}`);
  if (other) anothers.set(origin, Date.now() + ANOTHERS_MS); else anothers.delete(origin);
  return other;
}

async function search(origin: string, look: Look): Promise<NestAtHome | null> {
  // The record's port is the page's; the byte port is the entry's own.
  const stored = new URL(origin);
  const port = stored.protocol === "http:" && stored.port ? Number(stored.port) : 8765;
  const nests = await searchAllHomeNests();
  const candidates = flowJson<Array<{ base: string; shown: string }>>("homeCandidates", { found: JSON.stringify(nests), port });
  const { askMs } = flowJson<{ askMs: number }>("homeLimits");
  const answers = await Promise.all(candidates.map(async (c) => {
    const health = await openHealth(`${c.base}/nest/health`, askMs);
    return { c, v: flowJson<Check>("homeCheck", { want: look.nestId, health: JSON.stringify(health ?? null) }) };
  }));
  // The network (or the Nest behind this entry) changed meanwhile: this answer counts no more.
  if (looks.get(origin) !== look) return null;
  const own = answers.find((a) => a.v.is === "own" && a.v.key);
  const by = nests ? "search" : "name";
  if (!own?.v.key) {
    look.misses += 1;
    const foreign = answers.filter((a) => a.v.is === "foreign").length;
    say(origin, look.nestId, foreign ? `foreign n=${foreign} by=${by}` : `not found by=${by}`);
    return null;
  }
  const key = own.v.key;
  look.misses = 0;
  look.found = { origin: new URL(own.c.base).origin, shown: own.c.shown, key };
  say(origin, look.nestId, `found by=${by}`);
  // The line and the held proof look the key up under the entry itself; it
  // passes the usual checks there (the account's device list too).
  if (!seal2For(origin)) void noteSeal2(origin, { seal2: key });
  announce();
  return look.found;
}

if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
  window.addEventListener("online", resetNestAtHome);
  // `change` also fires for a new speed estimate — only another kind of network counts.
  let kind = networkTypeLabel();
  const changed = () => {
    const now = networkTypeLabel();
    if (now === kind) return;
    kind = now;
    resetNestAtHome();
  };
  window.addEventListener(NATIVE_NETWORK_TYPE_EVENT, changed);
  subscribeNetworkType(changed);
}
