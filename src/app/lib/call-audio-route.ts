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
