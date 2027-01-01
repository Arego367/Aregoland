/**
 * 4114: the way back between the app's screens.
 *
 * The app switches screens through one state (`currentScreen` in App.tsx) and
 * keeps no browser history. Most screens used to answer back with a fixed
 * target — the start page — so a screen opened from another screen (the
 * calendar from a group's „weitere Termine", a house's tasks from the
 * calendar, …) lost its origin and back landed on the start page.
 *
 * The trail is the list of screens walked since the start page, the open one
 * last. Every screen change goes through {@link trailAfterMove}:
 *   - the start page empties it (it is the bottom of every way back);
 *   - 6050 (Aras: back did not land on the page he came from): any other
 *     screen is added on top, also one walked before. It used to cut the
 *     trail back to that screen, so Menschen → Chat → Settings → Menschen →
 *     back skipped Settings and Chat. The one exception is the screen right
 *     below the open one: going there is the way back (a form's „done" that
 *     returns, A → B → A) and takes the open screen off, so A ↔ B never piles up;
 *   - a back press ({@link trailBack}) cuts the trail to the stop it goes to,
 *     so the next move finds it on top and adds nothing.
 * Back only ever takes stops off — it cannot go round in a circle.
 * The trail keeps at most {@link TRAIL_MAX} stops; the oldest fall away.
 * A stop carries `spot`: what the screen had open when it was left (the open
 * group in the circle, the open house), so back can open it again.
 */

export interface TrailStop<S extends string> {
  screen: S;
  spot?: TrailSpot;
}

/** What a screen had open inside itself when it was left. */
export interface TrailSpot {
  /** Kreis: the group card that was open. */
  groupId?: string | null;
  /** Spaces: the house page that was open (null: the house list). */
  space?: HousePlace | null;
  /**
   * Settings (6050s): the page that was open — its submenu, the module of a
   * module page, and whether it was entered directly (its back then leaves
   * Settings). SettingsScreen checks the names before it opens the page.
   */
  settings?: SettingsPageSpot | null;
}

/**
 * 7196: the open house page as the trail (and the spot of ui-restore.ts) keeps
 * it. SpacesScreen unmounts when left, so everything its own back steps depend
 * on stands here; it checks the ids and the rights before it opens them.
 */
export interface HousePlace {
  spaceId: string;
  tab: string;
  /** The open room of the tab „Chats" and the area shown in it. */
  roomId?: string;
  roomTab?: HouseRoomTab;
  /** The open channel, of the house or of a room. */
  channelId?: string;
  /** „Haus-Speicher" of this node stands in place of the house. */
  storage?: { nodeId: string; label: string };
  /**
   * How the person came into the house: by a link from outside (the page it
   * opened — back from there leaves the house screen, 6050q), or from the house
   * list (null — back walks house page, then list).
   */
  entry: HouseEntry | null;
}

export type HouseRoomTab = "chats" | "files" | "downloads";

/** The page a link from outside opened in a house. */
export interface HouseEntry {
  tab: string;
  channelId: string | null;
}

/** An open settings page as the trail keeps it (6050s). */
export interface SettingsPageSpot {
  submenu: string;
  moduleId: string | null;
  direct: boolean;
  /** The open page of Einstellungen › Alltag (7048). */
  page?: string;
}

/** At most this many stops are kept; the oldest fall away. */
export const TRAIL_MAX = 40;

/** The trail after a screen change to `to`. */
export function trailAfterMove<S extends string>(trail: readonly TrailStop<S>[], to: S, home: S): TrailStop<S>[] {
  if (to === home) return [];
  const n = trail.length;
  if (n > 0 && trail[n - 1].screen === to) return [...trail];
  // Back onto the screen right below: the open one comes off (A → B → A).
  if (n > 1 && trail[n - 2].screen === to) return trail.slice(0, n - 1);
  const next = [...trail, { screen: to }];
  return next.length > TRAIL_MAX ? next.slice(next.length - TRAIL_MAX) : next;
}

/** The trail with the open screen's (last stop's) spot noted, as it is left. */
export function trailWithSpot<S extends string>(trail: readonly TrailStop<S>[], screen: S, spot: TrailSpot | undefined): TrailStop<S>[] {
  const last = trail[trail.length - 1];
  if (!last || last.screen !== screen) return [...trail];
  return [...trail.slice(0, -1), spot ? { screen, spot } : { screen }];
}

/**
 * 6050: one back press — the stop it goes to and the trail it leaves: cut
 * down to that stop, so the move that follows finds it on top. Stops skipped
 * on the way (no longer reachable) go with the open screen. Without a stop,
 * the fallback and an empty trail; the move then lays the fallback as the
 * bottom (4015ag: never above the screen that was left, no loop).
 */
export function trailBack<S extends string>(
  trail: readonly TrailStop<S>[],
  current: S,
  fallback: S,
  reachable: (screen: S) => boolean,
): { stop: TrailStop<S>; trail: TrailStop<S>[] } {
  let at = -1;
  for (let i = trail.length - 1; i >= 0; i--) {
    if (trail[i].screen === current) { at = i; break; }
  }
  for (let i = (at >= 0 ? at : trail.length) - 1; i >= 0; i--) {
    if (trail[i].screen !== current && reachable(trail[i].screen)) return { stop: trail[i], trail: trail.slice(0, i + 1) };
  }
  return { stop: { screen: fallback }, trail: [] };
}

