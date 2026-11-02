/**
 * The folder hands of the Windows/Linux shell (4237; card 10 10.61) and of the
 * Mac shell (4238) — the `FolderShell` of `folder-sync.ts` over the shell's
 * `folder_*` commands (`desktop/src-tauri/src/folder_sync.rs`; on the Mac
 * `native/ios/AregolandShell/FolderHands.swift`, the same names and answers).
 *
 * The shell holds which folders the person picked in its own dialog and
 * reaches nothing else; a root here is the path that dialog gave. Bytes cross
 * the IPC border as base64 in pieces (the 958e lesson: never one array for a
 * whole file). A download is written beside the file and put in place only
 * when whole (`folder_write_done`).
 *
 * The watch looks at one stamp of the folder every few seconds
 * (`folder_stamp`) — no file watcher crate in the shell; the Mac answers it
 * from FSEvents and lists again only after the folder moved.
 */
import { isTauri } from "@/app/lib/tauri-bridge";
import { isNativeShell } from "@/app/lib/native/bridge";
import { binaryStringToBytes, bytesToBase64 } from "@/app/lib/wire-frame";
import type { FolderShell, LocalFile } from "@/app/lib/nest/folder-sync";

/** Raw bytes per IPC piece (same size as the PC cloud's, tauri-bridge.ts). */
const PIECE_BYTES = 8 * 1024 * 1024;
/** How often the watch looks at the folder's stamp. */
const WATCH_MS = 10_000;

async function invoke<T>(cmd: string, args: Record<string, unknown> = {}): Promise<T> {
  const core = await import("@tauri-apps/api/core");
  return core.invoke<T>(cmd, args);
}

/** True in the Windows/Linux shell and the Mac app (its `shell_info` is null), not on the phone. */
export function isDesktopFolderShell(): boolean {
  return isTauri() && !isNativeShell();
}

/** Does this shell know folder sync? An older one has no `folder_*` command. */
export async function desktopFolderSupported(): Promise<boolean> {
  if (!isDesktopFolderShell()) return false;
  try {
    await invoke<string[]>("folder_roots");
    return true;
  } catch {
    return false;
  }
}

/** The folder no longer synced: the shell lets go of it (nothing on disk changes). */
export async function forgetDesktopFolder(root: string): Promise<void> {
  await invoke<void>("folder_forget", { root });
}

export function desktopFolderShell(pickTitle: string): FolderShell {
  return commandFolderShell(invoke, pickTitle, WATCH_MS);
}

/** How a shell's `folder_*` command is reached (host command here, plugin command on Android). */
export type FolderInvoke = <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>;

/**
 * The `FolderShell` over any shell that answers the `folder_*` commands with
 * the PC's names and answers — the PC and the Mac directly, the Android app
 * as plugin commands (4239, `folder-shell-android.ts`). [watchMs] is how often
 * the watch looks at the stamp.
 */
export function commandFolderShell(invoke: FolderInvoke, pickTitle: string, watchMs: number): FolderShell {
  return {
    async list(root) {
      return invoke<LocalFile[]>("folder_list", { root });
    },
    async read(root, path) {
      const parts: Uint8Array[] = [];
      let offset = 0;
      for (;;) {
        const b64 = await invoke<string>("folder_read_chunk", { root, path, offset, len: PIECE_BYTES });
        const part = binaryStringToBytes(atob(b64));
        if (part.length) parts.push(part);
        offset += part.length;
        if (part.length < PIECE_BYTES) break;
      }
      return new Blob(parts as BlobPart[]);
    },
    async write(root, path, blob) {
      let offset = 0;
      do {
        const slice = new Uint8Array(await blob.slice(offset, offset + PIECE_BYTES).arrayBuffer());
        await invoke<void>("folder_write_chunk", { root, path, dataB64: bytesToBase64(slice), append: offset > 0 });
        offset += PIECE_BYTES;
      } while (offset < blob.size);
      await invoke<void>("folder_write_done", { root, path });
    },
    async remove(root, path) {
      await invoke<void>("folder_remove", { root, path });
    },
    async freeSpace(root) {
      try {
        return await invoke<number | null>("folder_free_space", { root });
      } catch {
        return null;
      }
    },
    watch(root, onChange) {
      let last: string | null = null;
      let stopped = false;
      const look = async () => {
        try {
          const stamp = await invoke<string>("folder_stamp", { root });
          if (stopped) return;
          if (last !== null && stamp !== last) onChange();
          last = stamp;
        } catch { /* folder away for now — look again next time */ }
      };
      void look();
      const id = setInterval(() => { void look(); }, watchMs);
      return () => { stopped = true; clearInterval(id); };
    },
    async pick() {
      return invoke<{ root: string; name: string } | null>("folder_pick", { title: pickTitle });
    },
  };
}
