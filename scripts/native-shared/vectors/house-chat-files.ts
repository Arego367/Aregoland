/**
 * House chat large files and the attachment transport's records, slice d
 * (N2, 4014d; card 6 part 7d): written by the web app's own functions in
 * `space-chat-files.ts` and `space-attachment-transfer.ts` —
 *
 * * `cases`: the doors for a file request and a file piece from outside
 *   (the frame's kind, the channel of the room it came from exactly, a piece
 *   only for me, ids of 1–256 units, a safe whole index, a piece sealed under
 *   a sender key or MLS — never plain — of at most 64 KiB; nothing but the
 *   form is taken), the transfer id, a chunked file and local bytes, whether
 *   to fetch by itself (`facts`: the device's limit), the attachment storage
 *   key, the provider chain of a house's attachment folder (`facts`: the
 *   providers that transfer directly), the folder to address and what setting
 *   a folder writes;
 * * `scenarios`, with the harness of `people.ts`: the consent store
 *   `aregoland_space_file_consent` (one stamp per file, 30 days, the newest
 *   200 kept, read from every shape) and the transfers still wanted over the
 *   history `aregoland_space_chats` — every step with its answer and the
 *   stored texts after. No time in it needs `Date.parse`.
 *
 * The transport itself (lines, timers, buffers, sealing), the media store,
 * the cloud calls and the house store's loader stay on the web.
 *
 * Since 4014d these functions are adapters over the core
 * (`core/src/cards/house/chat_files.rs`), so writing this file runs the core
 * — the committed file is the web app's behaviour from before the switch
 * (`core/tests/vectors_house_chat_files.rs`).
 */
import { type Scenario, type Step, commonOps, j, play, withRig, T0, DAY, MIN } from './people';

const J = (v: unknown) => (v === undefined ? undefined : JSON.stringify(v));
type Facts = { mayFetch?: number; direct?: string[] };
type Case = { fn: string; args: Record<string, string>; ret: string | null; facts?: Facts };

const CONSENT = 'aregoland_space_file_consent';
const CHATS = 'aregoland_space_chats';
export const KEYS = [CONSENT, CHATS] as const;

const CH = 'ch-general';
const ME = 'a1a1a1a1a1a1a1a1a1a1a1a1';
const P = 'b1b1b1b1b1b1b1b1b1b1b1b1';

const want = (o: Record<string, unknown> = {}) => ({ type: 'space-chat-file-want', channelId: CH, msgId: 'm-1', fileHash: 'h'.repeat(64), fromIdx: 0, requesterId: P, ...o });
const chunk = (o: Record<string, unknown> = {}) => ({ type: 'space-chat-file-chunk', channelId: CH, msgId: 'm-1', targetId: ME, senderId: P, idx: 3, enc: { algo: 'aes-gcm-v1', iv: 'aXY=', ct: 'Y3Q=' }, ...o });
const VALUES: unknown[] = ['', 'x', 'x'.repeat(256), 'x'.repeat(257), 5, null, undefined, true, [], {}];
const INDICES: unknown[] = [0, 1, 2 ** 53 - 1, 2 ** 53, -1, 1.5, '3', null, undefined, NaN];

