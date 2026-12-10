/**
 * The chat mirror's rules (5985h, card 0 §0.134.8, start module):
 * `chat-mirror-rules.ts` — which room a mirrored message lands in on this
 * device (already mine, the contact left after the own devices, the contact
 * found by what the device knows per side, or left as it came), which further
 * identity owns a room, the peer of a hidden identity's room, which messages
 * are mirrored, when a known message only fills its bytes, and which items
 * only travel live. Each answer as JSON text, members in their order.
 */
import { installEnv } from './env';

type Part = { known: string | null; contact: boolean; child: boolean };
const NO: Part = { known: null, contact: false, child: false };
const ROOMS: Array<[string, string, string | null, string[], Part[]]> = [
  ['no me', 'a:b', null, [], []],
  ['empty me', 'a:b', '', [], []],
  ['group room', 'grp-1', 'me', [], []],
  ['mine already', 'me:c', 'me', [], [NO, NO]],
  ['mine second side', 'c:me', 'me', [], [NO, NO]],
  ['sister and contact', 'sis:c', 'me', ['sis'], [NO, NO]],
  ['contact and sister', 'c:sis', 'me', ['sis'], [NO, NO]],
  ['two foreign, none known', 'x:y', 'me', [], [NO, NO]],
  ['two foreign, second known', 'x:y', 'me', [], [NO, { known: 'k-y', contact: false, child: false }]],
  ['two foreign, first a contact', 'x:y', 'me', [], [{ known: null, contact: true, child: false }, NO]],
  ['two foreign, second a child', 'x:y', 'me', [], [NO, { known: null, contact: false, child: true }]],
  ['known before contact', 'x:y', 'me', [], [{ known: null, contact: false, child: true }, { known: 'k-y', contact: true, child: false }]],
  ['empty known is none', 'x:y', 'me', [], [{ known: '', contact: false, child: false }, NO]],
  ['both own', 'sis:sis2', 'me', ['sis', 'sis2'], [NO, NO]],
  ['both own, second a contact', 'sis:sis2', 'me', ['sis', 'sis2'], [NO, { known: null, contact: true, child: false }]],
  ['fewer facts than sides', 'x:y:z', 'me', [], [NO]],
  ['three sides, one foreign', 'sis:me2:c', 'me', ['sis', 'me2'], []],
  ['empty side', ':c', 'me', [], [NO, NO]],
  ['non-BMP', 'Größe 😀:sis', 'me', ['sis'], [NO, NO]],
];
type Side = { further: string | null; listed: string | null };
const OWNERS: Array<[string, string, string | null, Side[]]> = [
  ['group room', 'grp', null, []],
  ['page in room', 'p:x', 'p', [{ further: 'f', listed: null }, { further: null, listed: null }]],
  ['no page, further first', 'a:b', null, [{ further: 'f-a', listed: 'l-a' }, { further: 'f-b', listed: null }]],
  ['listed when no further', 'a:b', 'p', [{ further: null, listed: 'l-a' }, { further: 'f-b', listed: null }]],
  ['second side only', 'a:b', 'p', [{ further: null, listed: null }, { further: null, listed: 'l-b' }]],
  ['empty further falls to none', 'a:b', 'p', [{ further: '', listed: 'l-a' }, { further: null, listed: null }]],
  ['nobody', 'a:b', 'p', [{ further: null, listed: null }, { further: null, listed: null }]],
  ['empty page', 'a:b', '', [{ further: 'f', listed: null }, { further: null, listed: null }]],
];
const IDROOMS: Array<[string, string, string | null, string[]]> = [
  ['no mine', 'a:b', null, []],
  ['group room', 'grp', 'm', []],
  ['peer second', 'm:p', 'm', []],
  ['peer first', 'p:m', 'm', []],
  ['identity devices left out', 'd1:p', 'm', ['d1']],
  ['all own', 'm:d1', 'm', ['d1']],
  ['first foreign wins', 'p1:p2', 'm', []],
  ['empty side', ':m', 'm', []],
  ['non-BMP peer', 'm:Größe 😀', 'm', []],
];
const KINDS: unknown[] = ['call', 'text', 'image', undefined, null, '', 'Call'];
const SENDERS: unknown[] = ['me', 'them', undefined, null, '', 'Me'];
const MEDIA: unknown[] = [undefined, null, '', 'm-1', 0];

export async function build() {
  const env = installEnv('chat-mirror-rules-5985h');
  try {
    return await write();
  } finally {
    env.restore();
  }
}

const label = (v: unknown) => (v === undefined ? 'undefined' : JSON.stringify(v));

async function write() {
  await (await import('../../../src/app/lib/core/app-core')).whenCards();
  const R = await import('../../../src/app/lib/chat-mirror-rules');
  return {
    about: 'the chat mirror rules (5985h, card 0 §0.134.8): chat-mirror-rules.ts',
    rooms: ROOMS.map(([name, room, me, own, parts]) => ({ name, room, me, own, parts, answer: JSON.stringify(R.mirrorRoom(room, me, own, parts)) })),
    owners: OWNERS.map(([name, room, page, sides]) => ({ name, room, page, sides, answer: JSON.stringify(R.identityOwner(room, page, sides)) })),
    identityRooms: IDROOMS.map(([name, room, mine, devices]) => ({ name, room, mine, devices, answer: JSON.stringify(R.identityRoom(room, mine, devices)) })),
    mirrors: KINDS.flatMap((type) => SENDERS.map((sender) => ({ type: label(type), sender: label(sender), answer: R.mirrorsMessage(type, sender) }))),
    fills: [false, true].flatMap((persistable) => [false, true].map((hasBytes) => ({ persistable, hasBytes, answer: R.mirrorFill(persistable, hasBytes) }))),
    liveOnly: MEDIA.flatMap((mediaId) => [false, true].map((hasBytes) => ({ mediaId: label(mediaId), hasBytes, answer: R.mirrorLiveOnly(mediaId, hasBytes) }))),
    sources: ['src/app/lib/chat-mirror-rules.ts'],
  };
}

export async function check(doc: Awaited<ReturnType<typeof write>>): Promise<string[]> {
  const bad: string[] = [];
  const room = (n: string) => doc.rooms.find((r) => r.name === n)?.answer;
  if (room('mine already') !== '{"as":"canon"}') bad.push('chat-mirror-rules: a room already mine is not kept');
  if (room('sister and contact') !== '{"as":"contact","contact":"c"}') bad.push('chat-mirror-rules: the contact left after the own devices is missed');
  if (room('two foreign, none known') !== '{"as":"asIs"}') bad.push('chat-mirror-rules: an unknown room is moved');
  if (doc.mirrors.find((m) => m.type === '"call"' && m.sender === '"them"')?.answer !== false) bad.push('chat-mirror-rules: a received call is mirrored');
  return bad;
}
