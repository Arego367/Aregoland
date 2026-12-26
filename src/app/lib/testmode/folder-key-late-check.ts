/**
 * 7092 — a house-cloud file whose folder key is not on this device yet (card 10
 * 10.7), run by `connection.folder-key-late` through the app's own functions.
 *
 * A made-up house: no house of that id exists, so no ask leaves this device
 * and nobody is told anything. Its one key is gone again at the end.
 */
import { createElement } from 'react';
import { flushSync } from 'react-dom';
import i18n from '@/i18n/i18n';
import { generateFolderKey, type FolderKey } from '@/app/lib/space-cloud-folder-key';
import { cacheFolderKey, forgetFolderKeysForSpace } from '@/app/lib/space-cloud-folder-key-cache';
import { FOLDER_KEYS_CHANGED_EVENT, FolderKeyMissingError } from '@/app/lib/space-cloud-folder-key-sync';
import { decryptSpaceFileBlob, resolveUploadEncryption, spaceContentHash } from '@/app/lib/space-cloud-crypto';
import { probeRoot } from '@/app/lib/testmode/probe-root';

const HOUSE = 'testlauf-ordnerschluessel-haus';
const FOLDER = 'testlauf-ordnerschluessel-ordner';
const WORDS = 'Testlauf: der Schlüssel kommt später';

export interface LateFile { me: string; key: FolderKey; read: () => Promise<Blob> }

const lay = (me: string, key: FolderKey) => cacheFolderKey({ spaceId: HOUSE, folderId: FOLDER, folderKey: key, setBy: me, setAt: new Date().toISOString() });

export async function lateKeyTidy(): Promise<void> {
  await forgetFolderKeysForSpace(HOUSE);
}

/** A file sealed with the folder's key; then the key leaves this device. */
export async function lateKeyOpen(me: string): Promise<LateFile> {
  await lateKeyTidy();
  const key = generateFolderKey();
  await lay(me, key);
  const fileId = crypto.randomUUID();
  const plaintext = new TextEncoder().encode(WORDS).buffer as ArrayBuffer;
  const enc = await resolveUploadEncryption({ spaceId: HOUSE, folderId: FOLDER, fileId, plaintext, founderDeviceId: me, recipientDeviceIds: [], canDistribute: false });
  if (enc.folderKeyId !== key.keyId) throw new Error('die Prüf-Datei ist nicht mit dem Schlüssel ihres Ordners verschlossen');
  const contentHash = await spaceContentHash(plaintext);
  await lateKeyTidy();
  return {
    me, key,
    read: () => decryptSpaceFileBlob({ spaceId: HOUSE, folderId: FOLDER, fileId, uploader: me, folderKeyId: key.keyId, mlsEpoch: null, contentHash, mimeType: 'text/plain', raw: enc.body }),
  };
}

/** The key arrives while the download waits: the file opens, without a second try. */
export async function lateKeyArrives(f: LateFile): Promise<void> {
  let ended = false;
  const reading = f.read().finally(() => { ended = true; });
  reading.catch(() => {});
  await new Promise((r) => setTimeout(r, 1_000));
  if (ended) {
    await reading;
    throw new Error('die Datei ging ohne ihren Schlüssel auf');
  }
  await lay(f.me, f.key);
  window.dispatchEvent(new Event(FOLDER_KEYS_CHANGED_EVENT));
  if (await (await reading).text() !== WORDS) throw new Error('nach dem Eintreffen des Schlüssels trägt die Datei einen anderen Inhalt');
}

/** The key does not arrive: the download ends with the refusal the screen has a sentence for, and a bare code never shows. */
export async function lateKeyRefusal(signal: AbortSignal, f: LateFile): Promise<void> {
  await lateKeyTidy();
  const err = await f.read().then(() => null, (e: unknown) => e);
  if (!(err instanceof FolderKeyMissingError) || err.notForMe) throw new Error(`ohne Schlüssel endet das Laden mit „${err instanceof Error ? err.message : String(err)}" statt mit der Meldung zum fehlenden Schlüssel`);
  const { default: InlineError } = await import('@/app/components/InlineError');
  const { host, root, done } = probeRoot(signal, 'position:fixed;left:-10000px;top:0;width:320px');
  try {
    for (const [given, want] of [[err.message, i18n.t('common.didNotWork')], [i18n.t('spaceCloud.folderKeyPending'), i18n.t('spaceCloud.folderKeyPending')]]) {
      flushSync(() => root.render(createElement(InlineError, null, given)));
      if (!host.textContent?.includes(want)) throw new Error(`die Fehlerzeile zeigt „${host.textContent}" statt „${want}"`);
    }
  } finally {
    done();
  }
}