export async function build() {
  return withRig('house-chat-files', KEYS, async (rig) => {
    const F = await import('../../../src/app/lib/space-chat-files');
    const A = await import('../../../src/app/lib/space-attachment-transfer');
    const cases: Case[] = [];
    const add = (fn: string, args: Record<string, unknown>, run: (a: Record<string, unknown>) => unknown, facts?: Facts) => {
      const argText: Record<string, string> = {};
      for (const [k, v] of Object.entries(args)) {
        const t = J(v);
        if (t !== undefined) argText[k] = t;
      }
      const fresh = Object.fromEntries(Object.entries(args).map(([k, v]) => [k, v === undefined ? undefined : JSON.parse(JSON.stringify(v))]));
      let ret: string | null;
      try {
        const v = run(fresh);
        ret = v === undefined ? null : JSON.stringify(v);
      } catch (err) {
        ret = `throws ${(err as Error)?.name ?? 'Error'}`;
      }
      cases.push(facts ? { fn, args: argText, ret, facts } : { fn, args: argText, ret });
    };

    // ── the request door ──
    const wants: unknown[] = [want(), want({ extra: 'weg', requesterId: ME }), null, 5, 'x', [], [want()], {}, want({ type: 'space-chat-file-chunk' }), want({ type: undefined }),
      want({ channelId: 'ch-news' }), want({ channelId: undefined })];
    for (const k of ['msgId', 'fileHash', 'requesterId']) for (const v of VALUES) wants.push(want({ [k]: v }));
    for (const v of INDICES) wants.push(want({ fromIdx: v }));
    for (const raw of wants) for (const channelId of [CH, 'ch-news', '']) add('acceptFileWant', { raw, channelId }, (a) => F.acceptFileWant(a.raw, a.channelId as string));
    // ── the piece door ──
    const chunks: unknown[] = [chunk(), chunk({ extra: 'weg', enc: { algo: 'x', iv: 'i', ct: 'c', more: 1 } }), null, 5, [], {}, chunk({ type: 'space-chat-file-want' }),
      chunk({ channelId: 'ch-news' }), chunk({ targetId: P }), chunk({ targetId: undefined }),
      chunk({ enc: undefined }), chunk({ enc: null, mls: null }), chunk({ enc: { iv: 'i' } }), chunk({ enc: { iv: 5, ct: 'c' } }), chunk({ enc: 'enc' }), chunk({ enc: ['i', 'c'] }),
      chunk({ enc: undefined, mls: { msg: 'bWxz', epoch: 4 } }), chunk({ enc: undefined, mls: { msg: 'm' } }), chunk({ enc: { iv: 'i' }, mls: { msg: 'm', epoch: 2 } }),
      ...[4, '5', 'x', null, true, [3], [1, 2], {}, -2, 1.5, 1e309].map((epoch) => chunk({ enc: undefined, mls: { msg: 'm', epoch } })),
      chunk({ enc: undefined, mls: { msg: 5 } }),
      chunk({ enc: { iv: 'i', ct: 'c'.repeat(64 * 1024) } }), chunk({ enc: { iv: 'i', ct: 'c'.repeat(64 * 1024 + 1) } }), chunk({ enc: undefined, mls: { msg: 'm'.repeat(64 * 1024 + 1) } }),
      chunk({ enc: { iv: 'i'.repeat(70_000), ct: 'c' } })];
    for (const k of ['msgId', 'senderId']) for (const v of VALUES) chunks.push(chunk({ [k]: v }));
    for (const v of INDICES) chunks.push(chunk({ idx: v }));
    for (const raw of chunks) for (const [channelId, me] of [[CH, ME], [CH, ''], ['', ME], ['ch-news', ME]]) add('acceptFileChunk', { raw, channelId, myDeviceId: me }, (a) => F.acceptFileChunk(a.raw, a.channelId as string, a.myDeviceId as string));

    // ── ids and the message's file ──
    for (const [c, m] of [[CH, 'm-1'], ['', ''], ['a|b', 'c'], [5, null], [undefined, 'x']] as const) add('fileTransferId', { channelId: c, msgId: m }, (a) => F.fileTransferId(a.channelId as string, a.msgId as string));
    const msgs: unknown[] = [{ id: 'm-1' }, { id: 'm-1', fileHash: 'h' }, { id: 'm-1', fileHash: '' }, { id: 'm-1', fileHash: 5 }, { id: 'm-1', fileHash: 'h', mediaId: 'md' },
      { id: 'm-1', fileHash: 'h', fileData: 'data:x' }, { id: 'm-1', fileHash: 'h', mediaId: null, fileData: '' }, { id: 'm-1', fileHash: 'h', mediaId: '', fileData: 'd' },
      { id: 'm-1', fileHash: 'h', fileSize: 10 }, { id: 'm-1', fileHash: 'h', fileSize: 100 * 1024 * 1024 }, { id: 'm-1', fileHash: 'h', fileSize: null }];
    for (const m of msgs) {
      add('isChunkedFileMessage', { msg: m }, (a) => F.isChunkedFileMessage(a.msg as never));
      add('hasLocalBytes', { msg: m }, (a) => F.hasLocalBytes(a.msg as never));
      for (const limit of [0, 64 * 1024 * 1024]) {
        const f: Facts = { mayFetch: limit };
        add('shouldAutoRequestFrom', { channelId: CH, msg: m }, (a) => F.shouldAutoRequestFrom(a.channelId as string, a.msg as never, (size) => limit > 0 && size <= limit), f);
      }
    }

    // ── the attachment records ──
    for (const [s, id] of [['space-1', 'att-1'], ['', ''], ['a/b', 'c'], [5, null]] as const) add('attachmentStorageKey', { spaceId: s, attachmentId: id }, (a) => A.attachmentStorageKey(a.spaceId as string, a.attachmentId as string));
    const DIRECT: Facts[] = [{ direct: ['s3', 'custom-s3', 'google-drive'] }, { direct: [] }, { direct: ['webdav'] }];
    const folders: unknown[] = [null, { folderId: 'f-1', providers: [] }, { folderId: 'f-1', providers: [{ position: 2, provider: 's3' }, { position: 0, provider: 'webdav' }, { position: 1, provider: 'google-drive' }] },
      { folderId: 'f-2', providers: [{ position: 1, provider: 's3' }, { position: 1, provider: 'custom-s3' }, { position: 0, provider: 'x' }] }, { folderId: '', providers: [{ position: 0, provider: 's3' }] }];
    for (const f of DIRECT) {
      for (const folder of folders) {
        add('attachmentChainFrom', { folder, storageKey: 'room-task-attachments/space-1/att-1' }, (a) => A.attachmentChainFrom(a.folder as never, a.storageKey as string, (p) => f.direct!.includes(p)), f);
        for (const recorded of [undefined, '', 'f-rec']) add('attachmentFolderIdIn', { folder, recorded }, (a) => A.attachmentFolderIdIn(a.folder as never, a.recorded as string), f);
      }
      const chains: unknown[] = [[], [{ position: 2, provider: 's3', secret: 'never' }, { position: 0, provider: 'google-drive' }], [{ position: 0, provider: 'webdav' }], [{ position: 1, provider: 's3' }, { position: 1, provider: 'custom-s3' }]];
      const curs: unknown[] = [undefined, { folderId: 'f-1', providers: [{ position: 0, provider: 'google-drive' }, { position: 2, provider: 's3' }] }, { folderId: 'f-1', providers: [] }];
      for (const folderId of ['f-1', null, '']) for (const chain of chains) for (const cur of curs) {
        add('attachmentFolderNext', { folderId, chain, cur }, (a) => A.attachmentFolderNext(a.folderId as string, a.chain as never, a.cur as never, (p) => f.direct!.includes(p)), f);
      }
    }

    // ── the stores ──
    const raw = (key: string, value: unknown): Step => ({ op: 'raw', key, value: value === null ? null : typeof value === 'string' ? value : j(value) });
    const arg = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined).map(([k, v]) => [k, j(v)]));
    const st = (op: string, o: Record<string, unknown> = {}): Step => ({ op, ...arg(o) });
    const CONSENTS: Scenario = {
      name: 'the consent',
      steps: [
        st('has', { channelId: CH, msgId: 'm-1' }), st('remember', { channelId: CH, msgId: 'm-1' }), st('has', { channelId: CH, msgId: 'm-1' }),
        st('has', { channelId: CH, msgId: 'm-2' }), st('remember', { channelId: CH, msgId: 'm-1' }), st('forget', { channelId: CH, msgId: 'm-1' }), st('forget', { channelId: CH, msgId: 'none' }),
        st('remember', { channelId: 'a|b', msgId: 'c' }), st('has', { channelId: 'a', msgId: 'b|c' }),
        // thirty days, then it goes at the next remember
        st('remember', { channelId: CH, msgId: 'old' }), { ...st('has', { channelId: CH, msgId: 'old' }), now: T0 + 30 * DAY }, { ...st('has', { channelId: CH, msgId: 'old' }), now: T0 + 31 * DAY },
        { ...st('remember', { channelId: CH, msgId: 'new' }), now: T0 + 31 * DAY },
        // the newest 200
        raw(CONSENT, Object.fromEntries(Array.from({ length: 205 }, (_, i) => [`${CH}|f-${i}`, T0 - (205 - i) * MIN]))),
        st('remember', { channelId: CH, msgId: 'f-new' }), st('has', { channelId: CH, msgId: 'f-0' }), st('has', { channelId: CH, msgId: 'f-204' }),
        raw(CONSENT, { [`${CH}|a`]: 'yesterday', [`${CH}|b`]: null, [`${CH}|c`]: T0, [`${CH}|d`]: 1e400 }), st('has', { channelId: CH, msgId: 'a' }), st('has', { channelId: CH, msgId: 'c' }), st('remember', { channelId: CH, msgId: 'e' }),
        raw(CONSENT, '{kaputt'), st('has', { channelId: CH, msgId: 'c' }), st('remember', { channelId: CH, msgId: 'c' }),
        raw(CONSENT, '[1]'), st('forget', { channelId: CH, msgId: 'c' }), raw(CONSENT, ''), st('remember', { channelId: CH, msgId: 'z' }),
        { op: 'full', on: true }, st('remember', { channelId: CH, msgId: 'full' }), st('has', { channelId: CH, msgId: 'full' }), { op: 'full', on: false },
        st('auto', { channelId: CH, msg: { id: 'z', fileHash: 'h', fileSize: 999 * 1024 * 1024 }, limit: 0 }), st('auto', { channelId: CH, msg: { id: 'q', fileHash: 'h', fileSize: 10 }, limit: 0 }),
      ],
    };
    const WANTED: Scenario = {
      name: 'the transfers still wanted',
      steps: [
        st('wanted'),
        raw(CHATS, { [CH]: [{ id: 'm-1', fileHash: 'h' }, { id: 'm-2', fileHash: 'h', mediaId: 'x' }, { id: 'm-3' }, { id: 'm-4', fileHash: 'h', fileData: 'd' }], 'a|b': [{ id: 'c', fileHash: 'h' }], empty: [], nul: null }),
        st('wanted'),
        raw(CHATS, { [CH]: 'ab' }), st('wanted'),
        raw(CHATS, { [CH]: [null] }), st('wanted'),
        raw(CHATS, '{kaputt'), st('wanted'),
      ],
    };
    const p = (step: Step, k: string) => (step[k] === undefined ? undefined : JSON.parse(step[k] as string));
    const scenarios = await play(rig, [CONSENTS, WANTED], commonOps(rig, () => ({})), async (step) => {
      switch (step.op) {
        case 'has': return { ret: F.hasFileConsent(p(step, 'channelId'), p(step, 'msgId')) };
        case 'remember': F.rememberFileConsent(p(step, 'channelId'), p(step, 'msgId')); return { ret: undefined };
        case 'forget': F.forgetFileConsent(p(step, 'channelId'), p(step, 'msgId')); return { ret: undefined };
        case 'auto': {
          const limit = p(step, 'limit') as number;
          return { ret: F.shouldAutoRequestFrom(p(step, 'channelId'), p(step, 'msg'), (size) => limit > 0 && size <= limit) };
        }
        case 'wanted': return { ret: [...F.collectWantedFileTransfers()] };
        default: throw new Error(`people vectors: house-chat-files has no op ${step.op}`);
      }
    });
    return {
      note: 'Card 6 house chat files and attachment records (4014d): cases — one web function (fn), its arguments as JSON text (absent = undefined), its answer ret (JSON text, null = undefined, or throws <name>), other cards\' answers as facts (mayFetch: the device limit in bytes, 0 = always ask; direct: providers that transfer directly); scenarios — the consent store and the wanted transfers step by step with the stored texts after.',
      sources: ['src/app/lib/space-chat-files.ts', 'src/app/lib/space-attachment-transfer.ts'],
      cases,
      scenarios,
    };
  });
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const any = (what: string, ok: (c: Case) => boolean) => {
    if (!doc.cases.some(ok)) problems.push(`house-chat-files: no case where ${what}`);
  };
  any('a request passed', (c) => c.fn === 'acceptFileWant' && (c.ret ?? '').startsWith('{'));
  any('a piece passed', (c) => c.fn === 'acceptFileChunk' && (c.ret ?? '').startsWith('{'));
  any('a piece for someone else was refused', (c) => c.fn === 'acceptFileChunk' && c.ret === 'null' && (c.args.raw ?? '').includes(`"targetId":"${P}"`));
  any('a chain had candidates', (c) => c.fn === 'attachmentChainFrom' && (c.ret ?? '').includes('candidates'));
  any('a folder change was written', (c) => c.fn === 'attachmentFolderNext' && (c.ret ?? '').includes('"changed":true'));
  const steps = doc.scenarios.flatMap((s) => s.steps) as { op: string; ret: unknown }[];
  if (!steps.some((s) => s.op === 'wanted' && Array.isArray(s.ret) && s.ret.length > 0)) problems.push('house-chat-files: no wanted transfer');
  if (doc.cases.length < 600) problems.push(`house-chat-files: only ${doc.cases.length} cases`);
  return problems;
}
