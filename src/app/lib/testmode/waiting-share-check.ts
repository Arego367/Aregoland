/**
 * 6912k (card 4 4.81): a share that waits for „Annehmen" never takes the app
 * down. The clearing runs in App's first effect; a throw there is a white
 * screen at every start for as long as the share waits.
 *
 * Made-up sharer and appointments beside whatever really waits; no handler
 * files anything, nothing is sent, and the made-up questions go again before
 * the page draws.
 */
import '@/app/lib/calendar-share';
import { CoreCard, CoreNotReady, whenCards } from '@/app/lib/core/app-core';
import { peopleAct } from '@/app/lib/core/people-core';
import { getPendingShare, loadPendingShares, reconcilePendingShares, shareIdOf, type PendingShare, type ShareHandler, type ShareKind } from '@/app/lib/share-consent';
import type { ShareableName } from '@/app/lib/shareable-name';

function park(objectId: string, payload: unknown): string {
  const id = shareIdOf('calendar', objectId);
  const share: PendingShare = {
    id, kind: 'calendar', objectId, fromDeviceId: 'testlauf', fromName: 'Testlauf' as ShareableName,
    title: 'Testlauf', receivedAt: Date.now(), payload,
  };
  peopleAct('consent', { op: 'save', list: JSON.stringify([...loadPendingShares(), share]) });
  if (!getPendingShare(id)) throw new Error('die Test-Freigabe ließ sich nicht ablegen');
  return id;
}

const drop = (id: string): void => { peopleAct('consent', { op: 'remove', id }); };

function clearing(what: string, run: () => void): void {
  try { run(); } catch (err) {
    throw new Error(`${what}: das Aufräumen bricht ab und nähme beim Start die ganze App mit (${err instanceof Error ? err.message : String(err)})`);
  }
}

/** A share its real handler cannot read keeps its question, and nothing is thrown. */
export function brokenShareStays(): void {
  const id = park(`testlauf-kaputt-${Date.now().toString(36)}`, {});
  try {
    clearing('unlesbare Freigabe', () => reconcilePendingShares());
    if (!getPendingShare(id)) throw new Error('die unlesbare Freigabe ist ohne Antwort verschwunden');
  } finally {
    drop(id);
  }
}

/** Before the cards module stands nothing is asked; once it does, a known share goes. */
export async function earlyStartWaits(): Promise<void> {
  const objectId = `testlauf-frueh-${Date.now().toString(36)}`;
  let stands = false;
  let taken = 0;
  const handler: ShareHandler = {
    isKnown: (p) => {
      if (!stands) throw new CoreNotReady(CoreCard.Day);
      return (p as { testlauf?: string }).testlauf === objectId;
    },
    apply: () => { taken++; },
  };
  const id = park(objectId, { testlauf: objectId });
  try {
    clearing('Start vor dem Kalender', () => reconcilePendingShares(() => stands, new Map<ShareKind, ShareHandler>([['calendar', handler]])));
    if (taken > 0 || !getPendingShare(id)) throw new Error('die Freigabe wurde aufgeräumt, bevor der Kalender da war');
    stands = true;
    // The clearing hangs on the same promise and was there first.
    await whenCards();
    await Promise.resolve();
    if (taken !== 1 || getPendingShare(id)) throw new Error(`sobald der Kalender da ist, wird nicht aufgeräumt (übernommen: ${taken})`);
  } finally {
    drop(id);
  }
}
