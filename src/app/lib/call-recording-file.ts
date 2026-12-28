/**
 * 7139: what became of a call's recording, for the person who recorded.
 *
 * The file is saved as a download. A browser shows that itself and never tells the
 * page how it ended, so there the app says nothing. The Linux app shows nothing of
 * a download, but its shell knows how it ended (`download_ended`); a shell that
 * does not know the command says nothing either — never a guess.
 *
 * A recording that could not be saved exists only here. It stays in memory until it
 * is saved or the app closes, also when the chat is left or the next call is
 * recorded, and stands under its call's row in the chat again. It never leaves the
 * device and is stored nowhere else.
 */
import { useSyncExternalStore } from 'react';
import { isDesktopShell } from './desktop-updater';

export type RecordingOutcome =
  | { kind: 'saved'; folder: string }
  | { kind: 'empty' }
  | { kind: 'failed' };

export interface CallRecordingResult {
  id: number;
  /** The row of its call in the chat; null while the call runs, empty when the call left no row. */
  callId: string | null;
  /** null while the recorder ends or the file is being written. */
  outcome: RecordingOutcome | null;
  /** The person asked to save it once more, and it is being written. */
  again: boolean;
}

interface Kept extends CallRecordingResult {
  chatId: string;
  /** The recording itself, until it is saved. */
  file: { blob: Blob; name: string } | null;
  /** The address it was last saved from; the shell knows the folder by it. */
  url: string;
  /** Its chat is closed: only a failed one is still wanted. */
  left: boolean;
}

const NONE: readonly CallRecordingResult[] = [];
let kept: Kept[] = [];
let nextId = 1;
/** What each chat shows; the same array until something of it changes. */
const shown = new Map<string, readonly CallRecordingResult[]>();
const listeners = new Set<() => void>();

function changed(chatId: string): void {
  const own = kept.filter((k) => k.chatId === chatId);
  if (own.length) shown.set(chatId, own.map(({ id, callId, outcome, again }) => ({ id, callId, outcome, again })));
  else shown.delete(chatId);
  listeners.forEach((tell) => tell());
}

function ends(entry: Kept, outcome: RecordingOutcome | null): void {
  entry.outcome = outcome;
  entry.again = false;
  if (outcome?.kind !== 'failed' && (outcome === null || entry.left)) kept = kept.filter((k) => k !== entry);
  changed(entry.chatId);
}

/** The folder's name; null: could not be saved; undefined: this app does not learn it. */
async function endOfSave(url: string): Promise<string | null | undefined> {
  if (!isDesktopShell()) return undefined;
  try {
    const { invoke } = await import('@tauri-apps/api/core');
    return await invoke<string | null>('download_ended', { url });
  } catch {
    return undefined;
  }
}

async function save(entry: Kept): Promise<void> {
  if (!entry.file) return;
  const url = URL.createObjectURL(entry.file.blob);
  entry.url = url;
  const a = document.createElement('a');
  a.href = url;
  a.download = entry.file.name;
  a.click();
  const folder = await endOfSave(url);
  URL.revokeObjectURL(url);
  if (folder !== null) entry.file = null;
  ends(entry, folder === undefined ? null : folder === null ? { kind: 'failed' } : { kind: 'saved', folder });
}

/**
 * Takes the recording that just ended and saves it. `stopped`: the recorder's file,
 * null when nothing was recorded.
 */
export async function keepCallRecording(chatId: string, name: string, stopped: Promise<Blob | null>): Promise<void> {
  const entry: Kept = { id: nextId++, chatId, callId: null, outcome: null, again: false, file: null, url: '', left: false };
  kept.push(entry);
  changed(chatId);
  const blob = await stopped.catch((e: unknown) => {
    console.warn('[call] recording failed', e);
    return null;
  });
  if (!blob) {
    ends(entry, { kind: 'empty' });
    return;
  }
  entry.file = { blob, name };
  await save(entry);
}

/** A new recording begins: what was said of the earlier ones goes, but never one that is not saved yet. */
export function callRecordingBegins(chatId: string): void {
  dropSaid(chatId);
  changed(chatId);
}

/** The chat closes; what is still being written is kept only if it fails. */
export function callRecordingChatLeft(chatId: string): void {
  dropSaid(chatId);
  for (const k of kept) {
    if (k.chatId !== chatId) continue;
    k.left = true;
    // A chat left in mid-call writes no row; the next call must not take this one for its own.
    k.callId ??= '';
  }
  changed(chatId);
}

function dropSaid(chatId: string): void {
  kept = kept.filter((k) => k.chatId !== chatId || k.outcome === null || k.outcome.kind === 'failed');
}

/** The call is over: its recordings belong to this row of the chat. */
export function callRecordingsInRow(chatId: string, callId: string): void {
  for (const k of kept) if (k.chatId === chatId && k.callId === null) k.callId = callId;
  changed(chatId);
}

/** Saves the same recordings again. */
export async function saveCallRecordingAgain(ids: readonly number[]): Promise<void> {
  const again = kept.filter((k) => ids.includes(k.id) && k.outcome?.kind === 'failed');
  for (const k of again) {
    k.outcome = null;
    k.again = true;
    k.left = false;
    changed(k.chatId);
  }
  await Promise.all(again.map(save));
}

/** Opens the folder this recording was saved to. */
export async function openCallRecordingFolder(id: number): Promise<boolean> {
  const url = kept.find((k) => k.id === id)?.url;
  if (!url) return false;
  try {
    const { invoke } = await import('@tauri-apps/api/core');
    await invoke('download_folder_open', { url });
    return true;
  } catch {
    return false;
  }
}

function subscribe(tell: () => void): () => void {
  listeners.add(tell);
  return () => { listeners.delete(tell); };
}

/** The recordings of this chat, oldest first. */
export function useCallRecordingResults(chatId: string): readonly CallRecordingResult[] {
  return useSyncExternalStore(subscribe, () => shown.get(chatId) ?? NONE);
}
