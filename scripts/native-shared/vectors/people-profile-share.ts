/**
 * Profile share vectors (cover 4455 piece 5455; card 4 1187f, 483/2943/2941d,
 * card 2 3301 U1c, 3347h): written by the web app's own code before these
 * rules ran on the core —
 *
 *   * who may send a `profile_share` and which AL-ID is taken
 *     (`profile-share-guard.ts`): sender = the pair room's peer, the AL-ID's
 *     form, none known in any age, a known one only from a fresher profile;
 *   * my own profile from another own device (`own-profile-sync.ts`,
 *     `applyProfile`, `clearOwnProfileLocally`): the deletion (`null`), the
 *     core data first with the previous picture, the new picture in a second
 *     write, a removed picture at once, a full store keeping the old picture,
 *     the name followed and an emptied one only without first and last name,
 *     the withdrawal marked once;
 *   * a profile's card (`identities/identity-card.ts`): the nickname trimmed,
 *     not empty, at most 60 units, the picture emptied, an unchanged card,
 *     the Häuser bound to the profile told its name (`houses`: the profile's
 *     entry in every stored Haus right after the call), the card and its stamp;
 *   * a contact's card over one of my profile's rooms
 *     (`identities/identity-card-share.ts`): the name never a device id,
 *     withheld, fresher or older, the AL-ID, the conversation's name and picture.
 *
 * Same harness as `people.ts`: one step is one web call with its arguments,
 * its answer `ret` (JSON text) and the stores after it. Since 5455 the four
 * files are adapters over the core, so writing this file runs the core — the
 * committed file is the web app's behaviour from before the switch, which the
 * core must keep (`core/tests/vectors_people_profile_share.rs`).
 */
import { type Scenario, type Step, give, iso, j, play, text, withRig, T0, DAY } from './people';

const K = 'a1a1a1a1a1a1a1a1a1a1a1a1';
const P = 'b2b2b2b2b2b2b2b2b2b2b2b2';
const F = 'c3c3c3c3c3c3c3c3c3c3c3c3';
const X = 'd4d4d4d4d4d4d4d4d4d4d4d4';
const Y = 'e5e5e5e5e5e5e5e5e5e5e5e5';
const AL_X = 'AL-XAVER-0042';
const AL_X2 = 'AL-XAVER-0099';
const JWK = { kty: 'EC', crv: 'P-256', x: 'xx', y: 'yy' };

const KEYS = [
  'aregoland_profile', 'aregoland_identity', 'aregoland_profile_deleted_at', 'aregoland_profile_updated_at',
  'aregoland_identities', 'aregoland_identity_bindings', 'aregoland_identity_contacts', 'aregoland_chats',
] as const;

const seed = (key: string, value: unknown): Step => ({ op: 'seed', key, value: value === null ? null : typeof value === 'string' ? value : j(value) });
const ME = { deviceId: K, displayName: 'Anna Muster', publicKeyJwk: JWK };

// ── who may speak, which AL-ID ────────────────────────────────────────────────

const GUARD: Scenario = {
  name: 'sender and AL-ID',
  steps: [
    ...([
      [X, X], [X, Y], [` ${X} `, X], [X, ''], ['', ''], [null, X], [X, null], [undefined, undefined], ['  ', '  '], [' x', 'x﻿'],
    ] as const).map(([peer, claimed]) => ({ op: 'sender', args: j({ transportPeer: peer, claimedSender: claimed }) })),
    ...([
      [AL_X, null, false], [AL_X, '', true], [AL_X, '  ', false], [AL_X, AL_X, true], [AL_X, ` ${AL_X} `, true],
      [AL_X2, AL_X, false], [AL_X2, AL_X, true], ['kein', null, true], [5, null, true], [null, AL_X, true], [undefined, undefined, true],
      ['', null, true], [` ${AL_X} `, null, false], ['AL-' + 'X'.repeat(300), null, true], [AL_X.toLowerCase(), AL_X, true],
    ] as const).map(([incoming, known, fresher]) => ({ op: 'alId', args: j({ incoming, known, fresher }) })),
  ],
};

