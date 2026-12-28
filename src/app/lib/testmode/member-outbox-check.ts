/**
 * 6575x (card 10 10.51, Aras Q1839): the outbox of a house file sent to a
 * member, on this device's own rules and stores. What the member answers,
 * how the bytes are cut, that a full outbox refuses the new copy instead of
 * dropping an old one, and that a house gone from this device takes its
 * waiting copies and their orders for the own Nest along.
 *
 * Made-up house, people and copies. Each made-up copy is parked and taken
 * again in one synchronous moment, so no flush of the app meets it; nothing
 * is sent. One quota row of one byte stays for a made-up sender and leaves by
 * itself after 24 hours.
 */
import { crossOwnerRules, copyCarryReceipt, dropCopiesOfSpace, type CrossOwnerOutboxItem } from '@/app/lib/cross-owner-delivery';
import { xoChunksWhole } from '@/app/lib/cross-owner-receive-rules';
import { xoReplyVerdict, xoResendGapMs, type XoReply, type XoStage } from '@/app/lib/cross-owner-send-rules';
import { houseRoles, houseText } from '@/app/lib/core/house-core';
import { indexRecipients } from '@/app/lib/space-cloud-index-sync';
import { loadSpaces } from '@/app/lib/spaces-domain';
import { dropMadeUpHouse, layMadeUpHouse } from '@/app/lib/testmode/made-up-house';
import { enqueueOrder, loadOrders, removeOrders } from '@/app/lib/delivery-queue';

const HOUSE = 'testlauf-haus';
const MIB = 1024 * 1024;
const OUTBOX_MAX = 50;

const fresh = (what: string): string => `testlauf-${what}-${crypto.randomUUID().slice(0, 8)}`;
const waits = (id: string): boolean => crossOwnerRules.outbox().some((i) => i.deliveryId === id);

const copy = (deliveryId: string, recipientDeviceId: string): CrossOwnerOutboxItem => ({
  deliveryId, recipientDeviceId, recipientName: 'testlauf', spaceId: HOUSE, sourceSpaceFileId: 'testlauf',
  encName: '', encSourceSpaceName: '', mimeType: 'text/plain', plaintextSize: 1, totalBytes: 1, queuedAt: Date.now(), status: 'pending',
});

/** The member's side: who gets which answer to an offer. */
export function offersAnswered(): void {
  const sender = fresh('absender');
  const offer = (over: { totalBytes?: number; deliveryId?: string }, facts: Partial<Parameters<typeof crossOwnerRules.offer>[2]>) =>
    crossOwnerRules.offer(
      { kind: 'cross-owner-delivery', op: 'offer', space_id: HOUSE, deliveryId: fresh('angebot'), sourceSpaceFileId: 'testlauf', encName: 'testlauf', encSourceSpaceName: '', mimeType: 'text/plain', plaintextSize: 1, totalBytes: 1, ...over },
      sender,
      { shares: true, hasCloud: true, running: null, fromSender: 0, total: 0, ...facts },
    );
  const expect = (what: string, got: unknown, want: unknown): void => {
    if (got !== want) throw new Error(`${what}: Antwort ${String(got)} statt ${String(want)}`);
  };
  expect('ein Absender ohne gemeinsames Haus', offer({}, { shares: false }), null);
  expect('ein Mitglied ohne eigene Wolke', offer({}, { hasCloud: false }), 'no_cloud');
  expect('eine Datei über 100 MiB', offer({ totalBytes: 101 * MIB }, {}), 'too_large');
  expect('eine Datei, die gerade ein anderes Gerät überträgt', offer({}, { running: 'testlauf-anderer', fromSender: 1, total: 1 }), null);
  if (offer({}, { fromSender: 2, total: 2 }) === 'accept') throw new Error('eine dritte Datei desselben Absenders zugleich wurde angenommen');
  expect('eine gewöhnliche Haus-Datei', offer({}, {}), 'accept');
}

/** The sender's side: what each answer does to the waiting copy. */
export function answersSettle(): void {
  const cases: [string, XoStage, XoReply, 'remove' | 'noCloud' | 'keep'][] = [
    ['keine Antwort', 'offer', null, 'keep'],
    ['noch keine eigene Wolke', 'offer', { op: 'reject', reason: 'no_cloud' }, 'noCloud'],
    ['gerade kein Platz', 'offer', { op: 'reject', reason: 'quota' }, 'keep'],
    ['schon abgelegt', 'offer', { op: 'ack' }, 'remove'],
    ['Leitung weg beim Übertragen', 'stream', null, 'keep'],
    ['abgelegt', 'stream', { op: 'ack' }, 'remove'],
  ];
  for (const [what, stage, reply, want] of cases) {
    const got = xoReplyVerdict(stage, reply).outbox;
    if (got !== want) throw new Error(`„${what}“: die Kopie im Ausgang ${got} statt ${want}`);
  }
  if (xoReplyVerdict('offer', { op: 'accept' }).next !== 'stream') throw new Error('nach der Annahme wird nicht übertragen');
}

/** A waiting copy is offered again soon, then less often, and it never stops. */
export function offeredAgain(): void {
  const MINUTE = 60_000;
  if (xoResendGapMs(0) > MINUTE) throw new Error(`der zweite Versuch kommt erst nach ${xoResendGapMs(0) / 1000} s`);
  let before = 0;
  for (const tries of [0, 1, 2, 3, 14, 15, 100, 100_000]) {
    const gap = xoResendGapMs(tries);
    if (!(gap >= before) || gap <= 0) throw new Error(`nach ${tries} Versuchen kommt der nächste nach ${gap} ms, davor waren es ${before} ms`);
    if (gap > 15 * MINUTE) throw new Error(`nach ${tries} Versuchen wartet die Kopie ${gap / MINUTE} Minuten`);
    before = gap;
  }
}

