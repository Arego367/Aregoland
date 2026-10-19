/**
 * What this device can do, for the built-in test mode (3461e).
 *
 * The test devices (Galaxy, iPhone, laptop, Linux VM, Mac) run the same
 * scenarios, but not every device has a camera, a GPS or a wake channel. A
 * scenario names what it needs; the runner runs it only where the device has
 * all of it (plan 3461a point 4: "the app detects itself what the device can").
 *
 * This file is the pure half: it turns measured facts (`DeviceProbe`) into the
 * set of capabilities. Measuring stands in `device-probe.ts`, so the rule can
 * be checked without a browser (tests/testmode-core.smoke.mjs).
 */

export const CAPABILITIES = [
  'camera',
  'microphone',
  'location',
  'calls',
  'push',
  'notifications',
] as const;

export type Capability = (typeof CAPABILITIES)[number];

/** What was measured on the device — counts and yes/no, nothing identifying. */
export interface DeviceProbe {
  videoInputs: number;
  audioInputs: number;
  geolocation: boolean;
  webrtc: boolean;
  /** Can be woken while the app is closed (FCM, APNs, web push). */
  wakeWhenClosed: boolean;
  /** Can show a system notification. */
  systemNotifications: boolean;
}

export function capabilitiesFrom(p: DeviceProbe): Set<Capability> {
  const caps = new Set<Capability>();
  if (p.videoInputs > 0) caps.add('camera');
  if (p.audioInputs > 0) caps.add('microphone');
  if (p.geolocation) caps.add('location');
  // A call needs the peer connection and something to speak into.
  if (p.webrtc && p.audioInputs > 0) caps.add('calls');
  if (p.wakeWhenClosed) caps.add('push');
  if (p.systemNotifications) caps.add('notifications');
  return caps;
}
