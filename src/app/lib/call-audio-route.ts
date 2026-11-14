/**
 * The call's sound output (4470): which control the call bar shows for it.
 *
 * Pure — no React, no shell — so the test mode and the smokes can hold the
 * rule (`testmode/catalog.ts` „calls.audio-route“).
 *
 *  - none   — fewer than two routes (browser, desktop: the system decides there)
 *  - toggle — only earpiece and loudspeaker: one tap switches, as before 4470
 *  - menu   — a headset is there (or no earpiece): the list of what is there,
 *             the one that plays marked
 */

import type { CallAudioRouteId, CallAudioRoutes } from '@/app/lib/native/bridge';

export type CallAudioControl =
  | { kind: 'none' }
  | { kind: 'toggle'; to: CallAudioRouteId }
  | { kind: 'menu' };

export function callAudioControl(state: CallAudioRoutes | null): CallAudioControl {
  if (!state || !state.active || state.routes.length < 2) return { kind: 'none' };
  const ids = state.routes.map((r) => r.id);
  if (ids.length === 2 && ids.includes('earpiece') && ids.includes('speaker')) {
    return { kind: 'toggle', to: state.current === 'speaker' ? 'earpiece' : 'speaker' };
  }
  return { kind: 'menu' };
}

/**
 * An Android shell older than 4470 answers nothing and knows only earpiece and
 * loudspeaker — the state the call bar then keeps by itself.
 */
export function legacyCallAudioRoutes(current: CallAudioRouteId): CallAudioRoutes {
  return {
    active: true,
    current: current === 'speaker' ? 'speaker' : 'earpiece',
    routes: [{ id: 'earpiece' }, { id: 'speaker' }],
  };
}

/**
 * 4893 (Aras 4893a): a video call starts on the loudspeaker — it is looked at,
 * not held to the ear. Only where the shell's own choice is the earpiece: a
 * headset that is there keeps the sound, and a route the person picked in
 * this call (`picked`) holds, the earpiece too.
 */
export function videoCallWantsSpeaker(
  state: CallAudioRoutes | null,
  videoCall: boolean,
  picked: boolean,
): boolean {
  if (!videoCall || picked || !state || !state.active) return false;
  return state.current === 'earpiece' && state.routes.some((r) => r.id === 'speaker');
}
