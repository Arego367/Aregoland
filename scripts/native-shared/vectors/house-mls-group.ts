/**
 * The house's MLS group (N2, 4018a; card 6 part 11): written by the web app's
 * own functions in `mls/welcome.ts`, `mls/welcome-pending.ts`,
 * `mls/member-device-resolution.ts`, `mls/mode.ts`, `mls/auto-switch.ts` and
 * `mls/commit-broadcast.ts` — the Welcome's form and its sender (founder, a
 * founder's sibling, not the founder, a house this device does not hold), the
 * Welcome outbox's stored text, who gets a leaf (a member's own device list,
 * pending members, the removal only at a complete resolution or of a node's
 * leaf), the house's nodes, which protocol a house wants and runs, whether
 * the switch runs, the broadcast's wire form, which socket frame is one and
 * what the receiver does with it.
 *
 * Every case names its function (`fn`), its arguments (`args`, each JSON text,
 * absent = `undefined`) and its answer (`ret`, JSON text or `throws <name>`).
 * For the outbox `ret` is the text the room's entry holds after the call
 * (`null` = removed); for the sender the stored house list's text is the
 * argument `spacesText`; for the switch the threshold in force is `threshold`.
 *
 * Since 4018a these functions are adapters over the core
 * (`core/src/cards/house/mls_group.rs`), so writing this file runs the core —
 * the committed file is the web app's behaviour from before the switch
 * (`core/tests/vectors_house_mls_group.rs`).
 */
import { installEnv } from './env';

const J = (v: unknown) => (v === undefined ? null : JSON.stringify(v));

