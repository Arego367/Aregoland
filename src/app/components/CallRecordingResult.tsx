/**
 * 7139: what became of the recording, for the person who recorded: saved (and
 * where), empty, or not saved. In the call at the place of `CallProblems`, on a
 * surface of its own; afterwards in the chat under the row of that call.
 *
 * Its live regions stand before anything is said (0.1.64), so it is drawn as soon
 * as there is a recording. A recording that is not saved yet keeps its error and
 * its button beside what is said of a later one.
 */
import { useRef, useState } from 'react';
import { useTranslation } from '@/i18n/react';
import { cn } from '@/app/components/ui/utils';
import Button from '@/app/components/Button';
import InlineError from '@/app/components/InlineError';
import LiveRegion from '@/app/components/LiveRegion';
import NoticeBox from '@/app/components/NoticeBox';
import { useCallProblemShown } from '@/app/hooks/use-call-problem-shown';
import { isUnsaved, openCallRecordingFolder, saveCallRecordingAgain, type CallRecordingResult as Result } from '@/app/lib/call-recording-file';

interface CallRecordingResultProps {
  results: readonly Result[];
  inCall?: boolean;
}

export function CallRecordingResult({ results, inCall = false }: CallRecordingResultProps) {
  const { t } = useTranslation();
  const [notOpened, setNotOpened] = useState(0);
  const openButton = useRef<HTMLButtonElement>(null);
  const unsaved = results.filter((r) => isUnsaved(r.outcome));
  const refused = unsaved.some((r) => r.outcome?.kind === 'refused');
  const savingAgain = unsaved.length === 0 && results.some((r) => r.again);
  const said = results.filter((r) => r.outcome && !isUnsaved(r.outcome)).pop();
  const saved = said?.outcome?.kind === 'saved' ? said.outcome : null;
  const folder = saved ? saved.folder : null;
  const empty = said?.outcome?.kind === 'empty';
  const errors = empty || unsaved.length > 0 || savingAgain;
  return (
    <>
      <LiveRegion tone="polite" className={cn('max-w-md', folder !== null && 'rounded-lg bg-surface shadow-lg pointer-events-auto')}>
        {said && folder !== null && (
          <NoticeBox tone="safe">
            <p className="inline">{t(saved?.inFilesApp ? 'call.recordingSavedInFiles' : 'call.recordingSaved', { folder })}</p>
            <div className="mt-2">
              <Button
                ref={openButton}
                size="sm"
                variant="secondary"
                onClick={(e) => {
                  e.stopPropagation();
                  setNotOpened(0);
                  void openCallRecordingFolder(said.id).then((opened) => { if (!opened) setNotOpened(said.id); });
                }}
              >
                {t('call.recordingOpenFolder')}
              </Button>
            </div>
            <InlineError className="mt-1">{notOpened === said.id ? t('common.didNotWork') : null}</InlineError>
          </NoticeBox>
        )}
      </LiveRegion>
      <div className={cn('max-w-md', errors && 'rounded-xl bg-surface px-3 py-1.5 pointer-events-auto', errors && inCall && 'shadow-lg', errors && folder !== null && 'mt-2')}>
        <InlineError className="mt-0 py-0.5">{empty ? t(inCall ? 'call.recordingEmptyInCall' : 'call.recordingEmpty') : null}</InlineError>
        <InlineError className="mt-0 py-0.5">{unsaved.length > 0 ? t(refused ? 'call.recordingNotAllowed' : 'call.recordingNotSaved') : null}</InlineError>
        {(unsaved.length > 0 || savingAgain) && (
          <div className="mt-1.5 mb-1">
            <Button
              size="sm"
              variant="secondary"
              aria-disabled={savingAgain || undefined}
              onClick={(e) => {
                e.stopPropagation();
                if (savingAgain) return;
                // Saved, this button goes; the keyboard goes on at the one that comes.
                void saveCallRecordingAgain(unsaved.map((r) => r.id)).then(() => requestAnimationFrame(() => {
                  if (document.activeElement === document.body) openButton.current?.focus({ preventScroll: true });
                }));
              }}
            >
              {t('call.recordingSaveAgain')}
            </Button>
          </div>
        )}
      </div>
    </>
  );
}

/** In the call: the errors stay; that it is saved goes with the controls once read, and comes back with them. */
export function CallRecordingResultInCall({ results, callState, controlsShown, className }: {
  results: readonly Result[]; callState: string; controlsShown: boolean; className?: string;
}) {
  const saved = results.filter((r) => r.outcome?.kind === 'saved').pop();
  const now = useCallProblemShown(saved ? String(saved.id) : null, callState, controlsShown);
  const stays = results.some((r) => r.outcome && r.outcome.kind !== 'saved');
  const shown = stays || (!!saved && now.shown);
  return (
    <div
      data-call-recording-result=""
      className={cn(
        'flex flex-col items-center px-4 pointer-events-none transition-opacity', className,
        shown && 'pb-2',
        // Hidden, it gives its room to what stands below and takes no tap; Tab still reaches the button and brings it back.
        !shown && 'h-0 opacity-0 [&_*]:pointer-events-none!',
      )}
    >
      <CallRecordingResult results={results} inCall />
    </div>
  );
}
