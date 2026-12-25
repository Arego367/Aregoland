/**
 * 6575x (card 0 0.57): the delivery door itself. Three made-up members of a
 * circle get one text through `deliver` with a made-up wire that only writes
 * down what the door asks of it: nothing is sent, parked or woken for real.
 *
 * `one` acknowledges, `two` does not, `three` is away.
 */
import { DELIVERY_RULES, deliver, knownKind, type AckId, type DeliveryKind, type DeliveryOutcome, type DeliveryTarget } from '@/app/lib/delivery-pipeline';
import { noteDeliveryReceipts } from '@/app/lib/delivery-diag';
import { partOf, receiptsOfOrders } from '@/app/lib/line-ready';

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

/** The columns `core/build.rs` makes of a row in delivery-rules.json (card 0.131). */
const COLUMNS = ['targets', 'spread', 'durability', 'ask', 'expiry', 'offline', 'wake', 'mirror'] as const;

/**
 * 6745m (card 0 0.131): the core's rule table is built from
 * `native/shared/generated/vectors/delivery-rules.json`, the web only adds the
 * reasons. Every kind the web names has a whole row there; a kind nobody
 * wrote down is none, whatever its name.
 */
export function everyKindHasItsRow(): void {
  const kinds = Object.keys(DELIVERY_RULES) as DeliveryKind[];
  if (kinds.length === 0) throw new Error('die Tabelle der Sendungen ist leer');
  for (const kind of kinds) {
    if (knownKind(kind) !== kind) throw new Error(`die Sorte ${kind} hat keine Regel`);
    const row = DELIVERY_RULES[kind];
    const gone = COLUMNS.filter((c) => !row[c]);
    if (gone.length > 0) throw new Error(`der Regel für ${kind} fehlt: ${gone.join(', ')}`);
  }
  for (const made of ['testlauf-sorte', '', '__proto__', 'constructor']) {
    if (knownKind(made) !== null) throw new Error(`die erfundene Sorte „${made}" gilt als bekannt`);
  }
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

/**
 * 7063: a changed message to a member with no line at all, of whom nobody
 * knows yet whether it acknowledges (as after every restart). The packet still
 * carries the id its entry waits under — a Nest and the relay mailbox take
 * none without one —, and the entry stays, unsent.
 */
export async function nestGetsTheId(): Promise<void> {
  let parked: AckId = null;
  let sent: AckId = null;
  let cleared = false;
  await deliver('message-edit', { fromDeviceId: 'testlauf-ich', anchors: [`testlauf-fern-${crypto.randomUUID().slice(0, 8)}`] }, {
    park: (_t, ack) => { parked = ack; },
    send: async (_t, ack) => { sent = ack; return false; },
    unpark: () => { cleared = true; },
    acknowledges: () => false,
  });
  if (!parked) throw new Error('die geänderte Nachricht wartet ohne Quittungs-Kennung');
  if (sent !== parked) throw new Error('ohne Leitung trägt die geänderte Nachricht keine Quittungs-Kennung — kein Nest nimmt sie an');
  if (cleared) throw new Error('eine nicht gesendete Änderung ist aus der Warteschlange');
  // Three packets of one order: only with the receipt of every one is it done.
  const room = `testlauf-ich:testlauf-fern-${crypto.randomUUID().slice(0, 8)}`;
  const parts = [0, 1, 2].map((i) => partOf(room, 'ob-testlauf', i, 3));
  if (receiptsOfOrders(room, [parts[2], parts[0], parts[0]]).length > 0) throw new Error('ein Auftrag aus drei Teilen ist erledigt, obwohl ein Teil fehlt');
  if (receiptsOfOrders(room, [parts[1]]).join() !== 'ob-testlauf') throw new Error('ein Auftrag aus drei Teilen bleibt liegen, obwohl alle Teile da sind');
}

/** What does not go through this door says so instead of a silent nothing. */
export async function houseStaysOutside(): Promise<void> {
  let used = false;
  let refused = false;
  try { await deliver('space', { fromDeviceId: 'testlauf-ich', anchors: ['testlauf-eins'] }, { send: async () => { used = true; return true; } }); } catch { refused = true; }
  if (!refused || used) throw new Error('eine Haus-Sendung ging durch die Tür für Kontakte');
}
