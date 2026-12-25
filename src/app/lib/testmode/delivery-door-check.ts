/**
 * 6575x (card 0 0.57): the delivery door itself. Three made-up members of a
 * circle get one text through `deliver` with a made-up wire that only writes
 * down what the door asks of it: nothing is sent, parked or woken for real.
 *
 * `one` acknowledges, `two` does not, `three` is away.
 */
import { deliver, type AckId, type DeliveryOutcome, type DeliveryTarget } from '@/app/lib/delivery-pipeline';
import { noteDeliveryReceipts } from '@/app/lib/delivery-diag';

interface Act { do: 'park' | 'send' | 'unpark' | 'wake'; who: string; ack: AckId }
export interface DoorRun { acts: Act[]; outcome: DeliveryOutcome; one: string; two: string; three: string }

export async function runDoor(): Promise<DoorRun> {
  const run = crypto.randomUUID().slice(0, 8);
  const [one, two, three] = ['eins', 'zwei', 'drei'].map((n) => `testlauf-${n}-${run}`);
  const acts: Act[] = [];
  const rooms = new Map<string, string>();
  const note = (what: Act['do'], t: DeliveryTarget, ack: AckId): void => { rooms.set(t.deviceId, t.roomId); acts.push({ do: what, who: t.deviceId, ack }); };
  const outcome = await deliver('group-message', { fromDeviceId: `testlauf-ich-${run}`, anchors: [one, two, three] }, {
    park: (t, ack) => { note('park', t, ack); },
    send: async (t, ack) => { note('send', t, ack); return t.deviceId !== three; },
    unpark: (t, ack) => { note('unpark', t, ack); },
    wake: (t) => { note('wake', t, null); },
    acknowledges: (t) => t.deviceId !== two,
  });
  // The delivery probe would report a receipt missing a minute later.
  for (const a of acts) if (a.do === 'send' && a.ack) noteDeliveryReceipts(rooms.get(a.who) ?? '', [a.ack]);
  return { acts, outcome, one, two, three };
}

const whoDid = (r: DoorRun, what: Act['do']): string[] => r.acts.filter((a) => a.do === what).map((a) => a.who);
const same = (a: readonly string[], b: readonly string[]): boolean => [...a].sort().join() === [...b].sort().join();

/** Every target is parked before the first one is sent to, each once. */
export function parkedFirst(r: DoorRun): void {
  const all = [r.one, r.two, r.three];
  if (!same(whoDid(r, 'park'), all)) throw new Error(`${whoDid(r, 'park').length} von 3 Empfängern vorgemerkt`);
  if (!same(whoDid(r, 'send'), all)) throw new Error(`an ${whoDid(r, 'send').length} von 3 Empfängern gesendet`);
  const lastPark = r.acts.map((a) => a.do).lastIndexOf('park');
  if (lastPark > r.acts.findIndex((a) => a.do === 'send')) throw new Error('gesendet, bevor alle vorgemerkt waren');
}

/** What is parked and what is sent carry the same receipt id — only for who acknowledges. */
export function receiptMatches(r: DoorRun): void {
  const ack = (what: Act['do'], who: string): AckId => r.acts.find((a) => a.do === what && a.who === who)?.ack ?? null;
  for (const who of [r.one, r.three]) {
    if (!ack('park', who) || ack('park', who) !== ack('send', who)) throw new Error('Vormerkung und Sendung tragen nicht dieselbe Quittungs-Kennung');
  }
  if (ack('send', r.two)) throw new Error('ein Gerät, das nicht quittiert, bekam eine Quittungs-Kennung');
}

/** Sent without a receipt to come: cleared at once. With one, or not sent: it waits. */
export function clearsOnlySent(r: DoorRun): void {
  const cleared = whoDid(r, 'unpark');
  if (cleared.includes(r.one)) throw new Error('eine Nachricht ist aus der Warteschlange, bevor sie quittiert wurde');
  if (cleared.includes(r.three)) throw new Error('eine nicht gesendete Nachricht ist aus der Warteschlange');
  if (!same(cleared, [r.two])) throw new Error('eine gesendete Nachricht ohne Quittung bleibt für immer in der Warteschlange');
}

/** Only who was not reached is woken, and the outcome says so. */
export function wakesUnreached(r: DoorRun): void {
  if (!same(whoDid(r, 'wake'), [r.three])) throw new Error(`geweckt: ${whoDid(r, 'wake').length} Geräte, nicht genau das unerreichte`);
  const o = r.outcome;
  if (!o.delivered || !same(o.pendingDeviceIds, [r.three]) || !same(o.wokenDeviceIds, [r.three])) throw new Error('das Ergebnis nennt nicht genau das unerreichte Gerät');
}

/** What does not go through this door says so instead of a silent nothing. */
export async function houseStaysOutside(): Promise<void> {
  let used = false;
  let refused = false;
  try { await deliver('space', { fromDeviceId: 'testlauf-ich', anchors: ['testlauf-eins'] }, { send: async () => { used = true; return true; } }); } catch { refused = true; }
  if (!refused || used) throw new Error('eine Haus-Sendung ging durch die Tür für Kontakte');
}
