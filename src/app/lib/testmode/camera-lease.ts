/**
 * 5365l (CEO 5365l, tester 5365k): camera scenarios never run at the same time
 * on two roles of one computer. A Windows webcam is held by one process: on the
 * laptop chrome-laptop and edge-laptop started media.moment-camera 91 ms apart,
 * and the second got NotReadableError — the app's „belegt" sentence, right for a
 * person, wrong for the test. So before a scenario that opens the camera the
 * run takes its computer's camera lease on the test server; held by a sibling
 * role, another scenario runs now and the camera one comes back in a later
 * round. A partner half that accepts a call takes it too, so no sibling starts
 * a camera scenario into a running video call. A camera busy for any other
 * reason stays a red of its own.
 *
 * One page can hold the lease twice (its round and a served call); the server
 * is told `give` only when the last of them ends.
 */
import { DEFAULT_TIMEOUT_MS } from '@/app/lib/testmode/runner';
import { giveCameraLeaseOnServer, takeCameraLeaseOnServer, type CameraLease } from '@/app/lib/testmode/roles-api';
import type { Scenario } from '@/app/lib/testmode/scenarios';

/** Scenarios that open the camera without `camera` in their needs (they also run, camera-less, on a device without one). */
const CAMERA_TOO: ReadonlySet<string> = new Set(['calls.camera-switch', 'house.call']);

export function usesCamera(s: Pick<Scenario, 'id' | 'needs'>): boolean {
  return s.needs.includes('camera') || CAMERA_TOO.has(s.id);
}

/** Slack on top of a scenario's own limit — the report and the next pick. */
const LEASE_SLACK_MS = 30_000;

let held = 0;

/** Takes the lease for `ms`; `granted` counts one more holder on this page. */
export async function takeCameraLease(ms: number, take: (ttl: number) => Promise<CameraLease> = takeCameraLeaseOnServer): Promise<CameraLease> {
  const r = await take(ms + LEASE_SLACK_MS);
  if (r.state === 'granted') held++;
  return r;
}

/** For one scenario: its limit plus the slack. */
export function takeCameraLeaseFor(s: Pick<Scenario, 'timeoutMs'>, take?: (ttl: number) => Promise<CameraLease>): Promise<CameraLease> {
  return takeCameraLease(s.timeoutMs ?? DEFAULT_TIMEOUT_MS, take);
}

/** Ends one holder; the server hears `give` when none is left. */
export function giveCameraLease(give: () => Promise<void> = giveCameraLeaseOnServer): void {
  if (held <= 0) return;
  held--;
  if (held === 0) void give().catch(() => {});
}

export function cameraLeaseHeld(): number {
  return held;
}

/**
 * 7060: a scenario cut off at its limit never reaches its own clean-up. On
 * firefox-laptop one hung with the webcam on, its lease went back, and the next
 * two roles got NotReadableError for as long as Firefox kept the camera. So the
 * run notes what each scenario opens and switches it off itself before the
 * lease goes back, also a camera that is only answered afterwards.
 */
interface CameraRun { tracks: MediaStreamTrack[]; cut: boolean; spare: () => boolean }
let cameraRun: CameraRun | null = null;
let watching = false;

function watchCameraRequests(): void {
  const proto = typeof MediaDevices === 'undefined' ? null : MediaDevices.prototype;
  if (watching || !proto?.getUserMedia) return;
  watching = true;
  const real = proto.getUserMedia;
  proto.getUserMedia = async function (this: MediaDevices, constraints?: MediaStreamConstraints) {
    const run = cameraRun;
    const stream = await real.call(this, constraints);
    if (run && !run.spare()) {
      run.tracks.push(...stream.getVideoTracks());
      if (run.cut) stopCamera(run);
    }
    return stream;
  };
}

function stopCamera(run: CameraRun): void {
  for (const track of run.tracks.splice(0)) track.stop();
}

/** A scenario starts. `spare` — a call runs on this page that is not the scenario's to end; its camera stays on. */
export function noteCameraRun(spare: () => boolean): void {
  watchCameraRequests();
  cameraRun = { tracks: [], cut: false, spare };
}

/** The scenario is over. Red or interrupted (`clean` false): the camera it left on goes off. */
export function endCameraRun(clean: boolean): void {
  const run = cameraRun;
  cameraRun = null;
  if (!run || clean) return;
  run.cut = true;
  stopCamera(run);
}
