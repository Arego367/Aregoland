/**
 * 7166: what became of a file the person saved: the folder it lies in, or that it
 * could not be saved. It stands directly under the button or in the row the save was
 * started from. Only the apps know it (save-file.ts); in a browser it stays empty.
 *
 * Draw it always, with `save={null}` while there is nothing to say: its live regions
 * have to stand before the sentence comes (0.1.64).
 */
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from '@/i18n/react';
import { cn } from '@/app/components/ui/utils';
import Button from '@/app/components/Button';
import InlineError from '@/app/components/InlineError';
import LiveRegion from '@/app/components/LiveRegion';
import NoticeBox from '@/app/components/NoticeBox';
import { openSaveFolder } from '@/app/lib/native/saves';
import type { FileSaveShown } from '@/app/lib/save-file';

/** The keys a list around it acts on; Tab and Escape stay the window's. */
const ROW_KEYS = new Set(['Enter', ' ', 'ArrowDown', 'ArrowUp']);

interface FileSaveResultProps {
  save: FileSaveShown | null;
  /** Its place in the row or stack, while something is said. */
  className?: string;
  /** On a coloured ground (a chat bubble, a picture) the sentence needs a surface of its own. */
  ownSurface?: boolean;
  /** It may come outside the visible part: it is scrolled to, as far as needed. */
  intoView?: boolean;
}

export default function FileSaveResult({ save, className, ownSurface = false, intoView = false }: FileSaveResultProps) {
  const { t } = useTranslation();
  const [notOpened, setNotOpened] = useState<string | null>(null);
  const place = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (intoView && save) place.current?.scrollIntoView({ block: 'nearest' });
  }, [intoView, save]);
  const saved = save?.end.kind === 'saved' ? save.end : null;
  const error = save && !saved ? t(save.end.kind === 'refused' ? 'common.fileSave.notAllowed' : 'common.fileSave.failed') : null;
  return (
    <div
      ref={place}
      data-file-save=""
      className={save ? cn('min-w-0 text-start', ownSurface && 'rounded-lg bg-surface text-fg', ownSurface && error && 'px-3 py-1.5', className) : 'sr-only'}
      // It stands inside rows that act on a tap and on Enter themselves.
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => { if (ROW_KEYS.has(e.key)) e.stopPropagation(); }}
    >
      <LiveRegion tone="polite">
        {save && saved && (
          <NoticeBox tone="safe">
            <p className="inline">{t(`common.fileSave.${save.several ? 'severalSaved' : 'saved'}${saved.inFilesApp ? 'InFiles' : ''}`, { folder: saved.folder })}</p>
            <div className="mt-2">
              <Button
                size="sm"
                variant="secondary"
                onClick={() => {
                  setNotOpened(null);
                  void openSaveFolder(save.url).then((opened) => { if (!opened) setNotOpened(save.url); });
                }}
              >
                {t('common.fileSave.openFolder')}
              </Button>
            </div>
            <InlineError className="mt-1">{notOpened === save.url ? t('common.didNotWork') : null}</InlineError>
          </NoticeBox>
        )}
      </LiveRegion>
      <InlineError className="mt-0 py-0.5">{error}</InlineError>
    </div>
  );
}
