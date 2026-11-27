/**
 * When folder sync runs on this device (4237; card 10 10.61) — the rounds of
 * `syncFolderOnce` for every switched-on folder, one round at a time:
 *   * at the start of the app, then every 15 minutes,
 *   * a few seconds after the shell's watch saw the folder move,
 *   * right away when the card adds a folder, switches one on or changes its mode,
 *   * again after a round that did not finish (Nest not reachable, a file that
 *     failed): after 1 minute, then doubling up to the 15-minute beat (4238r —
 *     the first round of a new folder hit a Nest that still refused the Mac app,
 *     and the folder waited 15 minutes although the Nest answered a minute later).
 * The shell is the Windows/Linux one or the Mac app's (`folder-shell-desktop.ts`,
 * 4238 answers the same commands); Android brings its own with 4239. Nothing
 * runs where no shell answers.
 *
 * It also keeps, per folder, what the card shows: the bytes lying here, the
 * free space of the disk, the last round's result. Changes are announced with
 * `FOLDER_SYNC_CHANGED_EVENT`.
 */
import { getOwnDeviceName } from "@/app/auth/identity";
import i18n from "@/i18n/i18n";
import {
  forgetFolderState, loadFolders, newFolderId, saveFolders, syncFolderOnce,
  type FolderRoundResult, type FolderShell, type FolderSyncMode, type SyncedFolder,
} from "@/app/lib/nest/folder-sync";
import { desktopFolderShell, desktopFolderSupported } from "@/app/lib/nest/folder-shell-desktop";
import { androidFolderShell, androidFolderSupported, isAndroidFolderShell } from "@/app/lib/nest/folder-shell-android";
import { folderInside } from "@/app/lib/nest/folder-place";
import { logDiag } from "@/app/lib/diagnostics";
import { CoreCard, queryCard, whenCards } from "@/app/lib/core/app-core";

// 4459h: the retry waits and the add checks are card 10's (part `nestSeal`,
// cards module); this file keeps the shells, the timers and the store.
const ask = <T>(q: string, args: Record<string, unknown> = {}): T => queryCard<T>(CoreCard.Cloud, { nestSeal: { q, ...args } });

export const FOLDER_SYNC_CHANGED_EVENT = "aregoland:folder-sync-changed";

const ROUND_EVERY_MS = 15 * 60_000;
const AFTER_CHANGE_MS = 4_000;
/** While a round runs, the card's numbers are measured again this often (4239aj). */
const LIVE_MEASURE_MS = 20_000;
/** The first wait after a round that did not finish; it doubles up to ROUND_EVERY_MS (the core's, `limits`). */
export const RETRY_FIRST_MS = 60_000;

export interface FolderStatus {
  running: boolean;
  /** Bytes of the files lying here now (null = not listed yet). */
  hereBytes: number | null;
  /** Free bytes on the folder's disk (null = not measured). */
  freeBytes: number | null;
  last?: FolderRoundResult;
  lastAt?: number;
}

let shell: FolderShell | null = null;
let started = false;
let supported: Promise<boolean> | null = null;
const status = new Map<string, FolderStatus>();
const watches = new Map<string, () => void>();
const timers = new Map<string, ReturnType<typeof setTimeout>>();
const pending = new Set<string>();
/** Per folder: the wait before the next try after an unfinished round, and its timer. */
const retryWait = new Map<string, number>();
const retryTimers = new Map<string, ReturnType<typeof setTimeout>>();
let chain: Promise<void> = Promise.resolve();

function announce(): void {
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(FOLDER_SYNC_CHANGED_EVENT));
}

/** Does this device have folder hands at all (the card shows only then)? */
export function folderSyncAvailable(): Promise<boolean> {
  // 4239: the Android app answers the same commands as plugin commands.
  supported ??= isAndroidFolderShell() ? androidFolderSupported() : desktopFolderSupported();
  return supported;
}

function hands(): FolderShell {
  shell ??= isAndroidFolderShell() ? androidFolderShell() : desktopFolderShell(i18n.t("cloud.nestPage.folderAdd"));
  return shell;
}

