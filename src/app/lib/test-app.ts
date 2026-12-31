/**
 * The test app's one door into the real app's code (3653c, card 0.130; Aras
 * 3653a: „Damit haben nur wir diesen Testteil und kein Nutzer auf seinem
 * Handy.“).
 *
 * `__TEST_APP__` is a build flag (vite.config.ts, `AREGOLAND_TEST_APP=1`): set
 * for dev's bundle only, false for live's — the bundle every store shell
 * embeds. Everything of the test mode (`testmode/`) is reached from the rest of
 * the app through this file alone, behind `TEST_APP` and a dynamic import, so
 * the store bundle carries none of it (scripts/check-store-bundle.mjs holds
 * that). Outside a vite build (the smokes under tsx) the flag is absent and
 * the test code runs.
 *
 * The app asks a few things of the test mode while it runs: is this start the
 * test mode (Band 0's line), is a call silent (3489fg), does a contact request
 * come from another test role (3481). The test code answers them once it has
 * started (`setTestHooks`); until then, and always in the store bundle, the
 * answer is the real app's.
 */

declare const __TEST_APP__: boolean | undefined;

export const TEST_APP: boolean = typeof __TEST_APP__ === "boolean" ? __TEST_APP__ : true;

/** App fires it when a call comes in (detail: the caller's chat id and the line's room), for the partner half. */
export const TEST_INCOMING_CALL_EVENT = "aregoland-testmode-incoming-call";
/** The chat screen hangs up a test call on it. */
export const TEST_HANGUP_EVENT = "aregoland-testmode-hangup";

export interface TestHooks {
  isTestMode(): boolean;
  /** Calls `fn` whenever what decides the test mode changed; returns the unsubscribe. */
  onTestModeChange(fn: () => void): () => void;
  callsSilent(): boolean;
  isPartnerDevice(deviceId: string): Promise<boolean>;
  houseStaysOpen(spaceId: string, name: string | undefined): boolean;
}

let hooks: TestHooks | null = null;

export function setTestHooks(h: TestHooks): void {
  hooks = h;
}

/** Is this start the test mode (a test app on dev, or a browser member with the arrival mark)? */
export function isTestModeNow(): boolean {
  return TEST_APP && hooks !== null && hooks.isTestMode();
}

export function onTestModeChange(fn: () => void): () => void {
  return TEST_APP && hooks !== null ? hooks.onTestModeChange(fn) : () => {};
}

/** 3489fg: a test device's calls run silent (microphone muted, the other side not played). */
export function testCallsSilent(): boolean {
  return TEST_APP && hooks !== null && hooks.callsSilent();
}

/**
 * 5530dz: a house a scenario makes up has no server and is still opened on the
 * screen — it stays open without one, unless the scenario is about just that.
 */
export function testHouseStaysOpen(spaceId: string, name: string | undefined): boolean {
  return TEST_APP && hooks !== null && hooks.houseStaysOpen(spaceId, name);
}

/** 3481: on a test device, another role's request is no stranger's. */
export async function isTestPartnerDevice(deviceId: string): Promise<boolean> {
  if (!TEST_APP || hooks === null) return false;
  return hooks.isPartnerDevice(deviceId);
}

/**
 * 3658: what App.tsx hands the scenarios between devices (its P2P line,
 * identity and call paths — testmode/app-bridge.ts reads it). Held here, set
 * straight from App's effect: it was handed over through a dynamic import of
 * app-bridge with no catch, and a page whose import of that piece failed ran
 * on with its identity while every scenario met „the app is not ready"
 * (grosseltern 23.10, 12:18–12:21). Opaque here; app-bridge gives it its type.
 */
let appBridge: unknown = null;

export function offerTestBridge(b: unknown): void {
  if (TEST_APP) appBridge = b;
}

export function offeredTestBridge(): unknown {
  return appBridge;
}

/**
 * 3964: the house screen's running call, as SpacesScreen reports it — the test
 * mode holds it for P152 (testmode/house-partner.ts). Memory only.
 */
export interface TestHouseCallNow {
  spaceId: string;
  /** `SpaceCallState`: idle, joining, active, … */
  state: string;
  /** The error line the house screen shows under the call, or null. */
  error: string | null;
}

let houseCallNow: (TestHouseCallNow & { leave(): void }) | null = null;

export function offerTestHouseCall(call: (TestHouseCallNow & { leave(): void }) | null): void {
  if (TEST_APP) houseCallNow = call;
}

export function offeredTestHouseCall(): (TestHouseCallNow & { leave(): void }) | null {
  return houseCallNow;
}

/**
 * At start, before the first paint (main-app.tsx): the test mode reads its
 * world (the arrival mark, a test app shell's `get_world`) and gives its
 * answers. Nothing in the store bundle.
 */
export async function startTestApp(): Promise<void> {
  if (!TEST_APP) return;
  const { startTestMode } = await import("@/app/lib/testmode/test-start");
  await startTestMode();
}
