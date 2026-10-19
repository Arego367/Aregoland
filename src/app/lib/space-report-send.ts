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
import { findSpaceMember, mergeIncomingReports, SPACES_KEY } from '@/app/lib/spaces-domain';
import { notifySpacesChanged } from '@/app/lib/spaces-events';
import { readLocal, writeLocal } from '@/app/lib/local-store';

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
  return !!payload && typeof payload === 'object'
    && (payload as { kind?: unknown }).kind === 'space-report'
    && Array.isArray((payload as { reports?: unknown }).reports);
}

/**
 * Send one report to each recipient on its own. `true` = the server took it
 * for at least one recipient (taken, not yet read — the server only relays).
 */
export async function sendSpaceReport(spaceId: string, report: SpaceReport, recipientIds: readonly string[]): Promise<boolean> {
  const message: SpaceReportMessage = { kind: 'space-report', space_id: spaceId, reports: [report], versionMeta: STALE_VERSION_META };
  const results = await Promise.all(recipientIds.map(id => sendSpaceSync(id, message, { report: true })));
  return results.some(r => r.ok);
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
  if (!senderId || !myDeviceId || message.space_id !== envelopeSpaceId) return [];
  if (message.reports.length > SPACE_REPORT_MESSAGE_MAX) return [];
  let spaces: any[];
  try {
    const raw: unknown = JSON.parse(readLocal(SPACES_KEY) ?? '[]');
    spaces = Array.isArray(raw) ? raw : [];
  } catch { return []; }
  const idx = spaces.findIndex(s => s?.id === envelopeSpaceId);
  if (idx < 0) return [];
  const space = spaces[idx];
  const sender = findSpaceMember(space.members ?? [], senderId);
  if (!sender || !findSpaceMember(space.members ?? [], myDeviceId)) return [];
  const own = message.reports.filter(r => !!r && typeof r === 'object'
    && r.spaceId === envelopeSpaceId
    && (r.reporterId === undefined || findSpaceMember(space.members ?? [], r.reporterId)?.deviceId === sender.deviceId));
  const merged = mergeIncomingReports(space.reports, own, myDeviceId, space.members);
  if (merged.added.length === 0) return [];
  const next = spaces.slice();
  next[idx] = { ...space, reports: merged.reports };
  if (!writeLocal(SPACES_KEY, JSON.stringify(next))) return [];
  notifySpacesChanged();
  return merged.added;
}