export function folderStatus(id: string): FolderStatus {
  return status.get(id) ?? { running: false, hereBytes: null, freeBytes: null };
}

function setStatus(id: string, patch: Partial<FolderStatus>): void {
  status.set(id, { ...folderStatus(id), ...patch });
  announce();
}

/** Lists the folder and measures its disk — what the card shows. */
async function measure(f: SyncedFolder): Promise<void> {
  const s = hands();
  let hereBytes: number | null = null;
  try { hereBytes = (await s.list(f.root)).reduce((n, x) => n + x.size, 0); } catch { /* folder away */ }
  const freeBytes = await s.freeSpace(f.root).catch(() => null);
  setStatus(f.id, { hereBytes, freeBytes });
}

/** Measures every folder of one Nest (the card opens). */
export async function measureFolders(nestUrl: string): Promise<void> {
  if (!(await folderSyncAvailable())) return;
  for (const f of loadFolders().filter((x) => x.nestUrl === nestUrl)) await measure(f);
}

/** One round for this folder, after the ones already waiting. */
export function syncFolderSoon(id: string): void {
  if (pending.has(id)) return;
  pending.add(id);
  chain = chain.then(async () => {
    pending.delete(id);
    const f = loadFolders().find((x) => x.id === id);
    if (!f || !f.on) return;
    setStatus(id, { running: true });
    // 4239aj: the card's numbers move while a round runs, not only after it
    // (200 photos took ten minutes on the Galaxy, the card read „0 B hier" all
    // along): measured before the round and then every LIVE_MEASURE_MS — each
    // measure announces, and the Nest page reads its own numbers again on that.
    await measure(f);
    const live = setInterval(() => { void measure(f); }, LIVE_MEASURE_MS);
    const last = await syncFolderOnce(f, hands(), getOwnDeviceName()).catch((): FolderRoundResult => ({
      ok: false, uploaded: 0, downloaded: 0, deletedHere: 0, deletedInNest: 0, dropped: 0, failed: ["(round)"], refused: [],
    })).finally(() => clearInterval(live));
    setStatus(id, { running: false, last, lastAt: Date.now() });
    // 4237r: counts only, never a path or a name (probe „cloud", off by default).
    logDiag("cloud", "folder-round", `ok=${last.ok ? 1 : 0} unreachable=${last.unreachable ? 1 : 0} notNest=${last.notNest ? 1 : 0} up=${last.uploaded} down=${last.downloaded} delHere=${last.deletedHere} delNest=${last.deletedInNest} dropped=${last.dropped} failed=${last.failed.length} refused=${last.refused.length}`);
    afterRound(id, last.ok, (ms) => setTimeout(() => { retryTimers.delete(id); syncFolderSoon(id); }, ms));
    await measure(f);
  });
}

/**
 * After a round (4238r): one that finished ends the retries; one that did not
 * plans the next try — 1 minute, then each wait doubled, at most the beat.
 * Returns the wait planned (null = none). `schedule` is the timer (a test's own).
 */
export function afterRound(
  id: string,
  ok: boolean,
  schedule: (ms: number) => ReturnType<typeof setTimeout>,
): number | null {
  const old = retryTimers.get(id);
  if (old) { clearTimeout(old); retryTimers.delete(id); }
  const wait = ask<number | null>("retry", { ok, prev: retryWait.get(id) });
  if (wait === null) { retryWait.delete(id); return null; }
  retryWait.set(id, wait);
  retryTimers.set(id, schedule(wait));
  return wait;
}

/** Watches exactly the switched-on folders. */
function rewatch(): void {
  const on = new Map(loadFolders().filter((f) => f.on).map((f) => [f.id, f]));
  for (const [id, stop] of watches) {
    if (!on.has(id)) { stop(); watches.delete(id); }
  }
  for (const [id, f] of on) {
    if (watches.has(id)) continue;
    const stop = hands().watch?.(f.root, () => {
      const t = timers.get(id);
      if (t) clearTimeout(t);
      timers.set(id, setTimeout(() => { timers.delete(id); syncFolderSoon(id); }, AFTER_CHANGE_MS));
    });
    if (stop) watches.set(id, stop);
  }
}

