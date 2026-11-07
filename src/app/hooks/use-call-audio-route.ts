import { useCallback, useEffect, useRef, useState } from 'react';
import {
  hasTauriAndroidShell,
  nativeSetCallAudioMode,
  NATIVE_CALL_AUDIO_EVENT,
  readCallAudioRoutes,
  type CallAudioRouteId,
  type CallAudioRoutes,
} from '@/app/lib/native/bridge';
import { legacyCallAudioRoutes } from '@/app/lib/call-audio-route';
import { logCallDiag } from '@/app/lib/call-diagnostics';

function note(state: CallAudioRoutes) {
  // Route ids only — never a headset's name.
  logCallDiag('Ton-Route (nativ)', `jetzt=${state.current ?? '-'} da=${state.routes.map((r) => r.id).join(',')}`);
}

/**
 * The call's sound route for one call view (504o, 4470) — 1:1 call and house
 * call share it. Only the Android shell routes natively; elsewhere `supported`
 * is false and the system decides (a Bluetooth headset there is the system's
 * output and input device).
 *
 * When the call turns active it asks the shell to route (the best route there:
 * headset before earpiece) and keeps what the shell answers; every change the
 * shell reports during the call (a headset comes or goes) replaces it. On
 * unmount the route is released — only by a view that set it (955: a view
 * that never became active must not take away a call running elsewhere).
 */
export function useCallAudioRoute(callActive: boolean) {
  const supported = hasTauriAndroidShell();
  const [state, setState] = useState<CallAudioRoutes | null>(null);
  const setRef = useRef(false);

  useEffect(() => {
    if (!supported) return;
    const onChange = (e: Event) => {
      const next = readCallAudioRoutes((e as CustomEvent).detail);
      if (!next || !next.active) return;
      note(next);
      setState(next);
    };
    window.addEventListener(NATIVE_CALL_AUDIO_EVENT, onChange);
    return () => window.removeEventListener(NATIVE_CALL_AUDIO_EVENT, onChange);
  }, [supported]);

  useEffect(() => {
    if (!supported || !callActive) return;
    setRef.current = true;
    let gone = false;
    void nativeSetCallAudioMode(true).then((s) => {
      if (gone) return;
      const next = s ?? legacyCallAudioRoutes('earpiece');
      note(next);
      setState(next);
    });
    return () => { gone = true; };
  }, [supported, callActive]);

  useEffect(() => {
    if (!supported) return;
    return () => { if (setRef.current) void nativeSetCallAudioMode(false); };
  }, [supported]);

  const select = useCallback((route: CallAudioRouteId) => {
    void nativeSetCallAudioMode(true, route).then((s) => {
      const next = s ?? legacyCallAudioRoutes(route);
      note(next);
      setState(next);
    });
  }, []);

  return { state: supported && callActive ? state : null, select };
}
