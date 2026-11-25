/**
 * The app's name, room and recipient rules (4931c; `src/app/lib/app-helpers.ts`,
 * 320a/419/424h/439k/711/732/757ae/1101a/1188/2038/2837e/2943/3301/3336/3495/
 * 3510hb/4012z/4703w/4.9): who a device is called (my own nickname, a linked
 * child, the contact, the shared profile, a 1:1 chat, the AL-IDs — every
 * name only when it is no device id), the own name, a member's name, whether
 * a row stands for a device, a group message's sender, a peer's name from a
 * snapshot, a member's shareable name, a peer's label, a request's name; the
 * peer of a room and the canonical room; a group's recipients (never me,
 * never a blocked member, for what I say never my own other devices); a
 * stranger at a child under 12 (normal path, intercepted, forwarded with the
 * best name); the notification settings over their defaults.
 *
 * Real stores under the seeded environment; the child lock's two gates and
 * the guardian inbox are played at the core's door (`guardianLock`,
 * `parentInbox`). Every step names its function (`fn`), its arguments
 * (`args`, JSON text each), what came out (`ret`, JSON text or
 * `throws <name>`), the request forwarded to the guardians (`forwarded`) and
 * the facts the stores held for it (`facts`, read by this writer through the
 * stores' own readers — the core replays from them in
 * `core/tests/vectors_app_names.rs`). Written from HEAD's web file and
 * through the adapter over the core, the same.
 */
import { installEnv } from './env';

const J = (v: unknown) => (v === undefined ? null : JSON.stringify(v));

const ME = 'a1a1a1a1a1a1a1a1a1a1a1a1';
const SIS = 'b2b2b2b2b2b2b2b2b2b2b2b2';
const P_NICK = 'c1c1c1c1c1c1c1c1c1c1c1c1';
const P_NICKID = 'c2c2c2c2c2c2c2c2c2c2c2c2';
const K_NAME = 'd1d1d1d1d1d1d1d1d1d1d1d1';
const K_ID = 'd2d2d2d2d2d2d2d2d2d2d2d2';
const K_AL = 'd3d3d3d3d3d3d3d3d3d3d3d3';
const C_NAME = 'e1e1e1e1e1e1e1e1e1e1e1e1';
const C_ID = 'e2e2e2e2e2e2e2e2e2e2e2e2';
const C_AL_SPACE = 'e3e3e3e3e3e3e3e3e3e3e3e3';
const S_SHARED = 'f1f1f1f1f1f1f1f1f1f1f1f1';
const S_NICK = 'f2f2f2f2f2f2f2f2f2f2f2f2';
const S_BOTHID = 'f3f3f3f3f3f3f3f3f3f3f3f3';
const CH = '0a0a0a0a0a0a0a0a0a0a0a0a';
const CH_GROUPONLY = '0b0b0b0b0b0b0b0b0b0b0b0b';
const G_MEMBER = '0c0c0c0c0c0c0c0c0c0c0c0c';
const G_IDNAME = '0d0d0d0d0d0d0d0d0d0d0d0d';
const BLOCKED = '0e0e0e0e0e0e0e0e0e0e0e0e';
const NONE = '0f0f0f0f0f0f0f0f0f0f0f0f';
const OLD = 'AC-12-34';
const SHORT = 'abcdefabcdef';
const GROUP = 'group-abc';
const ALL = [ME, SIS, P_NICK, P_NICKID, K_NAME, K_ID, K_AL, C_NAME, C_ID, C_AL_SPACE, S_SHARED, S_NICK, S_BOTHID, CH, CH_GROUPONLY, G_MEMBER, G_IDNAME, BLOCKED, NONE, OLD, SHORT, '', 'kein-geraet'];

const chat = (id: string, name: string, isGroup = false) => ({ id, name, avatarUrl: '', isGroup, lastMessage: 'x', time: '10:00', sortKey: 1, unreadCount: 0, roomId: isGroup ? id : `${id}:${ME}` });