export async function build() {
  const env = installEnv('house-mls-group-4018a');
  const g = globalThis as Record<string, unknown>;
  const win = g as { dispatchEvent?: (e: Event) => boolean };
  const realDispatch = win.dispatchEvent;
  win.dispatchEvent = () => true;
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards?.();
    const welcome = await import('../../../src/app/lib/mls/welcome');
    const pending = await import('../../../src/app/lib/mls/welcome-pending');
    const res = await import('../../../src/app/lib/mls/member-device-resolution');
    const mode = await import('../../../src/app/lib/mls/mode');
    const sw = await import('../../../src/app/lib/mls/auto-switch');
    const bc = await import('../../../src/app/lib/mls/commit-broadcast');
    const { MLS_THRESHOLD_STORAGE_KEY } = await import('../../../src/app/lib/mls/threshold');

    const cases: Array<Record<string, unknown>> = [];
    const argText = (args: Record<string, unknown>) => Object.fromEntries(Object.entries(args).filter(([, v]) => v !== undefined).map(([k, v]) => [k, JSON.stringify(v)]));
    const add = async (name: string, fn: string, args: Record<string, unknown>, run: () => unknown) => {
      let ret: string | null;
      try {
        ret = J(await run());
      } catch (e) {
        ret = `throws ${(e as Error).name}`;
      }
      cases.push({ name, fn, args: argText(args), ret });
    };

    const S = 'space-4018-haus';
    const F = 'f0f0f0f0f0f0f0f0f0f0f0f0';
    const SIB = 'f1f1f1f1f1f1f1f1f1f1f1f1';
    const M = 'a1a1a1a1a1a1a1a1a1a1a1a1';
    const M2 = 'a2a2a2a2a2a2a2a2a2a2a2a2';
    const X = 'b9b9b9b9b9b9b9b9b9b9b9b9';
    const NODE = 'node-Knoten_01-abc';

    // ── the Welcome's form ─────────────────────────────────────────────────
    const inner = { v: 1, spaceId: S, welcome: 'AAEC', ownKeyPackage: 'AAED', epoch: 1 };
    for (const [label, v] of [
      ['a whole Welcome', inner], ['no epoch', { v: 1, spaceId: S, welcome: 'AAEC', ownKeyPackage: 'AAED' }],
      ['version 2', { ...inner, v: 2 }], ['version as text', { ...inner, v: '1' }], ['an empty house', { ...inner, spaceId: '' }],
      ['no welcome', { ...inner, welcome: undefined }], ['an empty key package', { ...inner, ownKeyPackage: '' }],
      ['a welcome as number', { ...inner, welcome: 5 }], ['null', null], ['a text', 'mls_welcome'], ['a list', [inner]],
      ['extra members', { ...inner, from: F, admin: true }], ['undefined', undefined], ['version 1.0 as number', { ...inner, v: 1.0 }],
    ] as Array<[string, unknown]>) {
      await add(`welcome form: ${label}`, 'isMlsWelcomeInner', { value: v }, () => welcome.isMlsWelcomeInner(v));
    }
    for (const [label, a] of [
      ['a device of the group', [S, 'V0VMQ09NRQ==', 'S1A=', 3]], ['epoch 0', [S, 'QQ==', 'Qg==', 0]],
    ] as Array<[string, [string, string, string, number]]>) {
      await add(`welcome for an added device: ${label}`, 'mlsWelcomeInner', { spaceId: a[0], welcome: a[1], ownKeyPackage: a[2], epoch: a[3] }, () => sw.mlsWelcomeInnerFor(...a));
    }

    // ── the Welcome's sender ───────────────────────────────────────────────
    const house = (x: Record<string, unknown> = {}) => ({
      id: S, name: 'Haus', founderId: F,
      members: [
        { deviceId: F, role: 'founder', memberDevices: { devices: [{ deviceId: SIB }] } },
        { deviceId: M, role: 'guest' },
      ],
      ...x,
    });
    const other = { id: 'space-andere', founderId: X, members: [{ deviceId: X, role: 'founder' }] };
    for (const [label, stored, sender, id] of [
      ['the founder', [house()], F, S], ['the founder\'s sibling', [house()], SIB, S], ['a member', [house()], M, S],
      ['a stranger', [house()], X, S], ['the founder of another house', [house(), other], X, S],
      ['a house this device does not hold', [other], F, S], ['no house list', null, F, S], ['a broken list', '{nicht json', F, S],
      ['the list is an object', { [S]: house() }, F, S], ['null in the list', [null, house()], F, S],
      ['a house without founder', [house({ founderId: undefined })], F, S], ['no sender', [house()], '', S],
      ['the sibling outside the founder entry', [house({ members: [{ deviceId: F, role: 'founder' }, { deviceId: M, memberDevices: { devices: [{ deviceId: SIB }] } }] })], SIB, S],
      ['two houses with the same id', [house({ founderId: X }), house()], F, S],
      ['the house id as number', [house({ id: 4018 })], F, '4018'],
    ] as Array<[string, unknown, string, string]>) {
      const text = stored === null ? null : typeof stored === 'string' ? stored : JSON.stringify(stored);
      if (text === null) localStorage.removeItem('aregoland_spaces');
      else localStorage.setItem('aregoland_spaces', text);
      await add(`welcome sender: ${label}`, 'welcomeSenderVerdict', { spacesText: text ?? undefined, spaceId: id, senderDeviceId: sender }, () => welcome.judgeWelcomeSender(id, sender));
    }
    localStorage.removeItem('aregoland_spaces');

    // ── the Welcome outbox ─────────────────────────────────────────────────
    const ROOM = `${F}:${M}`;
    const KEY = `aregoland_mls_welcome_pending_${ROOM}`;
    const put = (t: string | null) => { if (t === null) localStorage.removeItem(KEY); else localStorage.setItem(KEY, t); };
    const after = () => localStorage.getItem(KEY);
    const older = { ...inner, epoch: 1 };
    const fresher = { ...inner, epoch: 2 };
    const otherInner = { ...inner, spaceId: 'space-andere' };
    const q = (...items: unknown[]) => JSON.stringify(items);
    for (const [label, t] of [
      ['empty', null], ['one', q({ key: `welcome:${S}`, inner: older })], ['broken text', '[{'], ['an object', '{"a":1}'], ['a number', '7'],
    ] as Array<[string, string | null]>) {
      put(t);
      await add(`outbox load: ${label}`, 'welcomePendingLoad', { text: t ?? undefined }, () => pending.loadWelcomePending(ROOM));
    }
    for (const [label, t, i] of [
      ['into an empty outbox', null, older], ['a fresher one replaces the older', q({ key: `welcome:${S}`, inner: older }), fresher],
      ['beside another house', q({ key: 'welcome:space-andere', inner: otherInner }), older],
      ['a house id that is no text', null, { ...inner, spaceId: 7 }], ['no house id', null, { v: 1 }],
      ['into broken text', '[{', older], ['into an object', '{"a":1}', older], ['beside a null entry', q(null), older],
      ['beside an entry without key', q({ inner: older }), fresher], ['umlauts and emoji', null, { ...inner, spaceId: 'space-Ä-🏠' }],
    ] as Array<[string, string | null, unknown]>) {
      put(t);
      await add(`outbox add: ${label}`, 'welcomePendingAdd', { text: t ?? undefined, inner: i }, () => { pending.addWelcomePending(ROOM, i as never); return after(); });
    }
    for (const [label, t, k] of [
      ['the last one', q({ key: `welcome:${S}`, inner: older }), `welcome:${S}`],
      ['one of two', q({ key: `welcome:${S}`, inner: older }, { key: 'welcome:space-andere', inner: otherInner }), `welcome:${S}`],
      ['a key not there', q({ key: `welcome:${S}`, inner: older }), 'welcome:space-x'], ['from an empty outbox', null, `welcome:${S}`],
      ['from broken text', '[{', `welcome:${S}`], ['beside an entry without key', q({ inner: older }, { key: `welcome:${S}`, inner: older }), `welcome:${S}`],
      ['from an object', '{"a":1}', `welcome:${S}`],
    ] as Array<[string, string | null, string]>) {
      put(t);
      await add(`outbox remove: ${label}`, 'welcomePendingRemove', { text: t ?? undefined, key: k }, () => { pending.removeWelcomePending(ROOM, k); return after(); });
    }
    put(null);

    // ── who gets a leaf ────────────────────────────────────────────────────
    const listed = (id: string, devices: unknown) => ({ deviceId: id, memberDevices: { devices } });
    for (const [label, members] of [
      ['every member answered', [listed(F, [{ deviceId: SIB }]), listed(M, [])]], ['a member without a list', [listed(F, []), { deviceId: M }]],
      ['a list that is no list', [{ deviceId: M, memberDevices: { devices: 'x' } }]], ['a list of nothing', [{ deviceId: M, memberDevices: null }]],
      ['a device twice', [listed(F, [{ deviceId: SIB }, { deviceId: SIB }]), listed(SIB, [{ deviceId: F }])]],
      ['bad entries', [null, {}, { deviceId: '' }, { deviceId: 5 }, listed(M, [null, {}, { deviceId: 7 }, { deviceId: '' }, { deviceId: M2 }])]],
      ['a member twice without a list', [{ deviceId: M }, { deviceId: M }]], ['no members', undefined], ['null', null], ['empty', []],
      ['a text', 'ab'], ['a number', 5], ['a list whose proof is a text', [{ deviceId: M, memberDevices: 'proof' }]],
    ] as Array<[string, unknown]>) {
      await add(`resolution: ${label}`, 'resolveSpaceMemberDevices', { members }, () => res.resolveSpaceMemberDevices(members as never));
    }
    const full = { devices: [F, SIB, M], pending: [], complete: true };
    const part = { devices: [F, M], pending: [M], complete: false };
    for (const [label, my, r, leaves] of [
      ['a new device', F, full, [F, M]], ['a device that left, complete', F, full, [F, SIB, M, M2]],
      ['a device that left, incomplete', F, part, [F, M, M2]], ['a node leaf that left, incomplete', F, part, [F, M, NODE]],
      ['my own leaf is never stale', F, { devices: [M], pending: [], complete: true }, [F, M]], ['my own device is never missing', F, full, []],
      ['no leaves', F, full, []], ['devices undefined', F, {}, [F]], ['leaves undefined', F, full, undefined],
      ['complete as text', F, { ...part, complete: 'yes' }, [F, M, M2]], ['a leaf that is a list', F, part, [[NODE]]],
      ['devices as text', F, { devices: 'ab', complete: true }, []], ['no resolution', F, undefined, []],
    ] as Array<[string, string, unknown, unknown]>) {
      await add(`membership plan: ${label}`, 'planMlsMembership', { myDeviceId: my, resolution: r, currentLeaves: leaves }, () => res.planMlsMembership({ myDeviceId: my, resolution: r as never, currentLeaves: leaves as never }));
    }
    for (const id of [NODE, 'node-1234567', 'node-12345678', `node-${'a'.repeat(64)}`, `node-${'a'.repeat(65)}`, 'node-abc.defgh', 'Node-abcdefgh', 'node-äbcdefgh', F, '', null, 5, ['node-abcdefgh'], { id: NODE }, 'xnode-abcdefgh', 'node-abcdefgh\n']) {
      await add(`node leaf: ${JSON.stringify(id)}`, 'isNodeLeafId', { id }, () => res.isNodeLeafId(id as never));
    }
    for (const [label, r, nodes] of [
      ['a node joins', full, [NODE]], ['a node already in', { ...full, devices: [...full.devices, NODE] }, [NODE]], ['no nodes', full, undefined],
      ['null nodes', full, null], ['ids that are no node', full, [F, 'x', 5]], ['two nodes, one twice', part, [NODE, 'node-zweiter-01', NODE]],
      ['nodes as text', full, 'node-abcdefgh'], ['resolution without devices', {}, [NODE]], ['resolution without devices and no node', {}, [F]],
      ['an incomplete resolution keeps its pending', part, ['node-zweiter-01']],
    ] as Array<[string, unknown, unknown]>) {
      await add(`house nodes: ${label}`, 'withHouseNodes', { resolution: r, nodes }, () => res.withHouseNodes(r as never, nodes as never));
    }

    // ── which protocol ─────────────────────────────────────────────────────
    const members = (n: number) => Array.from({ length: n }, (_, i) => ({ deviceId: `m${i}` }));
    for (const [label, space, t] of [
      ['below the threshold', { members: members(2) }, 3], ['at the threshold', { members: members(3) }, 3], ['above', { members: members(4) }, 3],
      ['set to MLS', { members: [], encryptionProtocol: 'mls' }, 1000], ['set to sender keys', { members: members(5), encryptionProtocol: 'sender-keys' }, 2],
      ['an unknown protocol', { members: members(5), encryptionProtocol: 'olm' }, 2], ['no members', {}, 1], ['members null', { members: null }, 1],
      ['members as text', { members: 'abc' }, 3], ['members as object with length', { members: { length: 9 } }, 3],
      ['the default threshold', { members: members(2) }, 1000], ['a threshold of 1 with one member', { members: members(1) }, 1],
      ['no space', undefined, 1], ['null space', null, 1],
    ] as Array<[string, unknown, number]>) {
      await add(`desired protocol: ${label}`, 'desiredEncryptionMode', { space, threshold: t }, () => mode.getDesiredEncryptionMode(space as never, t));
    }
    for (const [label, space] of [['MLS', { encryptionProtocol: 'mls' }], ['sender keys', { encryptionProtocol: 'sender-keys' }], ['none', {}], ['MLS in capitals', { encryptionProtocol: 'MLS' }], ['no space', undefined]] as Array<[string, unknown]>) {
      await add(`active protocol: ${label}`, 'activeEncryptionMode', { space }, () => mode.getActiveEncryptionMode(space as never));
    }
    for (const [label, space, acting, t] of [
      ['the acting founder above the threshold', { founderId: F, members: members(2) }, true, 2], ['not acting', { founderId: F, members: members(2) }, false, 2],
      ['below the threshold', { founderId: F, members: members(1) }, true, 2], ['already MLS', { founderId: F, members: members(5), encryptionProtocol: 'mls' }, true, 2],
      ['set to sender keys', { founderId: F, members: members(5), encryptionProtocol: 'sender-keys' }, true, 2], ['no founder', { members: members(5) }, true, 2],
      ['acting as text', { founderId: F, members: members(2) }, 'ja', 2], ['acting null', { founderId: F, members: members(2) }, null, 2],
      ['the default threshold', { founderId: F, members: members(5) }, true, 1000], ['no space, acting', undefined, true, 2], ['no space, not acting', undefined, false, 2],
    ] as Array<[string, unknown, unknown, number]>) {
      localStorage.setItem(MLS_THRESHOLD_STORAGE_KEY, String(t));
      await add(`switch: ${label}`, 'shouldRunSwitch', { space, acting, threshold: t }, () => sw.shouldRunSwitch({ space: space as never, acting: acting as never }));
    }
    localStorage.removeItem(MLS_THRESHOLD_STORAGE_KEY);

    // ── the threshold in force (4930b): the device's override as stored ────
    const { getMlsThreshold } = await import('../../../src/app/lib/mls/threshold');
    for (const [label, raw] of [
      ['no override', null], ['an empty override', ''], ['5', '5'], ['leading spaces', '  42'], ['a no-break space', '\u00a07'], ['a byte-order mark', '\ufeff8'],
      ['a tab and a line break', '\t\n9'], ['a plus sign', '+3'], ['a minus sign', '-3'], ['zero', '0'], ['minus zero', '-0'], ['a fraction', '7.9'],
      ['digits then letters', '12abc'], ['letters', 'abc'], ['hexadecimal', '0x10'], ['an exponent', '1e3'], ['leading zeros', '00012'], ['only a space', ' '],
      ['a sign alone', '-'], ['two signs', '+-4'], ['a space after the sign', '- 4'], ['twenty-two digits', '1000000000000000000000'],
      ['four hundred nines', '9'.repeat(400)], ['a full-width digit', '\uff15'], ['a lone surrogate before digits', '\ud800 5'], ['1', '1'],
    ] as Array<[string, string | null]>) {
      if (raw === null) localStorage.removeItem(MLS_THRESHOLD_STORAGE_KEY);
      else localStorage.setItem(MLS_THRESHOLD_STORAGE_KEY, raw);
      await add(`threshold: ${label}`, 'mlsThreshold', { local: raw ?? undefined }, () => getMlsThreshold());
    }
    localStorage.removeItem(MLS_THRESHOLD_STORAGE_KEY);

    // ── the broadcast ──────────────────────────────────────────────────────
    const b64ToBytes = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
    for (const [label, a] of [
      ['a commit', { kind: 'commit', msg: 'AAECAw==', epoch: 2, senderRegistrationId: 4711, senderDeviceId: F }],
      ['an application message', { kind: 'application', msg: 'SGFsbG8=', epoch: 3, senderRegistrationId: 1, senderDeviceId: M }],
      ['a resync request', { kind: 'resync-request', msg: '', epoch: 1, senderRegistrationId: 9, senderDeviceId: M }],
      ['a tree answer', { kind: 'resync-tree', msg: 'AQ==', epoch: 4, senderRegistrationId: 9, senderDeviceId: F, targetDeviceId: M }],
      ['an empty target', { kind: 'resync-tree', msg: 'AQ==', epoch: 4, senderRegistrationId: 9, senderDeviceId: F, targetDeviceId: '' }],
    ] as Array<[string, { kind: string; msg: string; epoch: number; senderRegistrationId: number; senderDeviceId: string; targetDeviceId?: string }]>) {
      await add(`broadcast: ${label}`, 'encodeBroadcastMessage', a, () => bc.encodeBroadcastMessage({ ...a, kind: a.kind as never, mlsMessageBytes: b64ToBytes(a.msg) }));
    }
    const frame = { algo: 'mls-rfc9420-v1', kind: 'commit', msg: 'AA==', epoch: 1, senderRegistrationId: 1, senderDeviceId: F };
    for (const [label, data] of [
      ['a commit', frame], ['an application message', { ...frame, kind: 'application' }], ['a resync request', { ...frame, kind: 'resync-request' }],
      ['a tree answer', { ...frame, kind: 'resync-tree' }], ['an unknown kind', { ...frame, kind: 'welcome' }], ['no kind', { ...frame, kind: undefined }],
      ['a kind as number', { ...frame, kind: 1 }], ['another marker', { ...frame, algo: 'mls-rfc9420-v2' }], ['no marker', { kind: 'commit' }],
      ['a server frame', { type: 'joined', room: `space-mls:${S}` }], ['null', null], ['a text', 'commit'], ['kind in capitals', { ...frame, kind: 'Commit' }],
    ] as Array<[string, unknown]>) {
      await add(`broadcast frame: ${label}`, 'isMlsBroadcastMessage', { data }, () => bc.isMlsBroadcastMessage(data));
    }
    for (const [label, msg, my] of [
      ['a commit from the founder', frame, M], ['my own echo', frame, F], ['a resync request', { ...frame, kind: 'resync-request', senderDeviceId: M2 }, M],
      ['a tree answer for me', { ...frame, kind: 'resync-tree', targetDeviceId: M }, M], ['a tree answer for another', { ...frame, kind: 'resync-tree', targetDeviceId: M2 }, M],
      ['a tree answer without target', { ...frame, kind: 'resync-tree' }, M], ['an application message', { ...frame, kind: 'application' }, M],
      ['an unknown kind', { ...frame, kind: 'x' }, M], ['my own tree answer', { ...frame, kind: 'resync-tree', targetDeviceId: F }, F],
      ['no sender', { ...frame, senderDeviceId: undefined }, M],
    ] as Array<[string, unknown, string]>) {
      await add(`broadcast route: ${label}`, 'mlsBroadcastRoute', { msg, myDeviceId: my }, () => bc.mlsBroadcastRoute(msg as never, my));
    }

    return {
      note: 'Card 6 house MLS group (4018a): every case is one web function of mls/welcome.ts, welcome-pending.ts, member-device-resolution.ts, mode.ts, auto-switch.ts or commit-broadcast.ts with its arguments (args, each JSON text) and its answer (ret, JSON text or "throws <name>"); for the outbox ret is the stored text after the call (null = removed).',
      cases,
    };
  } finally {
    win.dispatchEvent = realDispatch;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const cases = doc.cases as Array<{ fn: string; name: string; ret: string | null }>;
  const any = (what: string, ok: (c: { fn: string; name: string; ret: string | null }) => boolean) => {
    if (!cases.some(ok)) problems.push(`house-mls-group: no case where ${what}`);
  };
  any('the founder sent a Welcome', (c) => c.fn === 'welcomeSenderVerdict' && c.ret === '"founder"');
  any('a member sent a Welcome', (c) => c.fn === 'welcomeSenderVerdict' && c.ret === '"not-founder"');
  any('the house was unknown', (c) => c.fn === 'welcomeSenderVerdict' && c.ret === '"unknown-space"');
  any('a leaf went stale', (c) => c.fn === 'planMlsMembership' && /"stale":\["/.test(c.ret ?? ''));
  any('the switch ran', (c) => c.fn === 'shouldRunSwitch' && c.ret === 'true');
  any('an override was taken', (c) => c.fn === 'mlsThreshold' && c.ret === '5');
  any('an override was refused', (c) => c.fn === 'mlsThreshold' && c.name === 'threshold: letters' && c.ret === '1000');
  any('a frame was refused', (c) => c.fn === 'isMlsBroadcastMessage' && c.ret === 'false');
  if (cases.length < 150) problems.push(`house-mls-group: only ${cases.length} cases`);
  return problems;
}
