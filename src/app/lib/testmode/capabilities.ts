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
 *
 * 3642bl: the rule is the core's (`core/src/testmode/rules.rs`, the test
 * module), the same a native test app runs; these are adapters.
 * `CAPABILITIES` stays as the type's vocabulary (the core's read model
 * carries the same list, `vectors/testmode.json` holds them equal).
 */

import { askTestCore, num } from '@/app/lib/testmode/testmode-core';

export const CAPABILITIES = [
  'camera',
  'microphone',
  'location',
  'calls',
  'push',
  'notifications',
  'partner',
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
  const probe = {
    videoInputs: num(p.videoInputs),
    audioInputs: num(p.audioInputs),
    geolocation: p.geolocation,
    webrtc: p.webrtc,
    wakeWhenClosed: p.wakeWhenClosed,
    systemNotifications: p.systemNotifications,
  };
  return new Set(askTestCore<Capability[]>({ q: 'capabilities', probe }));
}

/**
 * `partner` is no fact of this device but of the test server: a second
 * device holds a role (3476). Asked anew each round — `partnerCount` null
 * means the list could not be fetched, and then the partner scenarios run
 * anyway, so the fetch error shows red instead of hiding behind „absent".
 */
export function withPartner(caps: ReadonlySet<Capability>, partnerCount: number | null): Set<Capability> {
  return new Set(askTestCore<Capability[]>({ q: 'withPartner', caps: [...caps], partnerCount: partnerCount === null ? null : num(partnerCount) }));
}
