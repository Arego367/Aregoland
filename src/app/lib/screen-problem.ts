/**
 * 6831: why sharing the own screen in a call did not work. Both call managers
 * name it with this and the call window says it; a picker the person cancelled
 * is no problem (`isScreenCaptureCancel`).
 */
export type ScreenProblem = 'unsupported' | 'noTrack' | 'failed';

export const SCREEN_PROBLEM_TEXT: Record<ScreenProblem, string> = {
  unsupported: 'spaceCall.error_screenshare_unsupported',
  noTrack: 'spaceCall.error_screenshare_no_track',
  failed: 'spaceCall.error_screenshare_failed',
};
