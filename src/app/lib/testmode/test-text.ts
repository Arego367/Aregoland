/**
 * The one form of a test text between test devices (3461g):
 * `[Testlauf] <scenario> <nonce>`, answered by `[Testlauf-Quittung] <nonce>`.
 * Pure — held by tests/testmode-peer.smoke.mjs.
 */

export const TEST_PREFIX = '[Testlauf]';
export const RECEIPT_PREFIX = '[Testlauf-Quittung]';

const NONCE_CHARS = 'abcdefghijklmnopqrstuvwxyz0123456789';

/** Eight plain characters, always eight. */
export function newNonce(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return Array.from(bytes, (b) => NONCE_CHARS[b % NONCE_CHARS.length]).join('');
}

export function testText(scenario: string, nonce: string): string {
  return `${TEST_PREFIX} ${scenario} ${nonce}`;
}

/** A test text's scenario and nonce, or null. */
export function readTestText(text: string): { scenario: string; nonce: string } | null {
  const m = /^\[Testlauf\] ([a-z]+\.[a-z0-9-]+) ([a-z0-9]{4,16})$/.exec(text.trim());
  return m ? { scenario: m[1], nonce: m[2] } : null;
}

export function receiptText(nonce: string): string {
  return `${RECEIPT_PREFIX} ${nonce}`;
}

/**
 * 3489: the callee's side of a red test call — the caller asks with the test
 * text `calls.trail <nonce>`, the partner answers `[Testlauf-Spur] <nonce> <what it saw>`.
 */
export const TRAIL_PREFIX = '[Testlauf-Spur]';

export function trailText(nonce: string, text: string): string {
  return `${TRAIL_PREFIX} ${nonce} ${text}`;
}

/** What the partner saw, from its answer to `nonce`, or null. */
export function readTrailText(text: string, nonce: string): string | null {
  const head = `${TRAIL_PREFIX} ${nonce} `;
  return text.startsWith(head) ? text.slice(head.length) : null;
}

/**
 * A red call's error: what failed, the caller's own steps cut from their start
 * (where a call broke stands last), then the callee's side (when it answered)
 * cut from its END — its notes about this caller stand first and are what
 * says why nobody took the call. The callee gets up to 60 % of the room left.
 */
export function callErrorText(failed: string, caller: string, callee: string | null, max: number): string {
  const tail = (t: string, room: number) => (t.length <= room ? t : `…${t.slice(t.length - Math.max(0, room - 1))}`);
  const head = (t: string, room: number) => (t.length <= room ? t : `${t.slice(0, Math.max(0, room - 1))}…`);
  const start = `${failed} — Anrufer: `;
  if (callee === null) return start + tail(caller, max - start.length);
  const mid = ' — Angerufener: ';
  const room = max - start.length - mid.length;
  const calleeRoom = Math.min(callee.length, Math.floor(room * 0.6));
  return start + tail(caller, room - calleeRoom) + mid + head(callee, calleeRoom);
}

/** 3592: why a call announcement waited, counted per try. */
export interface AnnounceWaits {
  /** The partner answered „busy“ (`<nonce>b`). */
  partnerBusy: number;
  /** 3779: of those, its test run stood paused (`<nonce>p` beside it) — a person or a step file drove it. */
  partnerPaused: number;
  /** Another partner's call was due here. */
  armedHere: number;
  /** A call still ran here. */
  inCallHere: number;
  /** This page was in the background. */
  hiddenHere: number;
  /** 3603: the partner answered nothing in 60 s — asked again, not red at once. */
  unanswered: number;
}

/**
 * The red announce step's error: whose side kept the call back, so a red names
 * the busy side instead of „the partner or this device“.
 */
export function announceGaveUpText(role: string, minutes: number, w: AnnounceWaits): string {
  // 3603: only silence, nobody busy — the announcement never came through.
  if (w.unanswered && !w.partnerBusy && !w.armedHere && !w.inCallHere && !w.hiddenHere) {
    return `${role} hat den Anruf-Hinweis ${minutes} min lang nicht bestätigt (${w.unanswered}× gefragt, je 60 s gewartet)`;
  }
  return `${role} oder dieses Gerät war ${minutes} min lang selbst im Anruf oder im Hintergrund`
    + ` (${role} besetzt ${w.partnerBusy}×${w.partnerPaused ? `, davon ${role} angehalten ${w.partnerPaused}×` : ''}; hier: Anruf erwartet ${w.armedHere}×, im Anruf ${w.inCallHere}×, im Hintergrund ${w.hiddenHere}×)`
    + (w.unanswered ? `; ${role} unbeantwortet ${w.unanswered}×` : '');
}

/** The file name a test picture carries: `testlauf-<scenario>-<nonce>.png` (3461bl). */
export function testFileName(scenario: string, nonce: string): string {
  return `testlauf-${scenario}-${nonce}.png`;
}

export function readTestFileName(name: string | undefined): { scenario: string; nonce: string } | null {
  const m = /^testlauf-([a-z]+\.[a-z0-9-]+)-([a-z0-9]{4,16})\.png$/.exec(name ?? '');
  return m ? { scenario: m[1], nonce: m[2] } : null;
}

/** A 1×1 PNG — the test picture; no camera, no person in it. */
export const TEST_PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

/**
 * 3511: the house scenario's invitation to a partner — the founder device sends
 * `[Testlauf-Haus] <nonce> <code>`, the partner redeems the code and knocks
 * (partner-half.ts), and answers `<nonce>` once the house stands on it. The
 * code is a short code or a children's house on-site token (house-actions.ts).
 */
export const HOUSE_INVITE_PREFIX = '[Testlauf-Haus]';

export function houseInviteText(nonce: string, code: string): string {
  return `${HOUSE_INVITE_PREFIX} ${nonce} ${code}`;
}

export function readHouseInviteText(text: string): { nonce: string; code: string } | null {
  const m = /^\[Testlauf-Haus\] ([a-z0-9]{4,16}) ([A-Z2-9]{4,8}|QR[A-Z2-9]{26})$/.exec(text.trim());
  return m ? { nonce: m[1], code: m[2] } : null;
}

/** The name of a test house — the partner half leaves and clears only houses named so. */
export function testHouseName(nonce: string): string {
  return `Testlauf-Haus ${nonce}`;
}

export function isTestHouseName(name: string | undefined): boolean {
  return /^Testlauf-Haus [a-z0-9]{4,16}$/.test(name ?? '');
}
