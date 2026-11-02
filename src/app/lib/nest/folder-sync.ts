/**
 * Folder sync (4225z/A, CEO 4225af; card 10 10.61) — a folder on this device
 * mirrored into the Nest, „Behalten" (here and in the Nest) or „Nur im Nest"
 * (listed, no space here once the Nest proved it holds the file).
 *
 * The rules are the core's (`core/src/cards/cloud/folder_sync.rs`, card 10
 * part `folderSync`): which files need hashing, and the plan — what goes up,
 * comes down, is deleted where, and which local copy may go. This file only
 * carries the plan out, against two pairs of hands:
 *   * the shell (`FolderShell`): the folder on this device — Windows/Linux
 *     (Tauri), Mac (Swift), Android (SAF) each bring their own (4225ah–aj);
 *   * the Nest (`nest-byte-transport.ts` folder methods).
 *
 * One round of one folder (`syncFolderOnce`):
 *   1. list the folder, hash what the core names (new or changed files),
 *   2. read the Nest's list of this folder,
 *   3. under „Nur im Nest" ask the Nest for its proof of every file whose
 *      content it lists unchanged (the read-back the CEO rule asks for),
 *   4. ask the core for the plan, carry it out — each step on its own; a
 *      failed step stays undone and comes again next round,
 *   5. keep as the new state what both sides agree on now.
 * A local copy goes ONLY through the plan's `dropLocal`, i.e. only with the
 * Nest's proof for exactly that content — never because an upload "went".
 */
import { CoreCard, queryCard, whenCards } from "@/app/lib/core/app-core";
import { localKey, localKeyFamily, readLocal, writeLocal } from "@/app/lib/local-store";
import { sha256HexOfBlob } from "@/app/lib/sha256-stream";
import { getNestByteTransport, type NestFolderEntry } from "@/app/lib/nest/nest-byte-transport";

export type FolderSyncMode = "keep" | "nestOnly";

/** One file as the shell sees it (relative path, `/`-separated). */
export interface LocalFile { path: string; size: number; mtime: number }

/** The folder on this device — one per platform (4225ah–aj). */
export interface FolderShell {
  /** Every file below the folder, recursively, with relative paths. */
  list(root: string): Promise<LocalFile[]>;
  read(root: string, path: string): Promise<Blob>;
  write(root: string, path: string, blob: Blob): Promise<void>;
  remove(root: string, path: string): Promise<void>;
  /** Free bytes on the folder's disk, null = unknown. */
  freeSpace(root: string): Promise<number | null>;
  /** Changes in the folder (a debounce is the caller's); returns the stop. */
  watch?(root: string, onChange: () => void): () => void;
  /** The system's folder picker; null = cancelled. */
  pick(): Promise<{ root: string; name: string } | null>;
}

/** A folder this device syncs. */
export interface SyncedFolder {
  /** Stable id, the Nest's folder key. */
  id: string;
  /** The name shown (the folder's own name). */
  name: string;
  /** Where it lies on this device (the shell's handle: a path, a bookmark, a tree URI). */
  root: string;
  mode: FolderSyncMode;
  /** The switch in the card: off = not synced, nothing touched. */
  on: boolean;
  /** The Nest it goes to. */
  nestUrl: string;
}

const FOLDERS_KEY = localKey("aregoland_folder_sync", {
  stays: "device",
  why: "Welche Ordner DIESES Geräts in den Nest abgeglichen werden — ihre Orte gibt es nur auf diesem Gerät.",
});
const STATE_KEY = localKeyFamily("aregoland_folder_sync_state.", {
  stays: "device",
  why: "Welche Dateien eines abgeglichenen Ordners zuletzt mit dem Nest übereinstimmten — der Stand dieses Geräts.",
});

export function loadFolders(): SyncedFolder[] {
  try {
    const raw = JSON.parse(readLocal(FOLDERS_KEY) || "[]") as unknown;
    return Array.isArray(raw) ? raw.filter((f): f is SyncedFolder => !!f && typeof (f as SyncedFolder).id === "string") : [];
  } catch {
    return [];
  }
}

export function saveFolders(list: SyncedFolder[]): boolean {
  return writeLocal(FOLDERS_KEY, JSON.stringify(list));
}

function loadState(id: string): NestFolderEntry[] {
  try {
    const raw = JSON.parse(readLocal(STATE_KEY(id)) || "[]") as unknown;
    return Array.isArray(raw) ? raw as NestFolderEntry[] : [];
  } catch {
    return [];
  }
}

function saveState(id: string, entries: NestFolderEntry[]): void {
  writeLocal(STATE_KEY(id), JSON.stringify(entries));
}

/**
 * Forget what this device last agreed with the Nest for one folder (4237). The
 * next round then takes both sides as they are: what only one side has goes to
 * the other, nothing is deleted anywhere. Needed when the switch comes back on
 * (what happened while it was off is no deletion) and when „Nur im Nest" turns
 * into „Behalten" (the files only in the Nest are in the state; under
 * „Behalten" that would read as „deleted here" and empty the Nest).
 */
export function forgetFolderState(id: string): void {
  writeLocal(STATE_KEY(id), "[]");
}

