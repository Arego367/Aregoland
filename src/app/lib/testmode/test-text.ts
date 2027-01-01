/**
 * The one form of a test text between test devices (3461g):
 * `[Testlauf] <scenario> <nonce>`, answered by `[Testlauf-Quittung] <nonce>`.
 * Pure — held by tests/testmode-peer.smoke.mjs.
 *
 * 3642bl: the forms are the core's (`core/src/testmode/text.rs`, the test
 * module) — a native test app writes and reads exactly the same, or its
 * partner on the web never answers. These are adapters; the prefixes stay
 * here as the forms' names (the core's read model carries the same:
 * change both together).
 */

import { askTestCore, num } from '@/app/lib/testmode/testmode-core';

export const TEST_PREFIX = '[Testlauf]';
export const RECEIPT_PREFIX = '[Testlauf-Quittung]';

const NONCE_CHARS = 'abcdefghijklmnopqrstuvwxyz0123456789';

/** Eight plain characters, always eight. */
export function newNonce(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return Array.from(bytes, (b) => NONCE_CHARS[b % NONCE_CHARS.length]).join('');
}

export function testText(scenario: string, nonce: string): string {
  return askTestCore({ q: 'testText', scenario, nonce });
}

/** A test text's scenario and nonce, or null — only the whole (trimmed) message in the exact form. */
export function readTestText(text: string): { scenario: string; nonce: string } | null {
  return askTestCore({ q: 'readTestText', text });
}

export function receiptText(nonce: string): string {
  return askTestCore({ q: 'receiptText', nonce });
}

/**
 * 3489: the callee's side of a red test call — the caller asks with the test
 * text `calls.trail <nonce>`, the partner answers `[Testlauf-Spur] <nonce> <what it saw>`.
 */
export const TRAIL_PREFIX = '[Testlauf-Spur]';

export function trailText(nonce: string, text: string): string {
  return askTestCore({ q: 'trailText', nonce, text });
}

/** What the partner saw, from its answer to `nonce`, or null. */
export function readTrailText(text: string, nonce: string): string | null {
  return askTestCore({ q: 'readTrailText', text, nonce });
}

/**
 * A red call's error: what failed, the caller's own steps cut from their start
 * (where a call broke stands last), then the callee's side (when it answered)
 * cut from its END — its notes about this caller stand first and are what
 * says why nobody took the call. The callee gets up to 60 % of the room left.
 */
export function callErrorText(failed: string, caller: string, callee: string | null, max: number): string {
  return askTestCore({ q: 'callErrorText', failed, caller, callee, max: num(max) });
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
  const waits = { partnerBusy: num(w.partnerBusy), partnerPaused: num(w.partnerPaused), armedHere: num(w.armedHere), inCallHere: num(w.inCallHere), hiddenHere: num(w.hiddenHere), unanswered: num(w.unanswered) };
  return askTestCore({ q: 'announceGaveUpText', role, minutes: num(minutes), waits });
}

/** The file name a test picture carries: `testlauf-<scenario>-<nonce>.png` (3461bl). */
export function testFileName(scenario: string, nonce: string): string {
  return askTestCore({ q: 'testFileName', scenario, nonce });
}

/** 6251aq: the test PDF's name, `testlauf-<scenario>-<nonce>.pdf` — answered by the partner as a picture is. */
export function testDocumentName(scenario: string, nonce: string): string {
  return askTestCore({ q: 'testDocumentName', scenario, nonce });
}

export function readTestFileName(name: string | undefined): { scenario: string; nonce: string } | null {
  return askTestCore({ q: 'readTestFileName', name });
}

/** A 1×1 PNG — the test picture; no camera, no person in it. */
export const TEST_PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
/** 6251aq: the smallest PDF a document row takes — header and end mark, no page. */
export const TEST_PDF_B64 = btoa('%PDF-1.4\n%Testlauf\n%%EOF\n');

/**
 * 3511: the house scenario's invitation to a partner — the founder device sends
 * `[Testlauf-Haus] <nonce> <code>`, the partner redeems the code and knocks
 * (partner-half.ts), and answers `<nonce>` once the house stands on it. The
 * code is a short code or a children's house on-site token (house-actions.ts).
 */
export const HOUSE_INVITE_PREFIX = '[Testlauf-Haus]';

export function houseInviteText(nonce: string, code: string): string {
  return askTestCore({ q: 'houseInviteText', nonce, code });
}

export function readHouseInviteText(text: string): { nonce: string; code: string } | null {
  return askTestCore({ q: 'readHouseInviteText', text });
}

/** The name of a test house — the partner half leaves and clears only houses named so. */
export function testHouseName(nonce: string): string {
  return askTestCore({ q: 'testHouseName', nonce });
}

// 5530dz: the test house a scenario closes for want of a server.
let serverless: string | null = null;
export function setServerlessTestHouse(spaceId: string | null): void { serverless = spaceId; }
export function isServerlessTestHouse(spaceId: string): boolean { return serverless === spaceId; }

// 5530mb: a made-up house (made-up-house.ts) has no server either. It carries no test house's
// name, and the app closed it on every real device while a scenario stood on its pages.
const madeUp = new Set<string>();
export function setMadeUpHouse(spaceId: string, there: boolean): void { if (there) madeUp.add(spaceId); else madeUp.delete(spaceId); }
export function isMadeUpHouse(spaceId: string): boolean { return madeUp.has(spaceId); }

export function isTestHouseName(name: string | undefined): boolean {
  return askTestCore({ q: 'isTestHouseName', name });
}
