/**
 * Measures the facts `capabilities.ts` judges (3461e). Read-only: it asks for
 * no permission — `enumerateDevices` lists the kinds of inputs without one,
 * only their names stay empty, and names are not wanted here.
 */

import type { DeviceProbe } from '@/app/lib/testmode/capabilities';
import { notifCapability, refreshShellNotifPermission } from '@/app/lib/notif-capability';

export async function probeDevice(): Promise<DeviceProbe> {
  let videoInputs = 0;
  let audioInputs = 0;
  try {
    const devices = (await navigator.mediaDevices?.enumerateDevices?.()) ?? [];
    for (const d of devices) {
      if (d.kind === 'videoinput') videoInputs++;
      else if (d.kind === 'audioinput') audioInputs++;
    }
  } catch {
    // No media API (or refused): the device counts as without camera/mic.
  }
  // 3547: in a phone shell the permission is the shell's own — measured first.
  await refreshShellNotifPermission();
  const notif = notifCapability();
  return {
    videoInputs,
    audioInputs,
    geolocation: typeof navigator !== 'undefined' && 'geolocation' in navigator,
    webrtc: typeof RTCPeerConnection !== 'undefined',
    wakeWhenClosed: notif.wakeWhenClosed,
    systemNotifications: notif.systemNotifications,
  };
}
