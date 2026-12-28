/**
 * useCallRecording — MediaRecorder-basierte Anrufaufnahme mit Einwilligungs-Protokoll
 *
 * Privacy-First: Aufnahme startet NUR wenn alle Teilnehmer zugestimmt haben.
 * Lokale Aufnahme — kein Server-seitiges Recording.
 *
 * Consent-Protokoll via DataChannel:
 *   Initiator sendet 'record-request'
 *   → Empfänger sieht Dialog → 'record-accept' oder 'record-reject'
 *   → Bei Accept: beide Seiten zeigen Aufnahme-Indikator, Initiator startet MediaRecorder
 *   → 'record-stop' beendet die Aufnahme auf beiden Seiten
 *
 * 7126: the side that agreed shows the running recording too and can end it. If the
 * recorder cannot start or breaks off, its side says 'record-stop', so the sign goes.
 *
 * 7139: what became of the file is kept in `call-recording-file.ts`, for the side that recorded.
 */

import { useState, useRef, useCallback, useEffect, useMemo } from 'react';
import type { CallSignal } from '@/app/lib/p2p-manager';
import type { CallType } from '@/app/lib/call-manager';
import { livePicture, recordCall, RECORDING_EXTENSION, type CallRecorder } from '@/app/lib/call-recorder';
import { callRecordingBegins, callRecordingChatLeft, keepCallRecording } from '@/app/lib/call-recording-file';

export type RecordingConsent = 'idle' | 'requesting' | 'pending' | 'accepted' | 'rejected';

export interface CallRecordingState {
  /** Consent-Status */
  consent: RecordingConsent;
  /** This call is being recorded, by this side or by the other one */
  isRecording: boolean;
  /** Aufnahme-Dauer in Sekunden */
  elapsed: number;
  /** Ob der Remote eine Aufnahme angefragt hat (für Dialog) */
  incomingRequest: boolean;
}

export interface CallRecordingActions {
  /** Aufnahme-Anfrage an den anderen Teilnehmer senden */
  requestRecording: () => void;
  /** Eingehende Aufnahme-Anfrage akzeptieren */
  acceptRecording: () => void;
  /** Eingehende Aufnahme-Anfrage ablehnen */
  rejectRecording: () => void;
  /** Aufnahme stoppen (von beiden Seiten möglich) */
  stopRecording: () => void;
  /** Eingehendes Recording-Signal verarbeiten */
  handleRecordingSignal: (action: CallSignal['action']) => void;
  /** Aufräumen bei Call-Ende */
  cleanup: () => void;
}

/** A 'record-stop' that could not leave goes again after this time. */
const STOP_AGAIN_MS = 1000;

