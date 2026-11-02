/**
 * Where a synced folder lies (4239; card 10 10.61) — a root is the shell's
 * handle: a path on the PC and the Mac, a tree URI on Android
 * (`content://com.android.externalstorage.documents/tree/primary%3ADCIM`).
 */

/** An Android tree URI as its provider and decoded document id; null for a path. */
function treeOf(root: string): { store: string; id: string } | null {
  const m = /^(content:\/\/[^/]+)\/tree\/([^/]+)/.exec(root);
  if (!m) return null;
  try { return { store: m[1], id: decodeURIComponent(m[2]) }; } catch { return null; }
}

/**
 * The place shown in the card. A path is itself; a tree is the place inside the
 * storage it names (`…/tree/primary%3ADCIM%2FCamera` → `DCIM/Camera`); a memory
 * card keeps its volume (`1A2B-3C4D:Music`).
 */
export function folderPlace(root: string): string {
  const t = treeOf(root);
  if (!t) return root;
  return t.id.startsWith("primary:") ? t.id.slice("primary:".length) || "/" : t.id;
}

/**
 * Does root `a` lie inside root `b`? Two Android trees nest by their document
 * ids (`primary:DCIM` holds `primary:DCIM/Camera`, `primary:` the whole
 * storage), not by their encoded URIs; a tree and a path never nest.
 */
export function folderInside(a: string, b: string): boolean {
  const ta = treeOf(a), tb = treeOf(b);
  if (ta || tb) {
    if (!ta || !tb || ta.store !== tb.store) return false;
    const pre = tb.id.endsWith(":") ? tb.id : tb.id + "/";
    return ta.id !== tb.id && ta.id.startsWith(pre);
  }
  const sep = /[\\/]$/.test(b) ? b : b + (b.includes("\\") ? "\\" : "/");
  return a.startsWith(sep);
}