// ── my own profile from another own device ───────────────────────────────────

const PROFILE = (over: Record<string, unknown> = {}) => ({
  firstName: 'Anna', lastName: 'Muster', nickname: 'Anni', status: 'da', birthday: '', birthdayVisibility: 'none',
  socialLinks: [], addresses: [], contactEntries: [], avatarBase64: null, displayName: 'Anna Muster', absences: [], ...over,
});

const OWN: Scenario = {
  name: 'own profile from another device',
  steps: [
    seed('aregoland_identity', ME),
    { op: 'ownApply', value: j(PROFILE()) },
    { op: 'ownApply', value: j(PROFILE({ avatarBase64: 'data:image/png;base64,AAA' })) },
    { op: 'ownApply', value: j(PROFILE({ avatarBase64: 'data:image/png;base64,AAA', status: 'neu' })) },
    { op: 'ownApply', value: j(PROFILE({ avatarBase64: 'data:image/png;base64,BBB' })) },
    { op: 'ownApply', value: j(PROFILE({ avatarBase64: null })) },
    { op: 'ownApply', value: j(PROFILE({ displayName: 'Anna M.' })) },
    // Emptied name beside a profile name: not a deletion of the name.
    { op: 'ownApply', value: j(PROFILE({ displayName: '' })) },
    // Emptied name and no first/last name: the name goes.
    { op: 'ownApply', value: j(PROFILE({ displayName: '', firstName: ' ', lastName: '' })) },
    { op: 'ownApply', value: j(PROFILE({ displayName: 'Wieder', firstName: '', lastName: '' })) },
    { op: 'ownApply', value: j(PROFILE({ displayName: '', firstName: null, lastName: undefined })) },
    { op: 'ownApply', value: j(PROFILE({ displayName: '', firstName: 0, lastName: '' })) },
    { op: 'ownApply', value: j(PROFILE({ displayName: '', firstName: [], lastName: [' ', null] })) },
    { op: 'ownApply', value: j(PROFILE({ displayName: '', firstName: {}, lastName: '' })) },
    { op: 'ownApply', value: j(PROFILE({ displayName: '', firstName: false, lastName: '' })) },
    { op: 'ownApply', value: j(PROFILE({ displayName: 7 })) },
    { op: 'ownApply', value: j({ avatarBase64: 'data:x', displayName: 'Nur', extra: { a: [1, 2] } }) },
    { op: 'ownApply', value: j({ b: 1, 2: 'zwei', 1: 'eins' }) },
    { op: 'ownApply', value: j(['a', 'b']) },
    { op: 'ownApply', value: j('Text') },
    { op: 'ownApply', value: j(5) },
    { op: 'ownApply', value: j(false) },
    { op: 'ownApply' },
    { op: 'ownApply', value: j(PROFILE({ nickname: 'lone \ud800 half', avatarBase64: 'data:\udc00' })) },
    // „Profildaten löschen" from the other device, twice (the second marks nothing).
    { op: 'ownApply', value: 'null' },
    { op: 'ownApply', value: 'null' },
    { op: 'ownApply', value: j(PROFILE({ avatarBase64: 'data:image/png;base64,CCC' })) },
  ],
};

