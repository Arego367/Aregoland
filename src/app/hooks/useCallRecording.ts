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
 */

import { useState, useRef, useCallback, useEffect, useMemo } from 'react';
import type { CallSignal } from '@/app/lib/p2p-manager';
import type { CallType } from '@/app/lib/call-manager';
import { livePicture, recordCall, RECORDING_EXTENSION, type CallRecorder } from '@/app/lib/call-recorder';

export type RecordingConsent = 'idle' | 'requesting' | 'pending' | 'accepted' | 'rejected';

export interface CallRecordingState {
  /** Consent-Status */
  consent: RecordingConsent;
  /** Ob gerade aufgenommen wird */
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

export function useCallRecording(
  sendSignal: (signal: CallSignal) => Promise<boolean>,
  callType: CallType,
  localStream: MediaStream | null,
  remoteStream: MediaStream | null,
  contactName: string,
): [CallRecordingState, CallRecordingActions] {
  const [consent, setConsent] = useState<RecordingConsent>('idle');
  const [isRecording, setIsRecording] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [incomingRequest, setIncomingRequest] = useState(false);

  const recorderRef = useRef<CallRecorder | null>(null);
  const fileNameRef = useRef('');
  const timerRef = useRef<ReturnType<typeof setInterval>>();
  const isInitiatorRef = useRef(false);

  // The other side's tracks change while the call runs (6797, 7069); the recording follows them.
  useEffect(() => recorderRef.current?.follow(remoteStream), [remoteStream]);

  const startMediaRecorder = useCallback(() => {
    if (recorderRef.current || (!localStream && !remoteStream)) return;

    // A voice call that shows no picture when both agree stays a voice recording.
    recorderRef.current = recordCall(localStream, remoteStream, callType === 'video' || !!livePicture(remoteStream));
    const ts = new Date().toISOString().replace(/[:.]/g, '-');
    fileNameRef.current = `call-${contactName.replace(/\s+/g, '_')}-${ts}.${RECORDING_EXTENSION}`;

    setIsRecording(true);
    setElapsed(0);
    timerRef.current = setInterval(() => setElapsed((s) => s + 1), 1000);
  }, [localStream, remoteStream, callType, contactName]);

  const stopMediaRecorder = useCallback(() => {
    const recorder = recorderRef.current;
    const fileName = fileNameRef.current;
    recorderRef.current = null;
    void recorder?.stop().then((blob) => {
      if (!blob) return;
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName;
      a.click();
      URL.revokeObjectURL(url);
    }).catch((e) => console.warn('[call] recording failed', e));
    clearInterval(timerRef.current);
    setIsRecording(false);
    setElapsed(0);
    setConsent('idle');
    setIncomingRequest(false);
    isInitiatorRef.current = false;
  }, []);

  const requestRecording = useCallback(() => {
    isInitiatorRef.current = true;
    setConsent('requesting');
    sendSignal({ _t: 'call', action: 'record-request', callType });
  }, [sendSignal, callType]);

  const acceptRecording = useCallback(() => {
    setConsent('accepted');
    setIncomingRequest(false);
    sendSignal({ _t: 'call', action: 'record-accept', callType });
    // Der Initiator startet den Recorder, nicht der Akzeptierende
  }, [sendSignal, callType]);

  const rejectRecording = useCallback(() => {
    setConsent('rejected');
    setIncomingRequest(false);
    sendSignal({ _t: 'call', action: 'record-reject', callType });
    setTimeout(() => setConsent('idle'), 3000);
  }, [sendSignal, callType]);

  const stopRecording = useCallback(() => {
    sendSignal({ _t: 'call', action: 'record-stop', callType });
    stopMediaRecorder();
  }, [sendSignal, callType, stopMediaRecorder]);

  const handleRecordingSignal = useCallback((action: CallSignal['action']) => {
    switch (action) {
      case 'record-request':
        setConsent('pending');
        setIncomingRequest(true);
        break;
      case 'record-accept':
        setConsent('accepted');
        // Initiator startet die Aufnahme
        if (isInitiatorRef.current) {
          startMediaRecorder();
        }
        break;
      case 'record-reject':
        setConsent('rejected');
        isInitiatorRef.current = false;
        setTimeout(() => setConsent('idle'), 3000);
        break;
      case 'record-stop':
        stopMediaRecorder();
        break;
    }
  }, [startMediaRecorder, stopMediaRecorder]);

  const cleanup = useCallback(() => {
    stopMediaRecorder();
  }, [stopMediaRecorder]);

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
