/**
 * 7166: a file saved in an app says where it lies, directly under its row. Part of
 * `connection.file-saved`. Only the Linux, Android, iPhone and Mac apps learn how a
 * save ended; a browser and an older app say nothing, and the scenario skips.
 *
 * The real pieces are drawn: a file's row as in a chat, a tile of the cloud's
 * gallery, two files at once as from a report. A few bytes each stay in the
 * device's download folder.
 */
import { createElement, useEffect } from 'react';
import { createPortal } from 'react-dom';
import i18n from '@/i18n/i18n';
import { CloudFolderGalleryView } from '@/app/components/CloudFolderGalleryView';
import FileLink from '@/app/components/FileLink';
import FileSaveResult from '@/app/components/FileSaveResult';
import { getShellInfo } from '@/app/lib/native/bridge';
import { saveFiles, useFileSaves, type FileSaves } from '@/app/lib/save-file';
import { probeRoot } from '@/app/lib/testmode/probe-root';

const WAIT_MS = 20_000;
const NAME = 'Testlauf-Datei.txt';
const TILES = ['1', '2', '3', '4', '5', '6', '7'];

export type FileSaveStep = 'row' | 'gallery' | 'several';

const file = (name: string) => new File(['Testlauf'], name, { type: 'text/plain' });

function Probe({ step, url, tell }: { step: FileSaveStep; url: string; tell: (saves: FileSaves) => void }) {
  const saves = useFileSaves();
  useEffect(() => tell(saves), [saves, tell]);
  if (step === 'row') return createElement(FileLink, { url, name: NAME, className: 'flex p-2', resultClassName: 'mt-2', children: NAME });
  if (step === 'several') return createElement(FileSaveResult, { save: saves.at('both') });
  return createElement(CloudFolderGalleryView, {
    mode: 'gallery',
    files: TILES.map((id) => ({ id, name: `${id}.txt`, mime: 'text/plain', createdAt: Date.now() })),
    loadBlob: async () => file(NAME),
    saves,
    renderTileMenu: (item) => createElement('span', { 'data-tile': item.id }),
  });
}

/** The sentence up to the folder's name, as this app says it. */
function sentence(several: boolean): string {
  const inFiles = getShellInfo()?.platform === 'ios' ? 'InFiles' : '';
  return i18n.t(`common.fileSave.${several ? 'severalSaved' : 'saved'}${inFiles}`, { folder: '\n' }).split('\n')[0];
}

export async function checkFileSaved(step: FileSaveStep, signal: AbortSignal): Promise<void> {
  const url = URL.createObjectURL(file(NAME));
  const { host, root, done } = probeRoot(signal, 'position:fixed;inset:0;z-index:70;overflow:auto;padding:16px;background:var(--background)');
  let saves: FileSaves | null = null;
  const tell = (s: FileSaves) => { saves = s; };
  const until = async <T extends object>(ask: () => T | null | undefined | false, wrong: () => string): Promise<T> => {
    for (const end = Date.now() + WAIT_MS; ;) {
      signal.throwIfAborted();
      const got = ask();
      if (got) return got;
      if (Date.now() > end) throw new Error(wrong());
      await new Promise((r) => setTimeout(r, 50));
    }
  };
  const boxes = () => [...host.querySelectorAll<HTMLElement>('[data-file-save]')].filter((el) => el.textContent);
  const said = () => boxes().map((el) => el.textContent).join(' | ') || 'nichts';
  /** The one box that says where the file lies, with its button. */
  const saved = (several = false) => until<HTMLElement>(() => {
    const [box, more] = boxes();
    const right = !more && !!box?.textContent?.includes(sentence(several))
      && [...box.querySelectorAll('button')].some((b) => b.textContent?.trim() === i18n.t('common.fileSave.openFolder'));
    return right && box;
  }, () => `gespeichert, und es steht nicht da, wo die Datei liegt (da steht: ${said()})`);
  try {
    root.render(createPortal(createElement(Probe, { step, url, tell }), host));
    const now = await until(() => saves, () => 'die Fläche wurde nicht gezeichnet');
    if (step === 'row') {
      const link = await until(() => host.querySelector<HTMLAnchorElement>('a[download]'), () => 'die Zeile der Datei steht nicht da');
      // As a finger does it: Android's shell takes a bare `click()` before the page sees it.
      link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
      const box = await saved();
      const gap = box.getBoundingClientRect().top - link.getBoundingClientRect().bottom;
      if (gap < 0 || gap > 24) throw new Error(`der Satz steht nicht direkt unter der Zeile (Abstand ${Math.round(gap)} px)`);
    } else if (step === 'several') {
      now.show('both', await saveFiles([file('Testlauf-Datei-1.txt'), file('Testlauf-Datei-2.txt')]));
      await saved(true);
    } else {
      for (const id of [TILES[0], TILES[1], TILES[TILES.length - 1]]) {
        await now.save(id, file(NAME), NAME);
        const box = await saved();
        const tile = host.querySelector(`[data-tile="${id}"]`)?.closest('li')?.getBoundingClientRect();
        const grid = box.closest('ul')?.getBoundingClientRect();
        if (!tile || !grid) throw new Error('die Galerie steht nicht da');
        const at = box.getBoundingClientRect();
        if (Math.abs(at.width - grid.width) > 1) throw new Error(`Kachel ${id}: der Satz geht nicht über die ganze Breite (${Math.round(at.width)} von ${Math.round(grid.width)} px)`);
        const gap = at.top - tile.bottom;
        if (gap < 0 || gap > 24) throw new Error(`Kachel ${id}: der Satz steht nicht unter ihrer Reihe (Abstand ${Math.round(gap)} px)`);
        if (at.top < 0 || at.bottom > window.innerHeight + 1) throw new Error(`Kachel ${id}: der Satz liegt außerhalb des Bildes`);
      }
    }
  } finally {
    done();
    URL.revokeObjectURL(url);
  }
}