const OWN_STORE: Scenario = {
  name: 'own profile: what is stored before',
  steps: [
    seed('aregoland_identity', ME),
    seed('aregoland_profile', 'kaputt{'),
    { op: 'ownApply', value: j(PROFILE({ avatarBase64: 'data:image/png;base64,AAA' })) },
    seed('aregoland_profile', 'null'),
    { op: 'ownApply', value: j(PROFILE({ avatarBase64: 'data:image/png;base64,AAA' })) },
    seed('aregoland_profile', j({ avatarBase64: 5 })),
    { op: 'ownApply', value: j(PROFILE({ avatarBase64: 'data:image/png;base64,AAA' })) },
    seed('aregoland_profile', j({ avatarBase64: 'data:image/png;base64,OLD' })),
    { op: 'ownApply', value: j(PROFILE({ avatarBase64: 'data:image/png;base64,OLD' })) },
    { op: 'ownApply', value: j(PROFILE({ avatarBase64: 1 })) },
    { op: 'ownApply', value: j(PROFILE({ avatarBase64: '' })) },
    // A full store: the second write (the new picture) is refused, the old one stays.
    { op: 'full', on: true },
    { op: 'ownApply', value: j(PROFILE({ avatarBase64: 'data:image/png;base64,NEW' })) },
    { op: 'full', on: false },
  ],
};

const CLEAR: Scenario = {
  name: 'own profile deleted here',
  steps: [
    seed('aregoland_identity', ME),
    seed('aregoland_profile', j(PROFILE())),
    { op: 'ownClear' },
    { op: 'ownClear' },
    seed('aregoland_identity', { ...ME, displayName: 'Neu' }),
    { op: 'ownClear' },
    seed('aregoland_profile', j(PROFILE())),
    { op: 'ownClear' },
    seed('aregoland_profile_deleted_at', null),
    seed('aregoland_identity', { ...ME, displayName: '' }),
    { op: 'ownClear' },
  ],
};

// ── a profile's card ─────────────────────────────────────────────────────────

const T = iso(T0 - DAY);
const PIA = { id: 'profile-P', deviceIds: [P], alId: 'AL-PIA-0007', nickname: 'Pia', avatar: null, createdAt: T, hidden: false, updatedAt: T };
const member = (id: string, name: string) => ({ deviceId: id, displayName: name, role: 'member', joinedAt: T, updatedAt: T });
const SPACES = [
  { id: 'space-P', name: 'Schach', founderId: F, members: [{ ...member(F, 'Fritz'), role: 'founder' }, member(P, 'Pia')] },
  { id: 'space-P2', name: 'Chor', founderId: F, members: [{ ...member(F, 'Fritz'), role: 'founder' }, member(P, 'Pia')] },
  { id: 'space-K', name: 'Familie', founderId: F, members: [{ ...member(F, 'Fritz'), role: 'founder' }, member(K, 'Anna')] },
  { id: 'space-Q', name: 'Kreis', founderId: F, members: [{ ...member(F, 'Fritz'), role: 'founder' }, member(P, 'Pia')] },
];
const BINDINGS = [
  { identityId: 'profile-P', kind: 'haus', ref: 'space-P' },
  { identityId: 'profile-P', kind: 'kreis', ref: 'space-Q' },
  { identityId: 'profile-O', kind: 'haus', ref: 'space-K' },
  { identityId: 'profile-P', kind: 'haus', ref: 'space-P2' },
];

const card = (id: string, c: Record<string, unknown>): Step => ({ op: 'cardSet', id, card: j(c) });

const CARD: Scenario = {
  name: 'a profile card',
  steps: [
    seed('aregoland_identity', ME),
    { op: 'setup' },
    { op: 'cardShare', id: 'profile-P' },
    { op: 'cardShare', id: 'profile-none' },
    card('profile-P', { nickname: '  ' }),
    card('profile-P', { nickname: '' }),
    card('profile-P', { nickname: 'x'.repeat(61) }),
    card('profile-P', { nickname: ` ${'x'.repeat(60)} ` }),
    card('profile-P', { nickname: '😀'.repeat(31) }),
    card('profile-P', { nickname: '😀'.repeat(30) }),
    card('profile-none', { nickname: 'Wer' }),
    card('profile-P', { nickname: 'Pia S.', avatar: 'data:image/png;base64,AAA' }),
    { op: 'cardShare', id: 'profile-P' },
    card('profile-P', { nickname: ' Pia S. ' }),
    card('profile-P', {}),
    card('profile-P', { avatar: 'data:image/png;base64,AAA' }),
    card('profile-P', { avatar: '' }),
    card('profile-P', { avatar: null }),
    card('profile-P', { avatar: 'data:image/png;base64,BBB' }),
    card('profile-P', { nickname: 'Pia', avatar: undefined }),
    { op: 'cardShare', id: 'profile-P' },
    { op: 'fields', id: 'profile-P', fields: j({ firstName: 'Pia', lastName: 'Muster', status: 'hier' }) },
    { op: 'cardShare', id: 'profile-P' },
    card('profile-O', { nickname: 'Otto' }),
    { op: 'full', on: true },
    card('profile-P', { nickname: 'Voll' }),
    { op: 'full', on: false },
  ],
};

