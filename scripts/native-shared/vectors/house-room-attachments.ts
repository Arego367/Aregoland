/**
 * House room-task attachment vectors (N2, 4013d; card 6 part 6, slice d):
 * written by the web app's own record rules in `room-task-attachments.ts` —
 * the check of an attachment record that arrives from another device (its
 * fields, the storage key of THIS house, the type whitelist, size, key and
 * iv), the whitelist and the safe type a decrypted file may carry, whether an
 * attachment is an image or a PDF, and the house a storage key names.
 *
 * Every case names its function (`fn`), its arguments (`args`, each JSON text,
 * absent = `undefined`) and its answer (`ret`, JSON text, or `throws <name>`).
 * Encryption, upload and download need the browser and stay on the web.
 *
 * Since 4013d these functions are adapters over the core
 * (`core/src/cards/house/room_attachments.rs`), so writing this file runs the
 * core — the committed file is the web app's behaviour from before the switch
 * (`core/tests/vectors_house_room_attachments.rs`).
 */

const J = (v: unknown) => (v === undefined ? undefined : JSON.stringify(v));

type Case = { fn: string; args: Record<string, string>; ret: string | null };

const S = 'space-att';
const S2 = 'space-other';
const OK = {
  id: 'att-0123456789abcdef', s3Key: `room-task-attachments/${S}/att-0123456789abcdef`, provider: 'nest', folderId: 'folder_1',
  fileName: 'beweis.jpg', mimeType: 'image/jpeg', size: 1200, keyB64: 'a2V5a2V5a2V5a2V5a2V5a2V5a2V5a2V5a2V5a2V5a2U=', ivB64: 'aXZpdml2aXZpdml2',
  uploadedBy: 'c3c3c3c3c3c3c3c3c3c3c3c3', uploadedAt: '2026-11-05T10:00:00.000Z',
};
const w = (o: Record<string, unknown>) => ({ ...OK, ...o });
const without = (k: string) => Object.fromEntries(Object.entries(OK).filter(([n]) => n !== k));

const RECORDS: unknown[] = [
  OK, w({}), without('provider'), without('folderId'), without('fileName'), without('uploadedBy'), without('uploadedAt'),
  null, undefined, 5, 'x', true, [], [OK], {},
  // id
  without('id'), w({ id: '' }), w({ id: 7 }), w({ id: 'a'.repeat(128) }), w({ id: 'a'.repeat(129) }), w({ id: 'a b' }), w({ id: 'a/b' }), w({ id: 'ä' }), w({ id: 'a.b' }), w({ id: '-_' }),
  // the storage key: this house, three parts, the prefix, an id shape
  w({ s3Key: `room-task-attachments/${S2}/att-0123456789abcdef` }), w({ s3Key: `room-tasks/${S}/att-0123456789abcdef` }), w({ s3Key: `room-task-attachments/${S}` }),
  w({ s3Key: `room-task-attachments/${S}/att/extra` }), w({ s3Key: `room-task-attachments/${S}/../x` }), w({ s3Key: `room-task-attachments/${S}/` }), w({ s3Key: `/room-task-attachments/${S}/a` }),
  w({ s3Key: `room-task-attachments/${S}/other-id` }), w({ s3Key: `room-task-attachments/${S}/${'a'.repeat(128)}` }), w({ s3Key: `room-task-attachments/${S}/${'a'.repeat(512)}` }),
  w({ s3Key: `Room-task-attachments/${S}/a` }), w({ s3Key: 5 }), without('s3Key'),
  // the type
  ...['image/png', 'image/heic', 'image/heif', 'image/webp', 'image/gif', 'application/pdf', 'image/svg+xml', 'text/html', 'IMAGE/JPEG', 'image/jpeg ', '', 'image/jpeg;x=1', 'x'.repeat(129)].map((m) => w({ mimeType: m })),
  w({ mimeType: 5 }), without('mimeType'),
  // size
  ...[0, -1, 1e308, 0.5, '1200', null, true, [5]].map((s) => w({ size: s })), without('size'),
  // key and iv
  w({ keyB64: '' }), w({ keyB64: 'k'.repeat(64) }), w({ keyB64: 'k'.repeat(65) }), w({ keyB64: 5 }), w({ ivB64: '' }), w({ ivB64: 'i'.repeat(32) }), w({ ivB64: 'i'.repeat(33) }), without('ivB64'),
  // the optional fields: too long or not text is dropped or emptied, never refused
  w({ provider: 'p'.repeat(64) }), w({ provider: 'p'.repeat(65) }), w({ provider: '' }), w({ provider: 5 }),
  w({ folderId: 'bad folder' }), w({ folderId: 'f'.repeat(128) }), w({ folderId: 'f'.repeat(129) }), w({ folderId: 5 }), w({ folderId: '' }),
  w({ fileName: 'n'.repeat(255) }), w({ fileName: 'n'.repeat(256) }), w({ fileName: 5 }), w({ uploadedBy: 'u'.repeat(257) }), w({ uploadedAt: 't'.repeat(65) }),
  // extra fields do not travel on
  w({ extra: 'weg', __private: { a: 1 }, url: 'https://evil.example/' }),
  w({ fileName: 'Bild 🎉.jpg', uploadedBy: 'ä'.repeat(256) }),
];

