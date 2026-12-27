/**
 * 7093 — an open list of the own cloud follows the index (card 10 10.5), run
 * by `connection.cloud-open-list` on the real screen, off the page.
 *
 * What arrives is a bookmark (no bytes, no provider): it is written through
 * the same door as a house file sent to this person (`saveAndBroadcastRecord`),
 * and the screen is told nothing. The folder is gone again at the end.
 */

import { createElement } from 'react';
import { flushSync } from 'react-dom';
import i18n from '@/i18n/i18n';
import { createFileBookmark, deleteFile } from '@/app/lib/cloud-api';
import { button, lookFor, OWN_FOLDER, SCREEN, type OwnTrash, type TrashWho } from '@/app/lib/testmode/cloud-trash-check';
import { probeRoot } from '@/app/lib/testmode/probe-root';

const t = (k: string, o?: Record<string, unknown>) => i18n.t(k, o) as string;
const NEW = 'Testlauf 2';

async function openScreen(signal: AbortSignal) {
  const { default: CloudScreen } = await import('@/app/components/CloudScreen');
  const nothing = () => {};
  const at = probeRoot(signal, SCREEN);
  flushSync(() => at.root.render(createElement(CloudScreen, {
    onBack: nothing, onOpenProfile: nothing, onOpenQRCode: nothing, onOpenSettings: nothing, onOpenCloudSettings: nothing,
  })));
  return at;
}

/** The row of a file in the open folder. */
const row = (host: ParentNode, name: string) => button(host, t('cloud.downloadFile', { name }))?.closest('li') ?? null;

/** A file arrives in the open folder and shows, the marked row stays marked; deleted elsewhere, it goes. */
export async function openFolderFollows(signal: AbortSignal, who: TrashWho, own: OwnTrash): Promise<void> {
  const until = lookFor(signal);
  const { host, done } = await openScreen(signal);
  try {
    (await until('der Ordner steht nicht in der Wolke', () => button(host, t('cloud.openFolder', { name: OWN_FOLDER })))).click();
    await until('die erste Datei steht nicht markiert im Ordner', () => row(host, 'Testlauf 1')?.getAttribute('aria-selected') === 'true');
    const file = await createFileBookmark(who.key, who.deviceId, { folder_id: own.folder, name: NEW, external_url: 'https://example.invalid/2' });
    await until('eine angekommene Datei erscheint nicht im offenen Ordner', () => row(host, NEW));
    await until('nach der Ankunft ist eine andere Zeile markiert', () => row(host, 'Testlauf 1')?.getAttribute('aria-selected') === 'true');
    await deleteFile(who.key, who.deviceId, file.id);
    await until('eine gelöschte Datei bleibt im offenen Ordner stehen', () => !row(host, NEW));
    if (!row(host, 'Testlauf 1')) throw new Error('mit der gelöschten Datei verschwand auch die andere');
  } finally {
    done();
  }
}

/** The open Papierkorb shows a file that is deleted behind it. */
export async function openTrashFollows(signal: AbortSignal, who: TrashWho, own: OwnTrash): Promise<void> {
  const until = lookFor(signal);
  const file = await createFileBookmark(who.key, who.deviceId, { folder_id: own.folder, name: 'Testlauf 3', external_url: 'https://example.invalid/3' });
  const { host, done } = await openScreen(signal);
  const shown = () => [...host.querySelectorAll('li')].some((li) => li.textContent?.includes('Testlauf 3'));
  try {
    (await until('der Papierkorb fehlt in der Wolke', () => button(host, t('cloud.trash.openAria')) ?? button(host, t('cloud.trash.title')))).click();
    await until('der Papierkorb geht nicht auf', () => !button(host, t('cloud.openFolder', { name: OWN_FOLDER })));
    if (shown()) throw new Error('die Datei steht schon vor dem Löschen im Papierkorb');
    await deleteFile(who.key, who.deviceId, file.id);
    await until('eine gelöschte Datei erscheint nicht im offenen Papierkorb', shown);
  } finally {
    done();
  }
}
