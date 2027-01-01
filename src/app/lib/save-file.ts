/**
 * 7166: a file the person saves, and what the app says of it.
 *
 * Every place that saves a file goes through here. The file stays on the device: it
 * is a download of the page and is sent nowhere. How it ended is asked from the app
 * (native/saves.ts). A browser, and an older app, does not know it; then nothing is
 * said, never a guess.
 */
import { useCallback, useMemo, useRef, useState, type MouseEvent } from 'react';
import { saveEnded, type SaveEnd } from '@/app/lib/native/saves';
import { isTauri } from '@/app/lib/tauri-bridge';

/** The address must outlive the click: nobody tells when a browser has read it. */
const ADDRESS_MS = 30_000;

export interface SavedFile {
  /** The address it was saved from; the app knows the folder by it. */
  url: string;
  end: SaveEnd;
  /** Several files were saved at once; one sentence stands for all of them. */
  several?: boolean;
}

/** Saves a file under its name and waits for the end, where the app learns it. */
export async function saveFile(file: Blob | Promise<Blob>, name: string): Promise<SavedFile> {
  let blob: Blob;
  try {
    blob = await file;
  } catch (e) {
    console.warn('[save] a file could not be read', e);
    return { url: '', end: { kind: 'failed' } };
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  const end = await saveEnded(url);
  if (end) URL.revokeObjectURL(url);
  else setTimeout(() => URL.revokeObjectURL(url), ADDRESS_MS);
  return { url, end };
}

/** Files that belong together: saved only when all are, not saved when one is not. */
export async function saveFiles(files: ReadonlyArray<File>): Promise<SavedFile> {
  const saved = await Promise.all(files.map((f) => saveFile(f, f.name)));
  const not = saved.find((s) => s.end?.kind === 'refused') ?? saved.find((s) => s.end?.kind === 'failed');
  if (not) return not;
  return { url: saved[0].url, end: saved.every((s) => s.end) ? saved[0].end : undefined, several: true };
}

/** What stands at a place that saves (FileSaveResult). */
export interface FileSaveShown extends SavedFile {
  end: NonNullable<SaveEnd>;
}

export interface FileSaves {
  /** What is said at this row or button. */
  at: (key: string) => FileSaveShown | null;
  /** Saves, and says at `key` how it ended. */
  save: (key: string, file: Blob | Promise<Blob>, name: string) => Promise<void>;
  /** Shows an end learned elsewhere. */
  show: (key: string, saved: SavedFile) => void;
  /** For a link with `download`: a browser follows it itself, an app saves here and says the end. */
  link: (key: string) => (e: MouseEvent<HTMLAnchorElement>) => void;
  /** What was said goes: the person starts again. */
  clear: () => void;
}

/** One screen's saves: the last one is said, at the place it was started from. */
export function useFileSaves(): FileSaves {
  const [shown, setShown] = useState<(FileSaveShown & { key: string }) | null>(null);
  const turn = useRef(0);
  const clear = useCallback(() => {
    turn.current += 1;
    setShown(null);
  }, []);
  const show = useCallback((key: string, { url, end, several }: SavedFile) => {
    clear();
    if (end) setShown({ key, url, end, several });
  }, [clear]);
  const save = useCallback(async (key: string, file: Blob | Promise<Blob>, name: string) => {
    clear();
    const mine = turn.current;
    const saved = await saveFile(file, name);
    // Another save was started meanwhile: that one is said.
    if (turn.current === mine) show(key, saved);
  }, [clear, show]);
  const link = useCallback((key: string) => (e: MouseEvent<HTMLAnchorElement>) => {
    if (!isTauri()) return;
    e.preventDefault();
    const { href, download } = e.currentTarget;
    void save(key, fetch(href).then((r) => r.blob()), download);
  }, [save]);
  return useMemo(() => ({
    at: (key) => (shown?.key === key ? shown : null), save, show, link, clear,
  }), [shown, save, show, link, clear]);
}