const MIMES: unknown[] = ['image/jpeg', 'application/pdf', 'image/svg+xml', 'text/html', '', 'IMAGE/PNG', null, undefined, 5, ['image/jpeg'], { m: 1 }];
const KEYS: unknown[] = [
  `room-task-attachments/${S}/a`, `room-task-attachments/${S}/a/b`, `room-task-attachments/${S}`, 'room-tasks/x/a', '', '//', 'room-task-attachments//a',
  `room-task-attachments/${'ä'}/a`, 5, null, undefined,
];

export async function build() {
  const g = globalThis as Record<string, unknown>;
  if (!g.window) g.window = globalThis;
  const core = await import('../../../src/app/lib/core/app-core');
  await core.whenCards?.();
  const A = await import('../../../src/app/lib/room-task-attachments');

  const cases: Case[] = [];
  const add = (fn: string, args: Record<string, unknown>, run: (a: Record<string, unknown>) => unknown) => {
    const argText: Record<string, string> = {};
    for (const [k, v] of Object.entries(args)) {
      const t = J(v);
      if (t !== undefined) argText[k] = t;
    }
    // The web gets the arguments as the core does: fresh from JSON.
    const fresh = Object.fromEntries(Object.entries(args).map(([k, v]) => [k, v === undefined ? undefined : JSON.parse(JSON.stringify(v))]));
    let ret: string | null;
    try {
      const v = run(fresh);
      ret = v === undefined ? null : JSON.stringify(v);
    } catch (err) {
      ret = `throws ${(err as Error)?.name ?? 'Error'}`;
    }
    cases.push({ fn, args: argText, ret });
  };

  for (const raw of RECORDS) {
    for (const spaceId of [S, S2, '', undefined, 5]) {
      add('sanitizeIncomingRoomTaskAttachment', { raw, spaceId }, (a) => A.sanitizeIncomingRoomTaskAttachment(a.raw, a.spaceId as never));
    }
  }
  // A cleaned record checked again is the same record.
  const clean = A.sanitizeIncomingRoomTaskAttachment(OK, S);
  add('sanitizeIncomingRoomTaskAttachment', { raw: clean, spaceId: S }, (a) => A.sanitizeIncomingRoomTaskAttachment(a.raw, a.spaceId as never));
  for (const mime of MIMES) {
    add('isAcceptedMimeType', { mime }, (a) => A.isAcceptedMimeType(a.mime as never));
    add('safeAttachmentMimeType', { mime }, (a) => A.safeAttachmentMimeType(a.mime));
    add('isImageAttachment', { attachment: { ...OK, mimeType: mime } }, (a) => A.isImageAttachment(a.attachment as never));
    add('isPdfAttachment', { attachment: { ...OK, mimeType: mime } }, (a) => A.isPdfAttachment(a.attachment as never));
  }
  for (const attachment of [null, undefined, 5, 'x', {}, []]) {
    add('isImageAttachment', { attachment }, (a) => A.isImageAttachment(a.attachment as never));
    add('isPdfAttachment', { attachment }, (a) => A.isPdfAttachment(a.attachment as never));
  }
  for (const s3Key of KEYS) {
    add('spaceIdFromStorageKey', { s3Key }, (a) => A.spaceIdFromStorageKey(a.s3Key as never));
  }

  return {
    note: 'Card 6 room-task attachment records (4013d): every case is one web function (fn) with its arguments as JSON text (absent = undefined) and its answer ret (JSON text, or throws <name>).',
    sources: ['src/app/lib/room-task-attachments.ts'],
    cases,
  };
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const has = (what: string, ok: (c: Case) => boolean) => {
    if (!doc.cases.some(ok)) problems.push(`house-room-attachments: no case where ${what}`);
  };
  has('a record was kept', (c) => c.fn === 'sanitizeIncomingRoomTaskAttachment' && c.ret !== null && c.ret.startsWith('{'));
  has('another house was refused', (c) => c.fn === 'sanitizeIncomingRoomTaskAttachment' && c.ret === null && (c.args.raw ?? '').includes('space-other') && c.args.spaceId === '"space-att"');
  has('an active type became octet-stream', (c) => c.fn === 'safeAttachmentMimeType' && c.ret === '"application/octet-stream"');
  has('a record threw', (c) => String(c.ret).startsWith('throws'));
  if (doc.cases.length < 450) problems.push(`house-room-attachments: only ${doc.cases.length} cases`);
  return problems;
}