export async function build() {
  const env = installEnv('app-names-4931c');
  const g = globalThis as Record<string, unknown>;
  const realDispatch = g.dispatchEvent;
  g.dispatchEvent = () => true;
  if (!g.CustomEvent) g.CustomEvent = class { type: string; detail: unknown; constructor(t: string, i?: { detail?: unknown }) { this.type = t; this.detail = i?.detail; } };
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards?.();
    const wasm = await import('../../../src/app/lib/core/wasm/aregoland_core.js');
    const proto = (wasm as unknown as { AppCore: { prototype: { query: (c: unknown, q: string) => string; act: (c: unknown, a: string) => string } } }).AppCore.prototype;
    const realQuery = proto.query;
    const realAct = proto.act;
    // The child lock's gates and the guardian inbox, played at the core's door.
    const lock = { screened: false, off: false };
    let forwarded: unknown[] = [];
    proto.query = function (card: unknown, q: string) {
      const o = JSON.parse(q) as Record<string, Record<string, unknown>>;
      const gl = o.guardianLock;
      if (gl?.q === 'limit' && gl.what === 'screened') return JSON.stringify(lock.screened);
      if (gl?.q === 'gate' && gl.gate === 'strangers') return JSON.stringify(lock.off);
      if (o.parentInbox?.q === 'stranger') {
        forwarded.push(JSON.parse(o.parentInbox.req as string));
        // Forms the sealed relay cannot take: the request stays out of every queue.
        return JSON.stringify({ stub: 'null', full: 'null' });
      }
      return realQuery.call(this, card, q);
    };
    proto.act = function (card: unknown, a: string) {
      const o = JSON.parse(a) as Record<string, Record<string, unknown>>;
      if (o.parentInbox?.op === 'mark') return JSON.stringify({ go: true });
      return realAct.call(this, card, a);
    };

    const H = await import('../../../src/app/lib/app-helpers');
    const placeholder = (await import('../../../src/i18n/i18n')).default.t('menschen.unknownLabel');
    const { getContactNote } = await import('../../../src/app/lib/contact-notes');
    const { loadLinkedChildren } = await import('../../../src/app/lib/guardian-children');
    const { loadContacts, isBlocked } = await import('../../../src/app/auth/contacts');
    const { getSharedContactProfile } = await import('../../../src/app/lib/shared-contact-profiles');
    const { loadPersistedChats } = await import('../../../src/app/lib/chats');
    const { loadIdentity, loadAlId } = await import('../../../src/app/auth/identity');
    const { loadOwnLinkedDeviceIds } = await import('../../../src/app/lib/device-sync');
    const { furtherIdentityOfDevice } = await import('../../../src/app/lib/identities/keys');
    const { getIdentity } = await import('../../../src/app/lib/identities/registry');
    const { groupRosterNameOf, loadGroupMembers } = await import('../../../src/app/lib/menschen-group-members');
    const { getLearnedIdentityName } = await import('../../../src/app/lib/learned-identity-keys');
    const { findContactByDevice } = await import('../../../src/app/lib/contact-device-rosters');
    const { buildPersonIndex } = await import('../../../src/app/lib/person-identity');
    const { isOwnContactPeer } = await import('../../../src/app/lib/contact-added-notice');
    const ls = globalThis.localStorage;

    const world = (over: Record<string, unknown> = {}) => {
      const w: Record<string, unknown> = {
        aregoland_identity: { deviceId: ME, displayName: 'Aras', publicKeyJwk: { kty: 'EC' }, keyType: 'jwk', createdAt: '2026-10-01T09:00:00.000Z' },
        aregoland_al_id: 'AL-MEIN',
        aregoland_device_sync_known_devices: [SIS],
        aregoland_contacts: [
          { deviceId: P_NICK, displayName: 'Peter', publicKeyJwk: {}, addedAt: '2026-01-01T00:00:00.000Z' },
          { deviceId: P_NICKID, displayName: 'Paul', publicKeyJwk: {}, addedAt: '2026-01-01T00:00:00.000Z' },
          { deviceId: C_NAME, displayName: 'Frau Schmidt', publicKeyJwk: {}, addedAt: '2026-01-01T00:00:00.000Z', alId: 'AL-SCHM' },
          { deviceId: C_ID, displayName: C_ID, publicKeyJwk: {}, addedAt: '2026-01-01T00:00:00.000Z', alId: 'AL-XY7Q' },
          { deviceId: C_AL_SPACE, displayName: C_AL_SPACE, publicKeyJwk: {}, addedAt: '2026-01-01T00:00:00.000Z', alId: '  AL-SP  ' },
          { deviceId: K_ID, displayName: 'Kontakt-Kind', publicKeyJwk: {}, addedAt: '2026-01-01T00:00:00.000Z', alId: 'AL-KONT' },
          { deviceId: BLOCKED, displayName: 'Geblockt', publicKeyJwk: {}, addedAt: '2026-01-01T00:00:00.000Z' },
          { deviceId: OLD, displayName: 'Alt', publicKeyJwk: {}, addedAt: '2026-01-01T00:00:00.000Z' },
        ],
        aregoland_contact_notes: { [P_NICK]: { nickname: '  Mausi ' }, [P_NICKID]: { nickname: C_NAME }, [C_NAME]: { nickname: '   ' }, [NONE]: { note: 'nur Notiz' } },
        aregoland_linked_children: [
          { childId: K_NAME, displayName: ' Mia ', alId: 'AL-MIA1', groupId: K_NAME },
          { childId: K_ID, displayName: K_ID, alId: ' AL-KID2 ', groupId: K_ID },
          { childId: K_AL, displayName: 'AL-KAL3', alId: 'AL-KAL3', groupId: K_AL },
        ],
        aregoland_shared_contact_profiles: {
          [S_SHARED]: { displayName: 'Geteilt', nickname: 'Teili', updatedAt: '2026-01-01T00:00:00.000Z' },
          [S_NICK]: { displayName: S_NICK, nickname: 'Spitz', updatedAt: '2026-01-01T00:00:00.000Z' },
          [S_BOTHID]: { displayName: S_BOTHID, nickname: S_BOTHID, updatedAt: '2026-01-01T00:00:00.000Z' },
          [C_ID]: { displayName: 'Geteilter Name', updatedAt: '2026-01-01T00:00:00.000Z' },
        },
        aregoland_chats: [chat(CH, 'Gruppe zuerst', true), chat(CH, 'Chat-Name'), chat(CH_GROUPONLY, 'Nur Gruppe', true), chat(GROUP, 'Die Gruppe', true)],
        aregoland_group_members: {
          [GROUP]: [
            { deviceId: ME, displayName: 'Aras', role: 'owner' },
            { deviceId: C_NAME, displayName: 'Schmidt, F.', role: 'member' },
            { deviceId: G_MEMBER, displayName: ' Onkel Ben ', role: 'member' },
            { deviceId: G_IDNAME, displayName: G_IDNAME, role: 'member' },
            { deviceId: BLOCKED, displayName: 'Geblockt', role: 'member' },
            { deviceId: SIS, displayName: 'Aras', role: 'member' },
            { deviceId: C_ID, displayName: 'Mitglied XY', role: 'member' },
          ],
        },
        aregoland_blocked: [BLOCKED],
        aregoland_notifications: null,
        ...over,
      };
      for (const [k, v] of Object.entries(w)) {
        if (v === null) ls.removeItem(k);
        else ls.setItem(k, typeof v === 'string' ? v : JSON.stringify(v));
      }
    };

    /** What the stores hold for one device — read through the stores' own readers. */
    const factsOf = (id: string, groupId?: string) => {
      const c = loadLinkedChildren().find((x) => x.childId === id);
      const k = loadContacts().find((x) => x.deviceId === id);
      const p = getSharedContactProfile(id);
      const further = furtherIdentityOfDevice(id);
      let person: unknown = null;
      try { person = buildPersonIndex({ provenOnly: true }).personIdOf(id); } catch { person = null; }
      const m = groupId ? loadGroupMembers(groupId).find((x) => x.deviceId === id) : undefined;
      return {
        nick: getContactNote(id) ?? null,
        child: c ? { displayName: c.displayName, alId: c.alId } : null,
        contact: k ? { displayName: k.displayName, alId: k.alId } : null,
        shared: p ? { displayName: p.displayName, nickname: p.nickname } : null,
        chat: loadPersistedChats().filter((x) => x.id === id).map((x) => ({ isGroup: x.isGroup, name: x.name })),
        identityName: loadIdentity()?.displayName ?? null,
        alId: loadAlId() ?? null,
        ownDevices: loadOwnLinkedDeviceIds(),
        further: further ?? null,
        furtherNick: further ? getIdentity(further)?.nickname ?? null : null,
        furtherAlId: further ? getIdentity(further)?.alId ?? null : null,
        roster: groupRosterNameOf(id) ?? null,
        learned: getLearnedIdentityName(id) ?? null,
        deviceRoster: findContactByDevice(id) ?? null,
        person,
        contactIds: loadContacts().map((x) => x.deviceId),
        member: m ? { displayName: m.displayName } : null,
        screened: lock.screened,
        strangersOff: lock.off,
      };
    };

    const steps: Array<Record<string, unknown>> = [];
    const add = (name: string, fn: string, args: Record<string, unknown>, run: () => unknown, facts: Record<string, unknown>) => {
      forwarded = [];
      let ret: string | null;
      try {
        ret = J(run());
      } catch (e) {
        ret = `throws ${(e as Error).name}`;
      }
      steps.push({ name, fn, args: Object.fromEntries(Object.entries(args).map(([k, v]) => [k, J(v)])), ret, forwarded: J(forwarded), facts: J(facts) });
    };

    // ── names of every device in the base world ────────────────────────────
    world();
    for (const id of ALL) {
      const f = factsOf(id);
      add(`nick: ${id}`, 'nick', { id }, () => H.localContactNickname(id), f);
      add(`known: ${id}`, 'known', { id, noNick: false }, () => H.resolveKnownSenderName(id), f);
      add(`known without nick: ${id}`, 'known', { id, noNick: true }, () => H.resolveKnownSenderName(id, { withLocalNickname: false }), f);
      add(`display: ${id}`, 'display', { id }, () => H.resolveSenderDisplayName(id), f);
      add(`shareable: ${id}`, 'shareable', { id }, () => H.resolveShareableSenderName(id), f);
      add(`known shareable: ${id}`, 'knownShareable', { id }, () => H.resolveKnownShareableName(id), f);
      add(`contact AL-ID: ${id}`, 'contactAlId', { id }, () => H.resolveContactAlId(id), f);
      add(`has a row: ${id}`, 'hasLocalRow', { id }, () => H.hasLocalRowFor(id), f);
      add(`member: ${id}`, 'memberKnown', { id, me: ME }, () => H.resolveKnownMemberName(id, ME), f);
      add(`member name: ${id}`, 'memberName', { id, me: ME }, () => H.resolveMemberName(id, ME), f);
      add(`group sender: ${id}`, 'groupSender', { id, groupId: GROUP, me: ME }, () => H.resolveGroupSenderName({ groupId: GROUP, senderDeviceId: id, myDeviceId: ME }), factsOf(id, GROUP));
      add(`peer label: ${id}`, 'peerLabel', { id }, () => H.resolvePeerLabel(id), f);
      add(`request: ${id}`, 'requestKnown', { id }, () => H.resolveKnownContactRequestName({ deviceId: id }), f);
      add(`request name: ${id}`, 'requestName', { id }, () => H.resolveContactRequestName({ deviceId: id }), f);
    }
    // ── what a name on the wire or in a snapshot weighs ────────────────────
    const wires: unknown[] = ['Bernd', '  Bernd  ', '', '   ', C_NAME, 'AL-XY7Q', 'AL-SCHM', undefined, 5, { name: 'x' }, 'Unbekannt', 'x'.repeat(150)];
    for (const id of [C_NAME, C_ID, G_MEMBER, G_IDNAME, NONE, ME, '']) {
      for (const w of wires) {
        const f = factsOf(id, GROUP);
        add(`group sender: ${id} wire ${J(w)}`, 'groupSender', { id, groupId: GROUP, wire: w, me: ME }, () => H.resolveGroupSenderName({ groupId: GROUP, senderDeviceId: id, wireName: w as string, myDeviceId: ME }), f);
        add(`peer name: ${id} wire ${J(w)}`, 'peerName', { id, wire: w }, () => H.resolvePeerName(id, w as string), f);
        add(`peer label: ${id} wire ${J(w)}`, 'peerLabel', { id, wire: w }, () => H.resolvePeerLabel(id, w as string), f);
        add(`request: ${id} name ${J(w)}`, 'requestKnown', { id, displayName: w }, () => H.resolveKnownContactRequestName({ deviceId: id, displayName: w as string }), f);
      }
      for (const al of ['AL-ROST', '  AL-R  ', '', undefined, 7]) {
        const f = factsOf(id);
        add(`member shareable: ${id} al ${J(al)}`, 'memberShareable', { id, alId: al }, () => H.resolveMemberShareableName({ deviceId: id, alId: al as string }), f);
        add(`member shareable: ${id} named, al ${J(al)}`, 'memberShareable', { id, wire: 'Rolf', alId: al }, () => H.resolveMemberShareableName({ deviceId: id, displayName: 'Rolf' as never, alId: al as string }), f);
      }
    }
    add('group sender: no group', 'groupSender', { id: G_MEMBER, groupId: '', me: ME }, () => H.resolveGroupSenderName({ groupId: '', senderDeviceId: G_MEMBER, myDeviceId: ME }), factsOf(G_MEMBER));
    add('group sender: another group', 'groupSender', { id: G_MEMBER, groupId: 'group-x', me: ME }, () => H.resolveGroupSenderName({ groupId: 'group-x', senderDeviceId: G_MEMBER, myDeviceId: ME }), factsOf(G_MEMBER, 'group-x'));
    add('group sender: no me', 'groupSender', { id: ME, groupId: GROUP, me: null }, () => H.resolveGroupSenderName({ groupId: GROUP, senderDeviceId: ME, myDeviceId: null }), factsOf(ME, GROUP));
    add('member: empty me', 'memberKnown', { id: '', me: '' }, () => H.resolveKnownMemberName('', ''), factsOf(''));

    // ── the own name ───────────────────────────────────────────────────────
    const own = (label: string) => {
      const f = factsOf(ME);
      add(`own known: ${label}`, 'ownKnown', {}, () => H.ownKnownDisplayName(), f);
      add(`own display: ${label}`, 'ownDisplay', {}, () => H.ownDisplayName(), f);
      add(`own shareable: ${label}`, 'ownShareable', {}, () => H.ownShareableName(), f);
      add(`own as page: ${label}`, 'ownAs', { id: ME }, () => H.ownShareableNameAs(ME), f);
      add(`own as none: ${label}`, 'ownAs', { id: null }, () => H.ownShareableNameAs(null), factsOf(''));
      add(`own AL-ID as page: ${label}`, 'ownAlIdAs', { id: ME }, () => H.ownAlIdAs(ME), f);
      add(`own AL-ID as none: ${label}`, 'ownAlIdAs', { id: undefined }, () => H.ownAlIdAs(undefined), factsOf(''));
      add(`main label: ${label}`, 'mainLabel', {}, () => H.mainProfileLabel(), f);
      add(`member me: ${label}`, 'memberKnown', { id: ME, me: ME }, () => H.resolveKnownMemberName(ME, ME), f);
      add(`member my sister: ${label}`, 'memberKnown', { id: SIS, me: ME }, () => H.resolveKnownMemberName(SIS, ME), factsOf(SIS));
      add(`group sender me: ${label}`, 'groupSender', { id: ME, groupId: GROUP, me: ME }, () => H.resolveGroupSenderName({ groupId: GROUP, senderDeviceId: ME, myDeviceId: ME }), factsOf(ME, GROUP));
    };
    own('named');
    world({ aregoland_identity: { deviceId: ME, displayName: ` ${ME} `, publicKeyJwk: { kty: 'EC' }, keyType: 'jwk', createdAt: '2026-10-01T09:00:00.000Z' } });
    own('the name is the device id');
    world({ aregoland_identity: { deviceId: ME, displayName: 'AL-MEIN', publicKeyJwk: { kty: 'EC' }, keyType: 'jwk', createdAt: '2026-10-01T09:00:00.000Z' } });
    own('the name is the AL-ID');
    world({ aregoland_identity: { deviceId: ME, displayName: ME, publicKeyJwk: { kty: 'EC' }, keyType: 'jwk', createdAt: '2026-10-01T09:00:00.000Z' }, aregoland_al_id: null });
    own('nothing known');
    world({ aregoland_identity: { deviceId: ME, displayName: '  ', publicKeyJwk: { kty: 'EC' }, keyType: 'jwk', createdAt: '2026-10-01T09:00:00.000Z' }, aregoland_al_id: null, aregoland_device_sync_known_devices: [] });
    own('a blank name, no sister');
    world();

    // ── rooms ──────────────────────────────────────────────────────────────
    const rooms: Array<[string, unknown]> = [
      [`${ME}:${C_NAME}`, ME], [`${C_NAME}:${ME}`, ME], [`${ME}:${NONE}`, ME], [`${ME}:${ME}`, ME], [`${ME}:`, ME], [`:${ME}`, ME],
      [`${ME}:${C_NAME}:${NONE}`, ME], ['kein-raum', ME], [`${ME}:${C_NAME}`, null], [`${ME}:${C_NAME}`, ''], [`${ME}:${C_NAME}`, undefined],
      [`${SIS}:${C_NAME}`, ME], [`${ME}:${OLD}`, ME], ['', ME], [':', ME], [GROUP, ME],
    ];
    for (const [room, me] of rooms) {
      const peer = (() => { try { return H.getPeerIdFromRoomId(room, me as string); } catch { return null; } })() ?? '';
      const f = factsOf(peer);
      add(`peer of ${J(room)} for ${J(me)}`, 'peerFromRoom', { room, me }, () => H.getPeerIdFromRoomId(room, me as string), f);
      add(`canonical ${J(room)} for ${J(me)}`, 'canonicalRoom', { room, me }, () => H.resolveCanonicalRoomId(room, me as string), f);
    }

    // ── recipients ─────────────────────────────────────────────────────────
    const lists: Array<[string, string, unknown[]]> = [
      ['the group', ME, loadGroupMembers(GROUP)],
      ['empty', ME, []],
      ['only me', ME, [{ deviceId: ME, displayName: 'Aras' }]],
      ['a blocked one and a stranger', ME, [{ deviceId: BLOCKED }, { deviceId: NONE }, { deviceId: C_NAME }]],
      ['doubles', ME, [{ deviceId: C_NAME }, { deviceId: C_NAME }]],
      ['as my sister', SIS, [{ deviceId: ME }, { deviceId: SIS }, { deviceId: C_NAME }]],
      ['sorting', 'ffffffffffffffffffffffff', [{ deviceId: C_NAME }, { deviceId: OLD }]],
    ];
    for (const [name, me, members] of lists) {
      const f = { blocked: members.map((m) => (m as { deviceId: string }).deviceId !== me && isBlocked((m as { deviceId: string }).deviceId)), ownPeer: members.map((m) => (m as { deviceId: string }).deviceId !== me && !isBlocked((m as { deviceId: string }).deviceId) && isOwnContactPeer((m as { deviceId: string }).deviceId)) };
      add(`recipients: ${name}`, 'groupRecipients', { me, members }, () => H.buildGroupRecipients(me, members as never), f);
      add(`content recipients: ${name}`, 'contentRecipients', { me, members }, () => H.buildGroupContentRecipients(me, members as never), f);
    }

    // ── a stranger at a child under 12 ─────────────────────────────────────
    const strangers: Array<[string, unknown]> = [[NONE, placeholder], [G_MEMBER, placeholder], [C_ID, placeholder], [NONE, 'Bernd'], [NONE, 'Unbekannt'], [NONE, ''], [NONE, '  '], [NONE, NONE], [NONE, undefined], [NONE, 5], [C_NAME, 'Unbekannt'], [G_MEMBER, 'Unbekannt'], [G_MEMBER, ' Ben '], [C_ID, ''], [P_NICK, '']];
    for (const [screened, off] of [[false, false], [true, false], [true, true], [false, true]]) {
      lock.screened = screened;
      lock.off = off;
      for (const [id, senderName] of strangers) {
        for (const request of [{ kind: 'message', preview: 'Hallo' }, { kind: 'call', callKind: 'video' }]) {
          add(`child lock ${screened}/${off}: ${id} ${J(senderName)} ${request.kind}`, 'childLock', { id, senderName, request }, () => H.routeStrangerForChildLock({ senderId: id, senderName: senderName as never, myId: ME, request: request as never, publicKeyJwk: { kty: 'EC', crv: 'P-256', x: 'x', y: 'y' } }), factsOf(id));
        }
      }
    }
    lock.screened = false;
    lock.off = false;

    // ── the notification settings ──────────────────────────────────────────
    for (const stored of [null, '{}', '{"messages":false}', '{"push":true,"sounds":false,"extra":1}', 'null', '5', '[1]', 'kaputt', '{"calls":null}']) {
      world({ aregoland_notifications: stored });
      add(`notif: ${J(stored)}`, 'notif', { stored }, () => H.readNotifSettings(), {});
    }
    world();

    return { unknown: placeholder, note: 'the app\'s name, room and recipient rules (4931c): each step one function with its arguments, its answer, what went to the guardians and the facts the stores held.', steps };
  } finally {
    g.dispatchEvent = realDispatch;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.steps as Array<{ name: string; fn: string; ret: string | null; forwarded: string }>;
  const any = (what: string, ok: boolean) => { if (!ok) problems.push(`app-names: no step where ${what}`); };
  any('a nickname won', steps.some((s) => s.fn === 'known' && s.ret === '"Mausi"'));
  any('a stranger was forwarded', steps.some((s) => s.fn === 'childLock' && s.forwarded !== '[]'));
  any('a blocked member was left out', steps.some((s) => s.fn === 'groupRecipients' && s.name.includes('blocked') && !(s.ret ?? '').includes('0e0e')));
  if (steps.length < 500) problems.push(`app-names: only ${steps.length} steps`);
  return problems;
}
