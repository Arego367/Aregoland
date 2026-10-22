/**
 * Measures the facts `capabilities.ts` judges (3461e). Read-only: it asks for
 * no permission — `enumerateDevices` lists the kinds of inputs without one,
 * only their names stay empty, and names are not wanted here.
 *
 * 3621: no question here may hold the run's start. A page without focus may
 * get no answer to `enumerateDevices` (the spec's focus step), and the
 * iPhone's page relaunched by the Mac got none — its run never started, the role stood
 * silent, and every partner's pair room waited on it. Each question gets
 * `PROBE_WAIT_MS`; the ones left unanswered are named, and the run asks them
 * again before its next scenario (test-run.ts).
 */

import type { DeviceProbe } from '@/app/lib/testmode/capabilities';
import { notifCapability, refreshShellNotifPermission } from '@/app/lib/notif-capability';

export const PROBE_WAIT_MS = 5_000;

/** What the device did not answer within `PROBE_WAIT_MS` — counted as „not there" until asked again. */
export type ProbeQuestion = 'media' | 'notifications';

export interface ProbeResult {
  probe: DeviceProbe;
  unanswered: ProbeQuestion[];
}

const LATE = Symbol('late');

export async function answeredWithin<T>(work: Promise<T>, ms: number): Promise<T | typeof LATE> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<typeof LATE>((resolve) => { timer = setTimeout(() => resolve(LATE), ms); });
  try {
    return await Promise.race([work, late]);
  } finally {
    clearTimeout(timer);
  }
}

export function isLate(v: unknown): v is typeof LATE {
  return v === LATE;
}

export async function probeDevice(waitMs = PROBE_WAIT_MS): Promise<ProbeResult> {
  const unanswered: ProbeQuestion[] = [];
  let videoInputs = 0;
  let audioInputs = 0;
  try {
    const devices = await answeredWithin(Promise.resolve(navigator.mediaDevices?.enumerateDevices?.() ?? []), waitMs);
    if (isLate(devices)) unanswered.push('media');
    else {
      for (const d of devices) {
        if (d.kind === 'videoinput') videoInputs++;
        else if (d.kind === 'audioinput') audioInputs++;
      }
    }
  } catch {
    // No media API (or refused): the device counts as without camera/mic.
  }
  // 3547: in a phone shell the permission is the shell's own — measured first.
  if (isLate(await answeredWithin(refreshShellNotifPermission(), waitMs))) unanswered.push('notifications');
  const notif = notifCapability();
  return {
    probe: {
      videoInputs,
      audioInputs,
      geolocation: typeof navigator !== 'undefined' && 'geolocation' in navigator,
      webrtc: typeof RTCPeerConnection !== 'undefined',
      wakeWhenClosed: notif.wakeWhenClosed,
      systemNotifications: notif.systemNotifications,
    },
    unanswered,
  };
}
