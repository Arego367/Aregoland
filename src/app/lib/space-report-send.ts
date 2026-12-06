/**
 * 2961ax — A REPORT TRAVELS ON ITS OWN, past a soft block.
 *
 * THE FINDING. A report used to ride only inside the full house sync. The
 * server refuses every `/space-sync` of a member with an active soft block
 * „Posten in diesem Haus" (403 `soft_blocked`, 1176) — so a blocked member
 * could not report anyone, while the sheet said „Meldung gesendet" (dev,
 * 19.10.2026: Prüf-B blocked in P64, its report in P65 never reached the
 * founder). Being blocked is exactly when someone may still need to report.
 *
 * THE WAY. The report goes to each recipient as a small message of its own,
 * marked `report: true` at `/space-sync`. Only such a packet passes a soft
 * block (a house ban still stops it — a banned person is out of the house),
 * and the receiving app takes nothing out of a marked packet but this
 * message (`use-inbox-listener.ts`), so the block keeps cutting off posts,
 * full syncs and everything else. The full sync still goes out as before.
 *
 * AN APP THAT DOES NOT KNOW THE KIND YET (the live app runs up to 7 days
 * behind) hands every unknown kind on as a full house sync. A sync with no
 * version skips the version gate, and from an admin or the founder its
 * missing description and tags would be taken as empty. So the message
 * carries a deliberately malformed version (`version: -1`): such an app
 * counts it as stale and rejects it before any merge (`sanitizeIncomingVersionMeta`
 * → null; older still: -1 is below every stored version) — and since 2961at
 * the rejected branch takes the reports out of it anyway.
 *
 * WHAT THE RECEIVER CHECKS ({@link applyIncomingSpaceReport}): the sender is
 * in its roster, every report names this house, and a named reporter is the
 * sender itself (an anonymous one names nobody) — a member can only report as
 * itself. Only reports for my roles land (`mergeIncomingReports`).
 *
 * 5999 — THE ANSWER AND THE RESENDS. „Taken by the server" is not „arrived":
 * the server relays live only (379a) and answers ok either way (1377f). For
 * any other member a missed frame is healed by the next full sync — a
 * soft-blocked member's full syncs are all refused, so its report was lost
 * for good when the recipient's line was down for that one moment (6:P77,
 * 5961i: the first report after the block never reached the founder). Now
 * every report sent is parked (core: `aregoland_space_report_pending`) per
 * recipient device; the recipient answers with the ids it holds
 * (`space-report-ack`, marked like the report so an admin with a block of
 * its own can answer too), and until that answer the report goes again on a
 * growing ladder (10 s, 20 s, 60 s, then 5 min doubling up to an hour, seven
 * days at most). The receiver takes a report once by id, so a resend only
 * brings the answer back.
 */
import type { SpaceReport } from '@/app/lib/spaces-api';
import { sendSpaceSync } from '@/app/lib/spaces-api';
import { localKey } from '@/app/lib/local-store';
import { logDiag, shortId } from '@/app/lib/diagnostics';
import { notifySpacesChanged } from '@/app/lib/spaces-events';
import { houseRoles, houseRolesAct, houseText } from '@/app/lib/core/house-core';

// 4014c (N2, 3642s): the message's shape and the receiver's checks run in the
// core (`core/src/cards/house/chat_unread.rs`, part `roles`); the sending and
// the spaces event stay here.
const T = houseText;

export interface SpaceReportMessage {
  kind: 'space-report';
  space_id: string;
  reports: SpaceReport[];
  /** Always {@link STALE_VERSION_META} — for apps that do not know the kind (see head). */
  versionMeta: typeof STALE_VERSION_META;
}

/** Malformed on purpose: an app without the kind rejects the packet as stale. */
export const STALE_VERSION_META = { version: -1, lastChangedBy: '', lastChangedRole: 'guest', lastChangedAt: '' } as const;

/** More reports than this in one message are not taken (one sheet sends one). */
export const SPACE_REPORT_MESSAGE_MAX = 20;

export function isSpaceReportMessage(payload: unknown): payload is SpaceReportMessage {
  return houseRoles<boolean>('isSpaceReportMessage', { payload: T(payload) });
}

/**
 * 5999: the reports this device sent and still waits on an answer for — read
 * and written only by the core (part `roles`).
 */
export const REPORT_PENDING_KEY = localKey('aregoland_space_report_pending', {
  stays: 'device',
  why: 'Gesendete Meldungen, deren Empfänger den Eingang noch nicht bestätigt hat — dieses Gerät sendet sie bis dahin erneut.',
});

/** Recipient → sender: the ids of the reports it holds (5999). */
export interface SpaceReportAckMessage {
  kind: 'space-report-ack';
  space_id: string;
  report_ids: string[];
  versionMeta: typeof STALE_VERSION_META;
}

/**
 * The one wire call of the report path. Tests replace it (no Olm in a
 * smoke); the app never does. Marked `report: true` both ways (see head).
 */
export const reportTransport = {
  send: (to: string, message: SpaceReportMessage | SpaceReportAckMessage): Promise<{ ok: boolean }> =>
    sendSpaceSync(to, message, { report: true }),
};

/**
 * Send one report to each recipient on its own. `true` = the server took it
 * for at least one recipient (taken, not yet read — the server only relays).
 * 5999: when taken, it is parked for every recipient until that one answers.
 */