/** A new folder id (url-safe, 22 characters). */
export function newFolderId(): string {
  const b = crypto.getRandomValues(new Uint8Array(16));
  return btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

const core = <T>(q: string, input: unknown): T =>
  JSON.parse(queryCard<string>(CoreCard.Cloud, { folderSync: { q, input: JSON.stringify(input) } })) as T;

export interface FolderPlan {
  upload: { path: string; hash: string }[];
  download: { path: string; hash: string }[];
  deleteLocal: string[];
  deleteNest: string[];
  dropLocal: string[];
  alias: NestFolderEntry[];
  refused: string[];
}

/** What one round did — for the card's line and the tests. */
export interface FolderRoundResult {
  ok: boolean;
  /** Nest not reachable (nothing was changed). */
  unreachable?: boolean;
  uploaded: number;
  downloaded: number;
  deletedHere: number;
  deletedInNest: number;
  dropped: number;
  failed: string[];
  refused: string[];
}

const mimeOf = (path: string) => {
  const ext = path.split(".").pop()?.toLowerCase() ?? "";
  return ({ jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", heic: "image/heic", mp4: "video/mp4", mov: "video/quicktime", pdf: "application/pdf", txt: "text/plain" } as Record<string, string>)[ext] ?? "application/octet-stream";
};

/** One round for one folder (see the head of this file). Never throws. */
export async function syncFolderOnce(folder: SyncedFolder, shell: FolderShell, device = ""): Promise<FolderRoundResult> {
  const out: FolderRoundResult = { ok: false, uploaded: 0, downloaded: 0, deletedHere: 0, deletedInNest: 0, dropped: 0, failed: [], refused: [] };
  if (!folder.on) return { ...out, ok: true };
  // The plan is the cards module's (card 0.134.5): the round waits until it
  // stands (whenCards retries by itself); nothing is touched before.
  try { await whenCards(); } catch { out.failed.push("(core)"); return out; }
  const t = getNestByteTransport();
  const url = folder.nestUrl;
  const state = loadState(folder.id);

  // 1. The folder, hashed where the core says so.
  let files: LocalFile[];
  try { files = await shell.list(folder.root); } catch { out.failed.push("(list)"); return out; }
  const toHash = new Set(core<string[]>("needsHash", { local: files, state }));
  const local: (LocalFile & { hash?: string })[] = [];
  for (const f of files) {
    if (!toHash.has(f.path)) { local.push(f); continue; }
    try { local.push({ ...f, hash: await sha256HexOfBlob(await shell.read(folder.root, f.path)) }); }
    catch { out.failed.push(f.path); }
  }

  // 2. The Nest's list.
  const nest = await t.folderEntries(url, folder.id);
  if (!nest) return { ...out, unreachable: true };

  // 3. Proof for what could go („Nur im Nest" only — nothing else drops).
  const proved: string[] = [];
  if (folder.mode === "nestOnly") {
    const byPath = new Map(nest.map((e) => [e.path, e.hash]));
    const known = new Map(state.map((e) => [e.path, e]));
    for (const l of local) {
      const s = known.get(l.path);
      const h = l.hash ?? (s && s.size === l.size && s.mtime === l.mtime ? s.hash : undefined);
      if (h && byPath.get(l.path) === h && !proved.includes(h) && await t.folderProves(url, h)) proved.push(h);
    }
  }

  // 4. The plan, step by step.
  const plan = core<FolderPlan>("plan", { mode: folder.mode, local, nest, state, proved });
  out.refused = plan.refused;
  const sizeOf = new Map(local.map((l) => [l.path, l]));
  const put: NestFolderEntry[] = [];
  for (const u of plan.upload) {
    const l = sizeOf.get(u.path);
    try {
      const blob = await shell.read(folder.root, u.path);
      const okUp = await t.folderUpload(url, { hash: u.hash, name: u.path.split("/").pop() || u.path, mime: mimeOf(u.path), blob });
      if (!okUp) { out.failed.push(u.path); continue; }
      put.push({ path: u.path, hash: u.hash, size: l?.size ?? blob.size, mtime: l?.mtime ?? 0 });
      out.uploaded++;
    } catch { out.failed.push(u.path); }
  }
  put.push(...plan.alias);
  if (put.length || plan.deleteNest.length) {
    const changed = await t.folderChange(url, folder.id, { name: folder.name, device, put, remove: plan.deleteNest });
    if (!changed) out.failed.push("(list)");
    else {
      out.deletedInNest += changed.removed;
      for (const m of changed.missing) out.failed.push(m);
    }
  }
  for (const d of plan.download) {
    try {
      const blob = await t.folderDownload(url, d.hash);
      if (!blob) { out.failed.push(d.path); continue; }
      await shell.write(folder.root, d.path, blob);
      out.downloaded++;
    } catch { out.failed.push(d.path); }
  }
  for (const path of plan.deleteLocal) {
    try { await shell.remove(folder.root, path); out.deletedHere++; } catch { out.failed.push(path); }
  }
  for (const path of plan.dropLocal) {
    try { await shell.remove(folder.root, path); out.dropped++; } catch { out.failed.push(path); }
  }

  // 5. The new state: what both sides agree on now.
  const after = await t.folderEntries(url, folder.id);
  if (after) {
    let nowFiles: LocalFile[] = [];
    try { nowFiles = await shell.list(folder.root); } catch { /* keep the old state */ }
    const hashOf = new Map<string, string>();
    for (const l of local) if (l.hash) hashOf.set(l.path, l.hash);
    for (const s of state) if (!hashOf.has(s.path)) hashOf.set(s.path, s.hash);
    for (const d of plan.download) hashOf.set(d.path, d.hash);
    const here = new Map(nowFiles.map((f) => [f.path, f]));
    const next: NestFolderEntry[] = [];
    for (const e of after) {
      const f = here.get(e.path);
      if (f && hashOf.get(e.path) === e.hash) next.push({ path: e.path, hash: e.hash, size: f.size, mtime: f.mtime });
      // „Nur im Nest": not here and listed there is the agreed state.
      else if (!f && folder.mode === "nestOnly") next.push(e);
    }
    saveState(folder.id, next);
  }
  out.ok = out.failed.length === 0;
  return out;
}
