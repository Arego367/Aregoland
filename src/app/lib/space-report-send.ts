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
 */
import type { SpaceReport } from '@/app/lib/spaces-api';
import { sendSpaceSync } from '@/app/lib/spaces-api';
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
 * Send one report to each recipient on its own. `true` = the server took it
 * for at least one recipient (taken, not yet read — the server only relays).
 */
export async function sendSpaceReport(spaceId: string, report: SpaceReport, recipientIds: readonly string[]): Promise<boolean> {
  const message = spaceReportMessage(spaceId, report);
  const results = await Promise.all(recipientIds.map(id => sendSpaceSync(id, message, { report: true })));
  return results.some(r => r.ok);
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