/**
 * 4477apj: the trail without any stop on `screen` — what stood there is gone
 * for good (the chat of a person just removed or blocked), no back leads there.
 */
export function trailWithout<S extends string>(trail: readonly TrailStop<S>[], screen: S): TrailStop<S>[] {
  return trail.filter((stop) => stop.screen !== screen);
}

/**
 * 6050e: a trail read back from storage (ui-restore.ts, after a reload in the
 * same run). Anything that is not a well-formed stop on an allowed screen is
 * dropped, a spot keeps only its known fields, and at most {@link TRAIL_MAX}
 * stops come back — a stale or altered value must never send back to an
 * empty screen.
 */
export function parseTrail<S extends string>(raw: unknown, isScreen: (screen: string) => screen is S): TrailStop<S>[] {
  if (!Array.isArray(raw)) return [];
  const out: TrailStop<S>[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const screen = (item as { screen?: unknown }).screen;
    if (typeof screen !== "string" || !isScreen(screen)) continue;
    const spot = parseSpot((item as { spot?: unknown }).spot);
    out.push(spot ? { screen, spot } : { screen });
  }
  return out.slice(-TRAIL_MAX);
}

function parseSpot(raw: unknown): TrailSpot | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const r = raw as { groupId?: unknown; space?: unknown; settings?: unknown };
  const spot: TrailSpot = {};
  if (typeof r.groupId === "string") spot.groupId = r.groupId;
  const space = parseHousePlace(r.space);
  if (space) spot.space = space;
  const settings = r.settings as { submenu?: unknown; moduleId?: unknown; direct?: unknown } | null | undefined;
  if (settings && typeof settings.submenu === "string" && (settings.moduleId === null || typeof settings.moduleId === "string")) {
    spot.settings = { submenu: settings.submenu, moduleId: settings.moduleId as string | null, direct: settings.direct === true };
  }
  return spot.groupId !== undefined || spot.space !== undefined || spot.settings !== undefined ? spot : undefined;
}

/** 7196: the deep link that opens a noted house page again, as it was left. */
export function houseBackLink(place: HousePlace): { spaceId: string; tab: string; channelId?: string; back: HousePlace } {
  return { spaceId: place.spaceId, tab: place.tab, channelId: place.channelId, back: place };
}

/** 7196: a house page read back from storage — known, well-formed fields only. */
export function parseHousePlace(raw: unknown): HousePlace | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as { [K in keyof HousePlace]?: unknown };
  if (typeof r.spaceId !== "string" || typeof r.tab !== "string") return null;
  const entry = r.entry as { tab?: unknown; channelId?: unknown } | null | undefined;
  const place: HousePlace = {
    spaceId: r.spaceId,
    tab: r.tab,
    entry: entry && typeof entry.tab === "string"
      ? { tab: entry.tab, channelId: typeof entry.channelId === "string" ? entry.channelId : null }
      : null,
  };
  if (typeof r.roomId === "string") place.roomId = r.roomId;
  if (r.roomTab === "chats" || r.roomTab === "files" || r.roomTab === "downloads") place.roomTab = r.roomTab;
  if (typeof r.channelId === "string") place.channelId = r.channelId;
  const storage = r.storage as { nodeId?: unknown; label?: unknown } | null | undefined;
  if (storage && typeof storage.nodeId === "string" && typeof storage.label === "string") {
    place.storage = { nodeId: storage.nodeId, label: storage.label };
  }
  return place;
}

/**
 * 6050l: where back out of a page of the Wolke goes (Vision 1B.2A.3V.4A —
 * one step back, to where the page was opened from).
 *
 * The Wolke opens its pages (this phone, „Geräte & Sicherung", a Nest page,
 * „Nest hinzufügen", „Hinzufügen") one at a time beside its folders. Back used
 * to close the page and show the folders, always — also when the page was
 * opened from another Wolke page („Hinzufügen" → „Gerät verbinden", „Geräte"
 * → a Nest) or from outside the Wolke (Mein Konto › Geräte, a toast, a Nest
 * notice), where the person never saw the folders.
 *
 * `from` is the list of Wolke pages the open one was opened from, the nearest
 * last; `enteredDirect` says the first page was entered from outside.
 */

/** A Wolke page another page can be opened from. */
export type CloudSubPage = "add" | "devices";

export interface CloudBackStep {
  /** Reopen this page, leave the Wolke („outside"), or show the folders („folders"). */
  to: CloudSubPage | "outside" | "folders";
  /** What stays of `from` after the step. */
  rest: CloudSubPage[];
}

export function cloudSubBack(from: readonly CloudSubPage[], enteredDirect: boolean): CloudBackStep {
  if (from.length > 0) return { to: from[from.length - 1], rest: from.slice(0, -1) };
  return { to: enteredDirect ? "outside" : "folders", rest: [] };
}