export function useCallRecording(
  sendSignal: (signal: CallSignal) => Promise<boolean>,
  callType: CallType,
  localStream: MediaStream | null,
  remoteStream: MediaStream | null,
  contactName: string,
  chatId: string,
): [CallRecordingState, CallRecordingActions] {
  const [consent, setConsent] = useState<RecordingConsent>('idle');
  const [isRecording, setIsRecording] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [incomingRequest, setIncomingRequest] = useState(false);

  const recorderRef = useRef<CallRecorder | null>(null);
  const fileNameRef = useRef('');
  const timerRef = useRef<ReturnType<typeof setInterval>>();
  const isInitiatorRef = useRef(false);
  /** The other side records, and this side agreed to it. */
  const recordedRef = useRef(false);
  const stopSendRef = useRef<{ timer?: ReturnType<typeof setTimeout> } | null>(null);
  const stopRecordingRef = useRef<() => void>(() => {});

  // The other side's tracks change while the call runs (6797, 7069); the recording follows them.
  useEffect(() => recorderRef.current?.follow(remoteStream), [remoteStream]);

  const showRunning = useCallback(() => {
    clearInterval(timerRef.current);
    setIsRecording(true);
    setElapsed(0);
    timerRef.current = setInterval(() => setElapsed((s) => s + 1), 1000);
  }, []);

  /** Whether the recording runs now. */
  const startMediaRecorder = useCallback((): boolean => {
    if (recorderRef.current) return true;
    callRecordingBegins(chatId);
    const nothing = () => { void keepCallRecording(chatId, '', Promise.resolve(null)); return false; };
    if (!localStream && !remoteStream) return nothing();

    // A voice call that shows no picture when both agree stays a voice recording.
    try {
      recorderRef.current = recordCall(
        localStream, remoteStream, callType === 'video' || !!livePicture(remoteStream), () => stopRecordingRef.current(),
      );
    } catch (e) {
      console.warn('[call] recording did not start', e);
      return nothing();
    }
    const ts = new Date().toISOString().replace(/[:.]/g, '-');
    fileNameRef.current = `call-${contactName.replace(/\s+/g, '_')}-${ts}.${RECORDING_EXTENSION}`;

    showRunning();
    return true;
  }, [localStream, remoteStream, callType, contactName, chatId, showRunning]);

  /** Ends the own recorder, if one runs, and saves its file. */
  const saveRecording = useCallback(() => {
    const recorder = recorderRef.current;
    const fileName = fileNameRef.current;
    recorderRef.current = null;
    if (recorder) void keepCallRecording(chatId, fileName, recorder.stop());
  }, [chatId]);

  /** Nobody records any more, as far as this side knows. */
  const clearRecording = useCallback(() => {
    saveRecording();
    recordedRef.current = false;
    clearInterval(timerRef.current);
    setIsRecording(false);
    setElapsed(0);
    setConsent('idle');
    setIncomingRequest(false);
    isInitiatorRef.current = false;
  }, [saveRecording]);

  const dropStopSend = useCallback(() => {
    clearTimeout(stopSendRef.current?.timer);
    stopSendRef.current = null;
  }, []);

  /** Says 'record-stop' until it has left the device. */
  const sendStop = useCallback((left: () => void) => {
    dropStopSend();
    const send: { timer?: ReturnType<typeof setTimeout> } = {};
    stopSendRef.current = send;
    const attempt = async () => {
      const ok = await sendSignal({ _t: 'call', action: 'record-stop', callType }).catch(() => false);
      if (stopSendRef.current !== send) return;
      if (ok) {
        stopSendRef.current = null;
        left();
      } else send.timer = setTimeout(() => { void attempt(); }, STOP_AGAIN_MS);
    };
    void attempt();
  }, [sendSignal, callType, dropStopSend]);

  const requestRecording = useCallback(() => {
    dropStopSend();
    isInitiatorRef.current = true;
    setConsent('requesting');
    sendSignal({ _t: 'call', action: 'record-request', callType });
  }, [sendSignal, callType, dropStopSend]);

  const acceptRecording = useCallback(() => {
    setConsent('accepted');
    setIncomingRequest(false);
    // Der Initiator startet den Recorder, nicht der Akzeptierende
    recordedRef.current = true;
    showRunning();
    void sendSignal({ _t: 'call', action: 'record-accept', callType }).catch(() => false).then((left) => {
      if (left || !recordedRef.current) return;
      // The other side never heard the yes and records nothing: the question stands again.
      recordedRef.current = false;
      if (!recorderRef.current) {
        clearInterval(timerRef.current);
        setIsRecording(false);
        setElapsed(0);
      }
      setConsent('pending');
      setIncomingRequest(true);
    });
  }, [sendSignal, callType, showRunning]);

  const rejectRecording = useCallback(() => {
    setConsent('rejected');
    setIncomingRequest(false);
    sendSignal({ _t: 'call', action: 'record-reject', callType });
    setTimeout(() => setConsent('idle'), 3000);
  }, [sendSignal, callType]);

  const stopRecording = useCallback(() => {
    // While the other side records, the sign stays until the stop is on its way there.
    if (recordedRef.current) {
      saveRecording();
      sendStop(clearRecording);
    } else {
      clearRecording();
      sendStop(() => {});
    }
  }, [saveRecording, clearRecording, sendStop]);
  useEffect(() => { stopRecordingRef.current = stopRecording; }, [stopRecording]);

  const handleRecordingSignal = useCallback((action: CallSignal['action']) => {
    switch (action) {
      case 'record-request':
        // Who asks anew no longer records: its stop was lost on the way.
        if (recordedRef.current) clearRecording();
        setConsent('pending');
        setIncomingRequest(true);
        break;
      case 'record-accept':
        setConsent('accepted');
        // Initiator startet die Aufnahme; cannot it, the other side must not go on showing one.
        if (!isInitiatorRef.current || !startMediaRecorder()) stopRecording();
        break;
      case 'record-reject':
        setConsent('rejected');
        isInitiatorRef.current = false;
        setTimeout(() => setConsent('idle'), 3000);
        break;
      case 'record-stop':
        dropStopSend();
        clearRecording();
        break;
    }
  }, [startMediaRecorder, stopRecording, clearRecording, dropStopSend]);

  const cleanup = useCallback(() => {
    dropStopSend();
    clearRecording();
  }, [dropStopSend, clearRecording]);
  // Without the call window nobody could see or end it.
  useEffect(() => () => { cleanup(); callRecordingChatLeft(chatId); }, [cleanup, chatId]);

  // Stabile Identität für das Actions-Objekt — alle Funktionen sind bereits per
  // useCallback stabil. Sonst bekäme der ChatScreen bei JEDEM Render ein neues
  // Actions-Objekt und würde seinen Anruf-Signal-Handler ständig ab- und neu
  // registrieren (überflüssige Churn rund um den Anruf-Empfang).
  const actions = useMemo(
    () => ({ requestRecording, acceptRecording, rejectRecording, stopRecording, handleRecordingSignal, cleanup }),
    [requestRecording, acceptRecording, rejectRecording, stopRecording, handleRecordingSignal, cleanup],
  );

  return [
    { consent, isRecording, elapsed, incomingRequest },
    actions,
  ];
}
