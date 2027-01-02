/**
 * 7168 (card 10 10.7) — an open house cloud asks the members once per opening,
 * not on every redraw of the screen around it; run by `house.cloud-opening`.
 *
 * The real view of a made-up house (made-up-house.ts), off the page. Each ask
 * for the house index first clears away a delete request that is not for this
 * device (7102b): such a request is laid, and whether it is gone tells
 * whether the view has asked. Nobody of the house has a key, nothing is sent.
 */
import { createElement } from 'react';
import { flushSync } from 'react-dom';
import type { getSigningKey } from '@/app/auth/identity';
import { internalRemoveSpaceRecord, internalSaveSpaceRecord, readSpaceRecord, readSpaceRecords, type SpaceIndexFileDeleteRequestRecord } from '@/app/lib/space-cloud-index-sync';
import { lookFor, SCREEN } from '@/app/lib/testmode/cloud-trash-check';
import { dropMadeUpHouse, layMadeUpHouse } from '@/app/lib/testmode/made-up-house';
import { probeRoot } from '@/app/lib/testmode/probe-root';

const HOUSE = 'testlauf-oeffnen-haus';
const MEMBER = 'testlauf-oeffnen-mitglied';
const REDRAWS = 10;
/** An ask of the view goes out in the redraw itself; this leaves room for a slow device. */
const SETTLE_MS = 400;

function tidy(): void {
  for (const r of readSpaceRecords('fileDeleteRequest', HOUSE)) internalRemoveSpaceRecord('fileDeleteRequest', HOUSE, r.id);
  dropMadeUpHouse(HOUSE);
}

/** Lays a request of another member; answers whether the view has asked since. */
function layMark(): () => boolean {
  const at = new Date().toISOString();
  const mark: SpaceIndexFileDeleteRequestRecord = {
    id: `testlauf-anfrage-${crypto.randomUUID()}`, spaceId: HOUSE, updatedAt: at, spaceFileId: 'testlauf-datei', requestedByDeviceId: MEMBER, reason: 'Testlauf',
    status: 'pending', decidedByDeviceId: '', decidedAt: '', decidedReason: '', createdAt: at,
  };
  if (!internalSaveSpaceRecord('fileDeleteRequest', mark)) throw new Error('die Prüf-Anfrage ließ sich nicht ablegen');
  return () => !readSpaceRecord('fileDeleteRequest', mark.id);
}

export interface OpeningProbe { opens(): Promise<void>; redraws(): Promise<void>; returns(): Promise<void>; done(): void }

export async function openingOpen(signal: AbortSignal, me: string, key: ReturnType<typeof getSigningKey>): Promise<OpeningProbe> {
  const { default: SpaceCloudTab } = await import('@/app/components/SpaceCloudTab');
  tidy();
  layMadeUpHouse({ id: HOUSE, me, role: 'guest', others: [MEMBER] });
  const until = lookFor(signal);
  const at = probeRoot(signal, SCREEN);
  // As the house screen may hand it down: every redraw with a new key object and a new member list.
  const draw = () => flushSync(() => at.root.render(createElement(SpaceCloudTab, {
    spaceId: HOUSE, spaceName: 'Testlauf', actorDeviceId: me, signingKey: { ...key }, canWrite: false, canDelete: false, isFounder: false,
    spaceMembers: [{ deviceId: me, displayName: 'Testlauf', role: 'guest' }, { deviceId: MEMBER, displayName: 'Testlauf', role: 'member' }],
  })));
  return {
    async opens() {
      const asked = layMark();
      draw();
      await until('beim Öffnen fragt die Haus-Wolke niemanden', asked);
    },
    async redraws() {
      const asked = layMark();
      for (let i = 1; i <= REDRAWS; i++) {
        draw();
        await new Promise((r) => setTimeout(r, SETTLE_MS / REDRAWS));
        if (asked()) throw new Error(`die offene Haus-Wolke fragt beim ${i}. Neuzeichnen noch einmal`);
      }
      await new Promise((r) => setTimeout(r, SETTLE_MS));
      if (asked()) throw new Error('die offene Haus-Wolke fragt nach dem Neuzeichnen noch einmal');
    },
    async returns() {
      const asked = layMark();
      window.dispatchEvent(new Event('online'));
      await until('wieder online fragt die offene Haus-Wolke nicht nach', asked);
    },
    done() { at.done(); tidy(); },
  };
}