/** At the start of the app (BackgroundPiece): rounds, watch, the 15-minute beat. */
export async function startFolderSync(): Promise<void> {
  if (started || !(await folderSyncAvailable())) return;
  started = true;
  rewatch();
  const all = () => { for (const f of loadFolders()) if (f.on) syncFolderSoon(f.id); };
  all();
  setInterval(all, ROUND_EVERY_MS);
}

function change(id: string, patch: Partial<SyncedFolder>): boolean {
  const list = loadFolders();
  const i = list.findIndex((f) => f.id === id);
  if (i < 0) return false;
  list[i] = { ...list[i], ...patch };
  if (!saveFolders(list)) return false;
  rewatch();
  announce();
  return true;
}

/** The switch. Off touches nothing; on starts fresh (see `forgetFolderState`). */
export function setFolderOn(id: string, on: boolean): boolean {
  if (on) forgetFolderState(id);
  if (!change(id, { on })) return false;
  if (on) syncFolderSoon(id);
  return true;
}

/** „Behalten" / „Nur im Nest". Into „Behalten" the state is forgotten, so nothing in the Nest reads as deleted. */
export function setFolderMode(id: string, mode: FolderSyncMode): boolean {
  if (mode === "keep") forgetFolderState(id);
  if (!change(id, { mode })) return false;
  syncFolderSoon(id);
  return true;
}

export type AddFolderResult =
  | { kind: "added"; folder: SyncedFolder }
  | { kind: "cancelled" }
  | { kind: "already" }
  | { kind: "nested" }
  | { kind: "failed" };

/** „Ordner hinzufügen": the system's picker, then the folder joins as „Behalten", switched on. */
export async function addFolder(nestUrl: string): Promise<AddFolderResult> {
  if (!(await folderSyncAvailable())) return { kind: "failed" };
  await whenCards();
  // 4237r: a pick that never answered left no trace (Windows, C:\kz) — start and
  // end go to the probe „cloud" (the outcome and the shell's error code, no path).
  logDiag("cloud", "folder-pick", "start");
  let picked: { root: string; name: string } | null;
  try { picked = await hands().pick(); } catch (err) {
    logDiag("cloud", "folder-pick", `failed ${pickErrorCode(err)}`);
    return { kind: "failed" };
  }
  if (!picked) { logDiag("cloud", "folder-pick", "cancelled"); return { kind: "cancelled" }; }
  const list = loadFolders();
  // Where the roots lie is the platform's (`folderInside`); what follows, the core's.
  const rows = list.map((f) => ({ root: f.root, inside: folderInside(picked.root, f.root), holds: folderInside(f.root, picked.root) }));
  const kind = ask<"already" | "nested" | null>("addCheck", { root: picked.root, folders: JSON.stringify(rows) });
  if (kind === "already") { logDiag("cloud", "folder-pick", "already"); return { kind: "already" }; }
  if (kind === "nested") {
    logDiag("cloud", "folder-pick", "nested");
    return { kind: "nested" };
  }
  const folder = JSON.parse(ask<string>("newFolder", { id: newFolderId(), name: picked.name, root: picked.root, nestUrl })) as SyncedFolder;
  if (!saveFolders([...list, folder])) { logDiag("cloud", "folder-pick", "failed store"); return { kind: "failed" }; }
  logDiag("cloud", "folder-pick", "added");
  rewatch();
  announce();
  syncFolderSoon(folder.id);
  return { kind: "added", folder };
}

/** The shell's error code of a refused pick („path_not_a_directory", „pick_panicked" …) — never a path. */
function pickErrorCode(err: unknown): string {
  const m = /^[a-z_]+/.exec(err instanceof Error ? err.message : String(err));
  return m ? m[0].slice(0, 40) : "other";
}