// ── a contact's card over my profile's room ──────────────────────────────────

const XC = (over: Record<string, unknown> = {}) => ({ identityId: 'profile-P', deviceId: X, displayName: 'Xaver', publicKeyJwk: JWK, addedAt: T, ...over });
const ROW = (over: Record<string, unknown> = {}) => ({ id: `${X}@profile-P`, name: 'Xaver', avatarUrl: '', lastMessage: '', time: '', unread: 0, isGroup: false, peerId: X, identityId: 'profile-P', ...over });
const share = (profile: unknown, updatedAt?: unknown): string => j(profile === undefined ? { updatedAt } : { profile, updatedAt });
const apply = (s: string, senderId = X, identityId = 'profile-P'): Step => ({ op: 'cardApply', identityId, senderId, share: s });
const at = (d: number) => iso(T0 + d * DAY);

const APPLY: Scenario = {
  name: 'a card applied to a profile contact',
  steps: [
    seed('aregoland_identity', ME),
    seed('aregoland_identity_contacts', [XC()]),
    seed('aregoland_chats', [ROW()]),
    apply(share(undefined, at(1))),
    apply(share(null, at(1))),
    apply(share({ displayName: 'Xaver B.', avatarBase64: 'data:x1', alId: AL_X }, at(1))),
    // Older: no name back, the AL-ID stays.
    apply(share({ displayName: 'Alt', avatarBase64: 'data:old', alId: AL_X2 }, at(0))),
    apply(share({ displayName: 'Xaver B.', avatarBase64: 'data:x1', alId: AL_X2 }, at(2))),
    apply(share({ displayName: X, nickname: 'Xavi' }, at(3))),
    apply(share({ displayName: X, nickname: Y }, at(4))),
    apply(share({ displayName: 'Mit Bild' }, at(5))),
    apply(share({ displayName: 'Mit Bild', avatarBase64: null }, at(6))),
    apply(share({ withheld: ['personal'], displayName: 'Versteckt', avatarBase64: 'data:h' }, at(7))),
    apply(share({ withheld: 'personal', displayName: 'Offen' }, at(8))),
    apply(share({ withheld: ['other'], nickname: 'Nick' }, at(9))),
    apply(share({ displayName: 'Ohne Stempel' })),
    apply(share({ displayName: 'Kaputter Stempel' }, 'gestern')),
    apply(share({ displayName: 'Gleich' }, at(9))),
    apply(share({ displayName: 'Später' }, at(10))),
    apply(share({ displayName: 'Fremd' }, at(11)), Y),
    apply(share({ displayName: 'Anderes Profil' }, at(11)), X, 'profile-O'),
    apply(share('nur Text', at(12))),
    apply(share({ alId: ` ${AL_X} ` }, at(13))),
    apply(share({ alId: 'kaputt' }, at(14))),
    apply(share({ displayName: 'lone \ud800', avatarBase64: 'data:\udc00' }, at(15))),
    { op: 'cardName', profile: j({ displayName: 'Name', nickname: 'Nick' }) },
    { op: 'cardName', profile: j({ displayName: X, nickname: 'Nick' }) },
    { op: 'cardName', profile: j({ displayName: '', nickname: X }) },
    { op: 'cardName', profile: j({ displayName: ` ${X} `, nickname: 'AC-12-34' }) },
    { op: 'cardName', profile: j({ nickname: 'AC-12-34-5' }) },
    { op: 'cardName', profile: j({}) },
    { op: 'cardName', profile: 'null' },
    { op: 'cardName' },
    { op: 'cardName', profile: j({ displayName: 5 }) },
    { op: 'cardName', profile: j({ displayName: 0, nickname: 'Null' }) },
  ],
};

