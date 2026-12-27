/**
 * 7102b (cards 6 6.74, 10 10.7) — a delete request, its reason and its answer
 * reach only those whose decision counts and the person who asked, run by
 * `house.delete-readers`.
 *
 * A made-up house (made-up-house.ts) with a founder, a member with the
 * founder's authorisation, the one who asks and one who is not concerned, each
 * with a second device. This device stands as one of them in turn. Nothing is
 * sent: asked is whom a message would go to and what a snapshot would hold.
 */
import {
  buildSpaceSnapshots, dropForeignDeleteRequests, indexRecipients, internalRemoveSpaceRecord, internalSaveSpaceRecord,
  readSpaceRecord, readSpaceRecords, storeAllowedRecord, type SpaceIndexFileDeleteRequestRecord,
} from '@/app/lib/space-cloud-index-sync';
import { dropMadeUpHouse, layMadeUpHouse, type MadeUpHouse } from '@/app/lib/testmode/made-up-house';

const HOUSE = 'testlauf-anfrage-leser-haus';
const [FOUNDER, MANAGER, ASKER, OTHER] = ['gruender', 'verwalter', 'fragt', 'unbeteiligt'].map((n) => `testlauf-${n}`);
const second = (d: string) => `${d}-zwei`;
type Request = SpaceIndexFileDeleteRequestRecord;

function tidy(): void {
  for (const r of readSpaceRecords('fileDeleteRequest', HOUSE)) internalRemoveSpaceRecord('fileDeleteRequest', HOUSE, r.id);
  dropMadeUpHouse(HOUSE);
}

export interface ReadersProbe { me: string; as(how: Partial<MadeUpHouse>): void; pending(asker?: string): Request; done(): void }

export function readersOpen(me: string): ReadersProbe {
  tidy();
  const as = (how: Partial<MadeUpHouse>) => layMadeUpHouse({
    id: HOUSE, me, role: 'member', founder: FOUNDER,
    others: [{ deviceId: FOUNDER, devices: [second(FOUNDER)] }, { deviceId: MANAGER, devices: [second(MANAGER)], authorised: true }, { deviceId: ASKER, devices: [second(ASKER)] }, { deviceId: OTHER, devices: [second(OTHER)] }],
    ...how,
  });
  as({});
  return {
    me, as, done: tidy,
    pending: (asker = ASKER) => {
      const at = new Date().toISOString();
      return {
        id: `testlauf-anfrage-${crypto.randomUUID()}`, spaceId: HOUSE, updatedAt: at, spaceFileId: 'testlauf-datei', requestedByDeviceId: asker, reason: 'Testlauf',
        status: 'pending', decidedByDeviceId: '', decidedAt: '', decidedReason: '', createdAt: at,
      };
    },
  };
}

const decided = (r: Request): Request => {
  const at = new Date(Date.parse(r.updatedAt) + 1_000).toISOString();
  return { ...r, updatedAt: at, status: 'rejected', decidedByDeviceId: MANAGER, decidedAt: at, decidedReason: 'Testlauf nein' };
};
const held = (r: Request) => readSpaceRecord<Request>('fileDeleteRequest', r.id);
const same = (a: string[], b: string[]) => [...a].sort().join() === [...b].sort().join();
const CONCERNED = [FOUNDER, MANAGER, ASKER].flatMap((d) => [d, second(d)]);

/** The request and its answer go to every device of the founder, the authorised member and the asker, not to the uninvolved one and not to an authorised one whose time is up. */
export function sentToReaders(p: ReadersProbe): void {
  p.as({ authorised: 'ended' });
  const r = p.pending();
  for (const [what, record] of [['Anfrage', r], ['Antwort', decided(r)]] as const) {
    const to = indexRecipients(HOUSE, { kind: 'space-cloud-index', op: 'update', space_id: HOUSE, record_kind: 'fileDeleteRequest', record, ts: record.updatedAt });
    if (!same(to, CONCERNED)) throw new Error(`die ${what} ginge an ${to.join(', ')} statt an ${CONCERNED.join(', ')}`);
  }
  const file = indexRecipients(HOUSE, { kind: 'space-cloud-index', op: 'request', space_id: HOUSE, requester_id: p.me, ts: r.updatedAt });
  if (!file.includes(OTHER)) throw new Error('eine andere Nachricht der Haus-Wolke geht nicht mehr an alle Mitglieder');
}

/** A snapshot holds the request for those it is for, and for no other. */
export function snapshotForReaders(p: ReadersProbe): void {
  p.as({});
  const r = p.pending();
  if (!internalSaveSpaceRecord('fileDeleteRequest', r)) throw new Error('die Prüf-Anfrage ließ sich nicht ablegen');
  const has = (to: string) => buildSpaceSnapshots(HOUSE, to).some((s) => (s.records?.fileDeleteRequest ?? []).some((x) => x.id === r.id));
  for (const d of CONCERNED) if (!has(d)) throw new Error(`im Schnappschuss für ${d} fehlt die Anfrage`);
  for (const d of [OTHER, second(OTHER)]) if (has(d)) throw new Error(`der Schnappschuss für ${d} trägt die Anfrage`);
}

/** An older app still sends to everyone: a device it does not concern keeps neither the request nor the answer; decider and asker do. */
export function keptByReaders(p: ReadersProbe): void {
  const takes = (r: Request) => { const a = storeAllowedRecord('fileDeleteRequest', r); const b = storeAllowedRecord('fileDeleteRequest', decided(r)); return a && b && held(r)?.status === 'rejected'; };
  p.as({});
  const foreign = p.pending();
  if (takes(foreign) || held(foreign)) throw new Error('ein unbeteiligtes Gerät behält Anfrage oder Antwort');
  p.as({ authorised: true });
  if (!takes(p.pending())) throw new Error('ein Entscheider behält Anfrage und Antwort nicht');
  p.as({ owner: 'testlauf-hauptgeraet' });
  if (!takes(p.pending(p.me)) || !takes(p.pending('testlauf-hauptgeraet'))) throw new Error('ein Gerät der Person, die gefragt hat, behält Anfrage und Antwort nicht');
}

/** What lies here from before goes when the house is opened, the own stays; who may decide later gets it again. */
export function oldGoes(p: ReadersProbe): void {
  p.as({});
  const [foreign, mine] = [p.pending(), p.pending(p.me)];
  if (!internalSaveSpaceRecord('fileDeleteRequest', foreign) || !internalSaveSpaceRecord('fileDeleteRequest', mine)) throw new Error('die Prüf-Anfragen ließen sich nicht ablegen');
  dropForeignDeleteRequests(HOUSE);
  if (held(foreign)) throw new Error('eine alte Anfrage liegt noch auf einem unbeteiligten Gerät');
  if (!held(mine)) throw new Error('die eigene Anfrage ist mit weggeräumt');
  p.as({ authorised: true });
  if (!storeAllowedRecord('fileDeleteRequest', foreign)) throw new Error('wer später entscheiden darf, bekommt die offene Anfrage nicht');
  dropForeignDeleteRequests(HOUSE);
  if (!held(foreign)) throw new Error('einem Entscheider wird die offene Anfrage weggeräumt');
}
