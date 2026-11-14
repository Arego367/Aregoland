import { useCallback, useEffect, useRef, useState } from 'react';
import {
  hasTauriAndroidShell,
  nativeSetCallAudioMode,
  NATIVE_CALL_AUDIO_EVENT,
  readCallAudioRoutes,
  type CallAudioRouteId,
  type CallAudioRoutes,
} from '@/app/lib/native/bridge';
import { legacyCallAudioRoutes, videoCallWantsSpeaker } from '@/app/lib/call-audio-route';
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
 *
 * 4893 — `videoCall`: a video call is looked at, not held to the ear. Where
 * the shell's own choice is the earpiece (no headset there) it goes to the
 * loudspeaker — at the start, when the call turns into a video call, and when
 * a headset leaves. A route the person picks in this call always holds
 * (`videoCallWantsSpeaker`).
 */
export function useCallAudioRoute(callActive: boolean, videoCall = false) {
  const supported = hasTauriAndroidShell();
  const [state, setState] = useState<CallAudioRoutes | null>(null);
  const setRef = useRef(false);
  /** 4893: the person picked a route in this call — it holds. */
  const pickedRef = useRef(false);
  const videoRef = useRef(videoCall);
  videoRef.current = videoCall;

  const toSpeaker = useCallback(() => {
    logCallDiag('Ton-Route (nativ)', 'Videoanruf → Lautsprecher');
    void nativeSetCallAudioMode(true, 'speaker').then((s) => {
      const next = s ?? legacyCallAudioRoutes('speaker');
      note(next);
      setState(next);
    });
  }, []);

  useEffect(() => {
    if (!supported) return;
    const onChange = (e: Event) => {
      const next = readCallAudioRoutes((e as CustomEvent).detail);
      if (!next || !next.active) return;
      note(next);
      setState(next);
      // A headset left during a video call: the shell falls back to the earpiece.
      if (videoCallWantsSpeaker(next, videoRef.current, pickedRef.current)) toSpeaker();
    };
    window.addEventListener(NATIVE_CALL_AUDIO_EVENT, onChange);
    return () => window.removeEventListener(NATIVE_CALL_AUDIO_EVENT, onChange);
  }, [supported, toSpeaker]);

  useEffect(() => {
    if (!supported || !callActive) return;
    setRef.current = true;
    pickedRef.current = false;
    let gone = false;
    void nativeSetCallAudioMode(true).then((s) => {
      if (gone) return;
      const next = s ?? legacyCallAudioRoutes('earpiece');
      note(next);
      setState(next);
      if (videoCallWantsSpeaker(next, videoRef.current, pickedRef.current)) toSpeaker();
    });
    return () => { gone = true; };
  }, [supported, callActive, toSpeaker]);

  // 4893: the call turns into a video call (own camera on) while it runs.
  useEffect(() => {
    if (!supported || !callActive || !videoCall) return;
    if (videoCallWantsSpeaker(state, true, pickedRef.current)) toSpeaker();
    // Only the turn to video decides here; route reports go through the listener.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [supported, callActive, videoCall, toSpeaker]);

  useEffect(() => {
    if (!supported) return;
    return () => { if (setRef.current) void nativeSetCallAudioMode(false); };
  }, [supported]);

  const select = useCallback((route: CallAudioRouteId) => {
    pickedRef.current = true;
    void nativeSetCallAudioMode(true, route).then((s) => {
      const next = s ?? legacyCallAudioRoutes(route);
      note(next);
      setState(next);
    });
  }, []);

  return { state: supported && callActive ? state : null, select };
}
