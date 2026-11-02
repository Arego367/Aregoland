/**
 * A synced folder's Nest list as folders and files (4237g; card 10 10.61) —
 * what the Nest's Dokumente page shows on one level. Paths are relative and
 * `/`-separated as the device listed them (folder-sync.ts).
 */
import type { NestFolderEntry } from "@/app/lib/nest/nest-byte-transport";

/** What lies directly in `sub` of a folder: its subfolders (with their file count) and its files. */
export function folderLevel(entries: NestFolderEntry[], sub: string[], lang = "de"): { dirs: { name: string; count: number }[]; files: NestFolderEntry[] } {
  const prefix = sub.length ? sub.join("/") + "/" : "";
  const dirs = new Map<string, number>();
  const files: NestFolderEntry[] = [];
  for (const e of entries) {
    if (!e.path.startsWith(prefix)) continue;
    const rest = e.path.slice(prefix.length);
    const cut = rest.indexOf("/");
    if (cut < 0) files.push(e);
    else dirs.set(rest.slice(0, cut), (dirs.get(rest.slice(0, cut)) ?? 0) + 1);
  }
  return {
    dirs: [...dirs].map(([name, count]) => ({ name, count })).sort((a, b) => a.name.localeCompare(b.name, lang)),
    files: files.sort((a, b) => a.path.localeCompare(b.path, lang)),
  };
}

