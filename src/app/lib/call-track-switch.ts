/**
 * 6873 — the call's own microphone and camera, on or off: the track itself is
 * the only place that says so. A track announces no change of `enabled`, so
 * the house and group call's screen kept a state of its own beside it; a
 * moderator's mute switched the track off and the button went on saying „on“.
 * Whoever switches a track of that call from anywhere does it here, and the
 * screen reads the track (`useOwnTracksOn`).
 */
import { useSyncExternalStore } from 'react';

const listeners = new Set<() => void>();

/** A track was switched by somebody else (LiveKit, on the SFU's order): the screens read again. */
export function ownTracksSwitched(): void {
  for (const tell of [...listeners]) tell();
}

export function switchOwnTrack(track: MediaStreamTrack, on: boolean): void {
  track.enabled = on;
  ownTracksSwitched();
}

/** 6964: cameras stopped for front ↔ back, the other one not there yet — the camera still counts as on. */
const between = new WeakSet<MediaStreamTrack>();

export function betweenCameras(track: MediaStreamTrack, on: boolean): void {
  if (on) between.add(track);
  else between.delete(track);
  ownTracksSwitched();
}

function subscribe(tell: () => void): () => void {
  listeners.add(tell);
  return () => { listeners.delete(tell); };
}

/** `mic`: null while the call has no microphone track yet. `camera`: a running camera whose picture goes out. */
export function useOwnTracksOn(stream: MediaStream | null): { mic: boolean | null; camera: boolean } {
  const micOn = () => stream?.getAudioTracks()[0]?.enabled ?? null;
  const cameraOn = () => stream?.getVideoTracks().some((t) => t.enabled && (t.readyState === 'live' || between.has(t))) ?? false;
  return { mic: useSyncExternalStore(subscribe, micOn), camera: useSyncExternalStore(subscribe, cameraOn) };
}
