/**
 * 6809: why the camera of a call could not be turned on. Every way a call asks
 * for the camera (start or accept as a video call, join, „Kamera an", front ↔
 * back) names the reason with this, and the call window says it — a camera
 * button never fails in silence.
 */
export type CameraProblem = 'missing' | 'refused' | 'failed' | 'notSwitched';

/** The reason by the error's name; what the platform does not tell apart is `failed`. */
export function cameraProblemOf(error: unknown): CameraProblem {
  const name = error && typeof error === 'object' && 'name' in error ? String((error as { name: unknown }).name) : '';
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError' || name === 'OverconstrainedError') return 'missing';
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || name === 'SecurityError') return 'refused';
  return 'failed';
}

/** Front ↔ back failed and the old camera runs again (6964), so none is missing or off. */
export function cameraSwitchProblemOf(error: unknown): CameraProblem {
  return cameraProblemOf(error) === 'refused' ? 'refused' : 'notSwitched';
}

/** The sentence the call window shows for it. */
export const CAMERA_PROBLEM_TEXT: Record<CameraProblem, string> = {
  missing: 'call.cameraMissing',
  refused: 'call.cameraRefused',
  failed: 'call.cameraFailed',
  notSwitched: 'call.cameraNotSwitched',
};
