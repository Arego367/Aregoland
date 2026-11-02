/**
 * The folder hands of the Android app (4239; card 10 10.61) — the
 * `FolderShell` of `folder-sync.ts` over the plugin commands
 * `plugin:aregolandnative|folder_*` (desktop/tauri-plugin-aregolandnative,
 * android/.../FolderHands.kt). They carry the PC shell's names and answers,
 * so the hands are the same (`commandFolderShell`); only the way in differs.
 *
 * A root here is the URI of a tree the person picked in the system's folder
 * picker (ACTION_OPEN_DOCUMENT_TREE); Android keeps it as a persisted
 * permission and lets the app reach nothing else.
 *
 * The SAF has no file events: the watch is a re-scan — the app lists the tree
 * and compares one stamp, every minute while the app is open (a listing of a
 * phone folder costs more than the PC's, and the 15-minute round catches the
 * rest anyway).
 */
import { hasTauriAndroidShell, invokeNativePlugin } from "@/app/lib/native/bridge";
import { commandFolderShell } from "@/app/lib/nest/folder-shell-desktop";
import type { FolderShell } from "@/app/lib/nest/folder-sync";

/** How often the watch re-scans a folder on the phone. */
const WATCH_MS = 60_000;

/** Does this phone app know folder sync? An older one has no `folder_*` plugin command. */
export async function androidFolderSupported(): Promise<boolean> {
  if (!hasTauriAndroidShell()) return false;
  try {
    await invokeNativePlugin<string[]>("folder_roots");
    return true;
  } catch {
    return false;
  }
}

export function androidFolderShell(): FolderShell {
  // The system's picker carries no title of ours.
  return commandFolderShell(invokeNativePlugin, "", WATCH_MS);
}

/** True in the Android app (the Tauri phone shell) — where these hands answer. */
export function isAndroidFolderShell(): boolean {
  return hasTauriAndroidShell();
}

/** One `folder_*` command of the Android app, raw (the test mode's guard check). */
export function androidFolderCommand<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  return invokeNativePlugin<T>(cmd, args);
}