export async function sendSpaceReport(spaceId: string, report: SpaceReport, recipientIds: readonly string[]): Promise<boolean> {
  const message = spaceReportMessage(spaceId, report);
  const results = await Promise.all(recipientIds.map(id => reportTransport.send(id, message).catch(() => ({ ok: false }))));
  const taken = results.some(r => r.ok);
  if (taken) {
    houseRolesAct<boolean>('parkReportSend', { message: T(message), to: T([...recipientIds]) });
    sendReportResendsSoon();
  }
  return taken;
}

export function isSpaceReportAckMessage(payload: unknown): payload is SpaceReportAckMessage {
  return houseRoles<boolean>('isSpaceReportAckMessage', { payload: T(payload) });
}

/**
 * 5999, recipient side: answer a report message with the ids this device now
 * holds — also for a report it had already (a resend), never for one it did
 * not take. Called after {@link applyIncomingSpaceReport}.
 */
export function answerSpaceReport(message: SpaceReportMessage, envelopeSpaceId: string, senderId: string): void {
  if (!senderId) return;
  const ack = houseRoles<SpaceReportAckMessage | null>('spaceReportAck', { message: T(message), envelopeSpaceId: T(envelopeSpaceId) });
  if (!ack) return;
  logDiag('sync', 'house report answered', `space=${shortId(envelopeSpaceId)} peer=${shortId(senderId)} n=${ack.report_ids.length}`);
  void reportTransport.send(senderId, ack).catch(() => undefined);
}

/** 5999, sender side: a recipient's answer — that device is waited on no more. */
export function applyIncomingSpaceReportAck(message: SpaceReportAckMessage, envelopeSpaceId: string, senderId: string): boolean {
  const taken = houseRolesAct<boolean>('applyIncomingSpaceReportAck', { message: T(message), envelopeSpaceId: T(envelopeSpaceId), senderId: T(senderId) });
  logDiag('sync', 'house report ack', `space=${shortId(envelopeSpaceId)} peer=${shortId(senderId)} ${taken ? 'taken' : 'not-taken'}`);
  return taken;
}

// ── the resend run (timers stay on the web; the plan is the core's) ─────────

interface ReportResendPlan {
  due: { message: SpaceReportMessage; to: string[] }[];
  next: number | null;
}

let resendTimer: ReturnType<typeof setTimeout> | null = null;
let running: Promise<number> | null = null;
let again = false;

/**
 * One run: the core names what is due (and counts it as sent), the web posts
 * it. Returns how many posts went out. One run at a time; asked during a run,
 * one more follows it. The timer is set to the core's `next`.
 */
export function sendReportResends(): Promise<number> {
  if (running) { again = true; return running; }
  running = (async () => {
    let posted = 0;
    let plan: ReportResendPlan;
    try {
      plan = houseRolesAct<ReportResendPlan>('planReportResends', {});
    } catch {
      return 0;
    }
    for (const d of plan.due) {
      for (const to of d.to) {
        const ok = await reportTransport.send(to, d.message).then((r) => r.ok, () => false);
        logDiag('sync', 'house report resent', `space=${shortId(d.message.space_id)} peer=${shortId(to)}${ok ? '' : ' why=not-taken'}`);
        if (ok) posted++;
      }
    }
    armReportResend(plan.next);
    return posted;
  })().finally(() => {
    running = null;
    if (again) { again = false; sendReportResendsSoon(); }
  });
  return running;
}

/** A run now, after any run under way. */
export function sendReportResendsSoon(): void {
  void sendReportResends().catch(() => 0);
}

function armReportResend(next: number | null): void {
  if (resendTimer) clearTimeout(resendTimer);
  resendTimer = null;
  if (next === null || !Number.isFinite(next)) return;
  resendTimer = setTimeout(() => { resendTimer = null; sendReportResendsSoon(); }, Math.max(1000, next - Date.now()));
}

/** At the inbox line's login: one run now (it arms the timer for the rest). */
export function startSpaceReportResends(): void {
  sendReportResendsSoon();
}

export function stopSpaceReportResends(): void {
  if (resendTimer) clearTimeout(resendTimer);
  resendTimer = null;
}

/** The message one report travels in (the vectors' seam). */
export function spaceReportMessage(spaceId: string, report: SpaceReport): SpaceReportMessage {
  return houseRoles<SpaceReportMessage>('spaceReportMessage', { spaceId: T(spaceId), report: T(report) });
}

/**
 * Take a received report message. Returns the reports that are new here and
 * kept (for the notice), `[]` when nothing changed.
 */
export function applyIncomingSpaceReport(
  message: SpaceReportMessage,
  envelopeSpaceId: string,
  senderId: string,
  myDeviceId: string,
): SpaceReport[] {
  const added = applyIncomingSpaceReportRecord(message, envelopeSpaceId, senderId, myDeviceId);
  if (added.length > 0) notifySpacesChanged();
  return added;
}

/** The record part of {@link applyIncomingSpaceReport}: the event stays with the caller (the vectors' seam). */
export function applyIncomingSpaceReportRecord(
  message: SpaceReportMessage,
  envelopeSpaceId: string,
  senderId: string,
  myDeviceId: string,
): SpaceReport[] {
  return houseRolesAct<SpaceReport[]>('applyIncomingSpaceReportRecord', {
    message: T(message), envelopeSpaceId: T(envelopeSpaceId), senderId: T(senderId), myDeviceId: T(myDeviceId),
  });
}