const APPLY_EDGE: Scenario = {
  name: 'a card applied: no contact, no row, stored oddities',
  steps: [
    seed('aregoland_identity', ME),
    apply(share({ displayName: 'Niemand', alId: AL_X }, at(1))),
    seed('aregoland_chats', [ROW({ name: 'Zeile', avatarUrl: 'data:row' })]),
    apply(share({ displayName: 'Nur Zeile' }, at(1))),
    apply(share({ nickname: X }, at(2))),
    apply(share({ withheld: ['personal'] }, at(3))),
    apply(share({ withheld: ['personal'] }, at(4))),
    seed('aregoland_identity_contacts', [XC({ cardAt: at(5), alId: AL_X })]),
    apply(share({ displayName: 'Älter', alId: AL_X2 }, at(4))),
    apply(share({ displayName: 'Neuer', alId: AL_X2 }, at(6))),
    seed('aregoland_identity_contacts', [XC({ cardAt: at(5), alId: 5 })]),
    apply(share({ displayName: 'Zahl-ID' }, at(7))),
    apply(share({ displayName: 'Zahl-ID', alId: AL_X }, at(8))),
    seed('aregoland_identity_contacts', [XC({ displayName: { o: 1 }, cardAt: '' })]),
    seed('aregoland_chats', [ROW({ name: { o: 1 }, avatarUrl: { p: 1 } })]),
    apply(share({ nickname: K }, at(9))),
    apply(share({}, at(10))),
    seed('aregoland_identity_contacts', [XC({ deviceId: K, identityId: 'profile-P' }), XC()]),
    apply(share({ displayName: 'Ich selbst' }, at(11)), K),
    { op: 'full', on: true },
    apply(share({ displayName: 'Voll', alId: AL_X }, at(12))),
    { op: 'full', on: false },
    apply(share({ displayName: { x: 1 }, avatarBase64: 5 }, at(13))),
    apply(share({ displayName: 'Eins', nickname: 'Zwei' }, { at: 1 })),
  ],
};

