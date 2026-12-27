/**
 * What of this device's own does not go in the running call, in the call
 * window's one box: the lost microphone (6831), the camera (6809) and the
 * screen share (6831). One sentence under the other — a second problem never
 * takes the first one's place. The microphone's stays until it is back: who
 * talks on does not notice that nobody hears them. The others stand with the
 * controls and long enough to be read (`useCallProblemShown`); after that they
 * leave the box but stay for the screen reader, so coming back is no new alert.
 * The refusals themselves stand from the start (0.1.64), only their sentences
 * come; without one the box is nothing, and it never takes a tap.
 *
 * 6945: the house and group call has two of these boxes in its column of
 * notices: what stays at its head, the passing reasons at its end (`passing`).
 */
import { useTranslation } from '@/i18n/react';
import { cn } from '@/app/components/ui/utils';
import InlineError from '@/app/components/InlineError';
import { useCallProblemShown } from '@/app/hooks/use-call-problem-shown';
import { CAMERA_PROBLEM_TEXT, type CameraProblem } from '@/app/lib/camera-problem';
import { MIC_PROBLEM_TEXT, type MicProblem } from '@/app/lib/call-mic';
import { SCREEN_PROBLEM_TEXT, type ScreenProblem } from '@/app/lib/screen-problem';

interface CallProblemsProps {
  /** What the call itself refused — stands until the next try (0.1.56). */
  refusal?: string | null;
  mic: MicProblem | null;
  camera: CameraProblem | null;
  screen: ScreenProblem | null;
  callState: string;
  controlsShown: boolean;
  /** Where the box stands in this window (`absolute`, or with room of its own). */
  className: string;
  boxClassName: string;
  /** The box of the passing reasons alone, and whether a sentence that stays stands over it: gone, it leaves its room to the others. */
  passing?: 'alone' | 'beside';
  /** 6945: something more important needs the room: the microphone's sentence stays for the screen reader only. */
  micUnseen?: boolean;
}

export function CallProblems({ refusal = null, mic, camera, screen, callState, controlsShown, className, boxClassName, passing, micUnseen = false }: CallProblemsProps) {
  const { t } = useTranslation();
  const cameraNow = useCallProblemShown(camera, callState, controlsShown);
  const screenNow = useCallProblemShown(screen, callState, controlsShown);
  const stays = !!refusal || !!mic;
  const any = stays || !!camera || !!screen;
  const shown = stays || (!!camera && cameraNow.shown) || (!!screen && screenNow.shown);
  // Alone they fade with the box; beside one that stays they give their room back.
  // In a low window two would lie over the buttons on the tiles: beside one that
  // stays, the other gives its room back as soon as it has been read.
  const aside = ({ shown: on, fresh }: typeof cameraNow) =>
    (shown && !on ? 'sr-only' : (stays || passing === 'beside') && !fresh ? '[@media(max-height:500px)]:sr-only' : undefined);
  const allRead = passing === 'beside' && !(camera && cameraNow.fresh) && !(screen && screenNow.fresh);
  return (
    <div
      className={cn(
        'inset-x-0 flex justify-center px-4 pointer-events-none transition-opacity', className, !shown && 'opacity-0',
        passing && 'items-start', passing && !shown && 'h-0',
        allRead && '[@media(max-height:500px)]:h-0 [@media(max-height:500px)]:opacity-0',
      )}
    >
      <div
        data-mic-problem={mic ?? undefined}
        data-camera-problem={camera ?? undefined}
        data-screen-problem={screen ?? undefined}
        className={!any ? undefined : micUnseen && !refusal ? 'sr-only' : cn('rounded-xl bg-surface px-3 py-1.5 shadow-lg', boxClassName)}
      >
        <InlineError className="mt-0 py-0.5">{refusal}</InlineError>
        <div className={micUnseen ? 'sr-only' : undefined}><InlineError className="mt-0 py-0.5">{mic ? t(MIC_PROBLEM_TEXT[mic]) : null}</InlineError></div>
        <div className={aside(cameraNow)}><InlineError className="mt-0 py-0.5">{camera ? t(CAMERA_PROBLEM_TEXT[camera]) : null}</InlineError></div>
        <div className={aside(screenNow)}><InlineError className="mt-0 py-0.5">{screen ? t(SCREEN_PROBLEM_TEXT[screen]) : null}</InlineError></div>
      </div>
    </div>
  );
}
