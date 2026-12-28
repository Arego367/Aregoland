/**
 * 7169: a file the page saves, in the apps whose web view cannot save by itself.
 *
 * Every save of the app is a link with `download` that is clicked. A browser and the
 * PC's web views write that file themselves; so do the Apple and the Linux shell, which
 * take the download from the web view. Android's web view drops it without a word and
 * tells the app neither the name nor the bytes. So there the click is taken here, once
 * for every place that saves, and the file goes in pieces into the phone's own download
 * folder (`save_*`, PhoneSaves.kt). It stays on the device and is stored nowhere else.
 *
 * How a save ended is asked by its address (`saveEnded`): the shells know it, a browser
 * does not.
 */
import { getShellInfo, hasTauriAndroidShell, invokeNativePlugin, isMissingNativeCommand } from '@/app/lib/native/bridge';
import { isTauri } from '@/app/lib/tauri-bridge';

/**
 * `inFilesApp`: the folder is found in the phone's app „Files" (iPhone, iPad).
 * `refused`: the person did not allow saving (Android before 10). undefined: this app does not learn it.
 */
export type SaveEnd = { kind: 'saved'; folder: string; inFilesApp?: boolean } | { kind: 'failed' } | { kind: 'refused' } | undefined;

/** One piece over the bridge; base64 makes it a third longer. */
const PIECE = 1024 * 1024;
/** So many ends are remembered; the oldest goes first. */
const REMEMBERED = 50;

const ends = new Map<string, Promise<SaveEnd>>();

/** Android: every click on a link with `download` saves through the shell. Call once the bridge stands. */
export function takeSavesOnAndroid(): void {
  if (!hasTauriAndroidShell()) return;
  // `a.click()` on a link outside the document never reaches a listener.
  const click = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function (this: HTMLAnchorElement) {
    if (!takeSave(this)) click.call(this);
  };
  document.addEventListener('click', (e) => {
    if (e.defaultPrevented || !(e.target instanceof Element)) return;
    const link = e.target.closest<HTMLAnchorElement>('a[download]');
    if (link && takeSave(link)) e.preventDefault();
  });
}

/** Whether this link is a file the page itself holds, and is being saved now. */
function takeSave(link: HTMLAnchorElement): boolean {
  if (!link.hasAttribute('download') || !/^(blob|data):/i.test(link.href)) return false;
  // Asked for at once: many places give the address back right after the click.
  const file = fetch(link.href).then((r) => r.blob());
  const end = saveOnAndroid(file, link.download);
  ends.delete(link.href);
  ends.set(link.href, end);
  if (ends.size > REMEMBERED) ends.delete(ends.keys().next().value as string);
  return true;
}

async function saveOnAndroid(file: Promise<Blob>, name: string): Promise<SaveEnd> {
  let id: string | null = null;
  try {
    const blob = await file;
    id = await invokeNativePlugin<string>('save_begin', { name, mime: blob.type.split(';')[0] });
    for (let at = 0; at < blob.size; at += PIECE) {
      await invokeNativePlugin('save_chunk', { id, dataB64: await base64Of(blob.slice(at, at + PIECE)) });
    }
    return { kind: 'saved', folder: await invokeNativePlugin<string>('save_done', { id }) };
  } catch (e) {
    // An app from before 7169 does not have the command: nothing is known, nothing is said.
    if (isMissingNativeCommand(e)) return undefined;
    // No name: it can tell who was called.
    console.warn('[save] a file could not be saved', e);
    if (id) await invokeNativePlugin('save_drop', { id }).catch(() => {});
    return { kind: /\bpermission_denied\b/.test(e instanceof Error ? e.message : String(e)) ? 'refused' : 'failed' };
  }
}

function base64Of(piece: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve((reader.result as string).split(',', 2)[1] ?? '');
    reader.onerror = () => reject(reader.error ?? new Error('read_failed'));
    reader.readAsDataURL(piece);
  });
}

/** Waits for the end of the save clicked from this address. */
export async function saveEnded(url: string): Promise<SaveEnd> {
  if (!isTauri()) return undefined;
  if (hasTauriAndroidShell()) return ends.get(url);
  try {
    const { invoke } = await import('@tauri-apps/api/core');
    const folder = await invoke<string | null>('download_ended', { url });
    return folder === null ? { kind: 'failed' } : { kind: 'saved', folder, inFilesApp: getShellInfo()?.platform === 'ios' };
  } catch {
    return undefined;
  }
}

/** Opens the folder the save from this address went to. */
export async function openSaveFolder(url: string): Promise<boolean> {
  try {
    if (hasTauriAndroidShell()) {
      await invokeNativePlugin('save_folder_open');
    } else {
      const { invoke } = await import('@tauri-apps/api/core');
      await invoke('download_folder_open', { url });
    }
    return true;
  } catch {
    return false;
  }
}