/** The bytes in chunks: cut whole, no more taken than announced. */
export function chunksWhole(): void {
  const total = 600_000;
  const plan = crossOwnerRules.plan(total);
  if (plan.chunks !== Math.ceil(total / plan.chunkSize)) throw new Error(`${total} Bytes in ${plan.chunks} Teilen zu ${plan.chunkSize}`);
  if (xoChunksWhole(plan.chunks - 1, plan.chunks - 1)) throw new Error('eine Datei mit einem fehlenden Teil gilt als ganz');
  if (!xoChunksWhole(plan.chunks - 1, plan.chunks)) throw new Error('eine Datei mit allen Teilen gilt nicht als ganz');
  if (!crossOwnerRules.fits(total - 10, 0, 10, total)) throw new Error('der letzte Teil passt nicht mehr hinein');
  if (crossOwnerRules.fits(total - 10, 0, 11, total)) throw new Error('mehr Bytes als angekündigt gingen durch');
}

/** A full outbox says no to the new copy; every waiting one stays. */
export function fullRefuses(): void {
  const run = fresh('voll');
  const before = crossOwnerRules.outbox().map((i) => i.deliveryId);
  const laid: string[] = [];
  try {
    for (let n = before.length; n < OUTBOX_MAX; n++) {
      const id = `${run}-${n}`;
      if (!crossOwnerRules.enqueue(copy(id, 'testlauf-mitglied'), []).ok) throw new Error(`Ausgang schon mit ${n} Kopien voll`);
      laid.push(id);
    }
    const over = `${run}-mehr`;
    laid.push(over);
    if (crossOwnerRules.enqueue(copy(over, 'testlauf-mitglied'), []).ok || waits(over)) throw new Error('der volle Ausgang nahm eine weitere Kopie an');
    const now = new Set(crossOwnerRules.outbox().map((i) => i.deliveryId));
    const lost = [...before, ...laid.slice(0, -1)].filter((id) => !now.has(id)).length;
    if (lost) throw new Error(`${lost} wartende Kopien fielen aus dem vollen Ausgang`);
  } finally {
    for (const id of laid) if (waits(id)) crossOwnerRules.remove(id);
  }
}

/** Another house leaves the copy alone; its own house gone takes the copy and its order. */
export async function goesWithTheHouse(): Promise<void> {
  const id = fresh('haus');
  const member = fresh('mitglied');
  const receipt = copyCarryReceipt(id);
  const ordered = (): boolean => loadOrders(member).some((o) => o.receipt === receipt);
  try {
    if (!enqueueOrder('relay', null, member, receipt, { source: 'space-file-copy', spaceId: HOUSE, deliveryId: id })) throw new Error('der Auftrag für das eigene Nest ließ sich nicht ablegen');
    if (!crossOwnerRules.enqueue(copy(id, member), []).ok) throw new Error('die erfundene Kopie ließ sich nicht ablegen (Ausgang voll?)');
    const other = await dropCopiesOfSpace('testlauf-anderes-haus');
    if (other !== 0 || !waits(id)) throw new Error('ein anderes Haus nahm die Kopie mit');
    const gone = await dropCopiesOfSpace(HOUSE);
    if (gone !== 1 || waits(id)) throw new Error(`das Haus ist weg, die Kopie wartet noch (${gone} entfernt)`);
    // The order goes through a module loaded on demand.
    for (const until = Date.now() + 5_000; ordered() && Date.now() < until;) await new Promise((r) => setTimeout(r, 50));
    if (ordered()) throw new Error('das Haus ist weg, das eigene Nest trägt die Kopie weiter');
  } finally {
    if (waits(id)) crossOwnerRules.remove(id);
    if (ordered()) removeOrders(member, [receipt]);
  }
}

/**
 * 6575: what this person changes in a house reaches their own further devices
 * too, on whichever of them it was done — a second device that never heard of
 * the file could not send the waiting copy while the first one was off. Asked
 * for the house cloud (`indexRecipients`) and for the rooms' rights.
 */
export function ownDevicesHear(me: string): void {
  const second = fresh('zweitgeraet');
  const first = fresh('erstgeraet');
  const member = fresh('mitglied');
  const index = () => indexRecipients(HOUSE, { kind: 'space-cloud-index', op: 'request', space_id: HOUSE, requester_id: me, ts: new Date().toISOString() });
  const rights = () => houseRoles<string[]>('roomRightsRecipients', { space: houseText(loadSpaces().find((s) => s.id === HOUSE)), me: houseText(me) });
  const expect = (where: string, own: string): void => {
    for (const [what, to] of [['der Haus-Wolke', index()], ['der Raum-Rechte', rights()]] as const) {
      if (!to.includes(own)) throw new Error(`${where}: eine Änderung ${what} geht nicht an das andere eigene Gerät`);
      if (!to.includes(member)) throw new Error(`${where}: eine Änderung ${what} geht nicht mehr an das Mitglied`);
      if (to.includes(me)) throw new Error(`${where}: eine Änderung ${what} geht an dieses Gerät selbst`);
      if (new Set(to).size !== to.length) throw new Error(`${where}: eine Änderung ${what} geht zweimal an dasselbe Gerät`);
    }
  };
  try {
    layMadeUpHouse({ id: HOUSE, me, role: 'member', others: [member], further: [second] });
    expect('auf dem ersten Gerät', second);
    layMadeUpHouse({ id: HOUSE, me, owner: first, role: 'member', others: [member] });
    expect('auf dem zweiten Gerät', first);
  } finally {
    dropMadeUpHouse(HOUSE);
  }
}