export async function build() {
  return withRig('people-profile-share-vectors-5455', KEYS, async (rig) => {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards();
    const guard = await import('../../../src/app/lib/profile-share-guard');
    const own = await import('../../../src/app/lib/own-profile-sync');
    const keys = await import('../../../src/app/lib/identities/keys');
    const registry = await import('../../../src/app/lib/identities/registry');
    const cardMod = await import('../../../src/app/lib/identities/identity-card');
    const cardShare = await import('../../../src/app/lib/identities/identity-card-share');
    const contacts = await import('../../../src/app/lib/identities/identity-contacts');
    const { normalizeAlId } = await import('../../../src/app/auth/identity');
    // What the adapter reads on the web before it asks: the AL-ID's form, a stamp's `Date.parse`.
    const stampOf = (v: unknown): number => { const n = Date.parse((v ?? '') as string); return Number.isNaN(n) ? 0 : n; };
    const houses = () => {
      const spaces = JSON.parse(localStorage.getItem('aregoland_spaces') ?? '[]') as Array<{ id: string; members: Array<{ deviceId: string; displayName: string; displayNameAt?: string }> }>;
      return Object.fromEntries(spaces.map((s) => {
        const m = s.members.find((x) => x.deviceId === P);
        return [s.id, m ? `${m.displayName}${m.displayNameAt ? ' @' : ''}` : null];
      }));
    };
    const scenarios = await play(rig, [GUARD, OWN, OWN_STORE, CLEAR, CARD, APPLY, APPLY_EDGE], (step) => {
      if (step.op === 'seed') {
        if (step.value === null) localStorage.removeItem(step.key as string);
        else localStorage.setItem(step.key as string, step.value as string);
        return true;
      }
      if (step.op === 'full') { rig.setFull(step.on === true); return true; }
      if (step.op === 'setup') {
        keys.writeIdentityKeys({ identityId: 'profile-P', deviceId: P, publicKeyJwk: { kty: 'EC', x: 'p' }, privateKeyJwk: { kty: 'EC', d: 'p' }, eudiHash: 'h', profileRoot: P, accountSecret: null });
        localStorage.setItem('aregoland_identities', j([PIA, { ...PIA, id: 'profile-O', deviceIds: [Y], nickname: 'Otto', alId: null }]));
        localStorage.setItem('aregoland_identity_bindings', j(BINDINGS));
        localStorage.setItem('aregoland_spaces', j(SPACES));
        return true;
      }
      return false;
    }, async (step) => {
      switch (step.op) {
        case 'sender': return { ret: text(guard.isProfileShareSenderAuthorized(JSON.parse(step.args as string))) };
        case 'alId': {
          const a = JSON.parse(step.args as string) as { incoming: unknown; known?: string | null; fresher: boolean };
          return { in: { incoming: normalizeAlId(a.incoming) }, ret: text(guard.acceptSharedAlId(a)) };
        }
        case 'ownApply': {
          own.applyProfile(step.value === undefined ? undefined : JSON.parse(step.value as string));
          return { ret: null };
        }
        case 'ownClear': own.clearOwnProfileLocally(); return { ret: null };
        case 'cardSet': {
          const c = JSON.parse(step.card as string) as Record<string, unknown>;
          const r = await cardMod.setIdentityCard(step.id as string, c as never);
          // The Häuser as they stand right after the call (a failed send rolls back later).
          return { ret: text(r), extra: { houses: houses() } };
        }
        case 'cardShare': return { ret: text({ share: cardMod.identityCardShare(step.id as string), at: cardMod.identityCardAt(step.id as string) }) };
        case 'fields': return { ret: text(registry.updateIdentity(step.id as string, { fields: JSON.parse(step.fields as string) })) };
        case 'cardApply': {
          const sh = JSON.parse(step.share as string) as { profile?: { alId?: unknown }; updatedAt?: unknown };
          const known = contacts.findIdentityContact(step.identityId as string, step.senderId as string);
          const input = give({ alId: sh.profile ? normalizeAlId(sh.profile.alId) : null, shareAt: stampOf(sh.updatedAt), knownAt: stampOf(known?.cardAt) });
          const r = cardShare.applyCardToIdentity({ identityId: step.identityId as string, myDeviceId: K, senderId: step.senderId as string, share: sh as never });
          return { in: input, ret: text(r) };
        }
        case 'cardName': return { ret: text(cardShare.cardName(step.profile === undefined ? undefined : JSON.parse(step.profile as string))) };
        default: throw new Error(`people vectors: no op ${step.op}`);
      }
    });
    return { about: 'who may send a profile_share and which AL-ID is taken, my own profile from another own device and its deletion, a profile card and the Häuser it tells, a contact\'s card applied to a profile contact (card 4/2; cover 4455 piece 5455)', scenarios };
  });
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const steps = doc.scenarios.flatMap((s) => s.steps as Array<Record<string, unknown>>);
  const told = steps.some((s) => s.op === 'cardSet' && (s.houses as Record<string, string | null> | undefined)?.['space-P2']?.endsWith(' @'));
  return told ? [] : ['people-profile-share: no profile card reached a bound Haus'];
}
