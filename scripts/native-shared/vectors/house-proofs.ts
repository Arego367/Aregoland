/**
 * House cloud proof vectors (N2, 3835cp, card 10): the signed forms of the
 * house cloud, written by the web app's own
 *
 *   * `space-cloud-index-write-signature.ts` — the canonical value, the write
 *     proof (over the whole record) and the creation proof;
 *   * `space-cloud-index-delete-signature.ts` — the delete proof;
 *   * `space-cloud-delegation.ts` — the founder's delegation grant;
 *   * `space-cloud-folder-share-policy.ts` — the founder's folder marker (its
 *     store family) and the founder-signed folder policy: the draft, the
 *     check, what an incoming list adds, the combined list, who a folder key
 *     may be forwarded to, and what the founder's device publishes.
 *
 * Every proof is made by the app's own `create…` function with fixed keys
 * (the env's deterministic ECDSA nonce), then bent one field at a time; each
 * case gives the app's answer. Since 3835cp the rules are the core's
 * (`core/src/cards/cloud/house_proofs.rs`); the committed file is the web
 * app's behaviour from before (`core/tests/vectors_house_proofs.rs`).
 */
import { installEnv, p256FromScalar, pattern, FIXED_NOW } from './env';

const DEVICE = p256FromScalar(pattern(32, 70));
const ACCOUNT = p256FromScalar(pattern(32, 71));
const OTHER = p256FromScalar(pattern(32, 72));
const OTHER_ACCOUNT = p256FromScalar(pattern(32, 73));
const SPACE = 'sp-haus-1';
const AT = '2026-10-21T11:00:00.000Z';
const pub = (jwk: JsonWebKey): JsonWebKey => ({ kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y });

/**
 * The web's former `canonicalValue` (`space-cloud-index-write-signature.ts`,
 * removed in 5201i: no caller in src, the core's `canonical_value` is the rule):
 * kept here as the vectors' reference — object keys sorted, `undefined` left
 * out, `writeProof` skipped.
 */
function canonicalValue(value: unknown): string {
  if (value === null || value === undefined) return 'null';
  if (typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(canonicalValue).join(',')}]`;
  const obj = value as Record<string, unknown>;
  const parts = Object.keys(obj)
    .filter((k) => k !== 'writeProof' && obj[k] !== undefined)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${canonicalValue(obj[k])}`);
  return `{${parts.join(',')}}`;
}

export async function build() {
  const env = installEnv('house-proofs-vectors-3835');
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards();
    const { deriveDeviceIdFromJwk } = await import('../../../src/app/auth/device-id');
    const { signData } = await import('../../../src/app/auth/crypto');
    const ME = await deriveDeviceIdFromJwk(DEVICE.publicJwk);
    const OTHER_ID = await deriveDeviceIdFromJwk(OTHER.publicJwk);
    const ls = globalThis.localStorage;
    ls.setItem('aregoland_identity', JSON.stringify({ deviceId: ME, publicKeyJwk: DEVICE.publicJwk, privateKeyJwk: DEVICE.privateJwk, keyType: 'jwk' }));
    ls.setItem('aregoland_account_key', JSON.stringify({ publicKeyJwk: ACCOUNT.publicJwk, privateKeyJwk: ACCOUNT.privateJwk, createdAt: AT }));

    const w = await import('../../../src/app/lib/space-cloud-index-write-signature');
    const d = await import('../../../src/app/lib/space-cloud-index-delete-signature');
    const g = await import('../../../src/app/lib/space-cloud-delegation');
    const s = await import('../../../src/app/lib/space-cloud-folder-share-policy');
    const J = (v: unknown) => (v === undefined ? null : JSON.stringify(v));
    const bend = <T extends object>(o: T, patch: Record<string, unknown>): T => ({ ...o, ...patch });

    // ── the canonical value ──
    const valueTexts = [
      'null', 'true', 'false', '0', '-0', '1.5', '1e21', '0.30000000000000004', '-12', '"text"', '"Grüße \\u2028 😀"',
      '[]', '[1,"a",null,[2,{"b":1}]]', '{}', '{"b":1,"a":2}', '{"writeProof":{"x":1},"a":1}', '{"z":{"y":[{"b":2,"a":1}],"x":null},"a":"é"}',
      '{"createProof":{"v":1},"writeProof":1,"id":"f-1"}', '{"ä":1,"a":2,"A":3,"_":4,"1":5,"10":6,"2":7}', '{"\\ud800":1}',
    ];
    // `json` is the text the adapter hands over (JSON.stringify of the parsed value).
    const values = valueTexts.map((text) => ({ text, json: JSON.stringify(JSON.parse(text)), canonical: canonicalValue(JSON.parse(text)) }));

    // ── write proof ──
    const record = {
      id: 'f-1', spaceId: SPACE, folderId: 'fo-1', name: 'enc:fn2:fk-a:QUJD', storageKey: 's/1', size: 12,
      createdAt: '2026-10-21T10:00:00.000Z', createdByDeviceId: ME, updatedAt: AT, tags: ['b', 'a'], extra: { z: 1, a: [1, 2] },
    };
    const proof = await w.createSpaceIndexWriteProof({ kind: 'file', record: record as never });
    if (!proof) throw new Error('house-proofs: no write proof');
    const signed = { ...record, writeProof: proof };
    const otherProofCert = await signData({ keyType: 'jwk', privateKeyJwk: OTHER.privateJwk }, `aregoland-account-key-cert:v1:${JSON.stringify(pub(OTHER_ACCOUNT.publicJwk))}`);
    const writeCases: Array<[string, unknown, string, string, number]> = [
      ['valid', signed, SPACE, 'file', FIXED_NOW],
      ['keys reordered', Object.fromEntries(Object.entries(signed).reverse()), SPACE, 'file', FIXED_NOW],
      ['name bent', bend(signed, { name: 'enc:fn2:fk-a:WFla' }), SPACE, 'file', FIXED_NOW],
      ['storage key bent', bend(signed, { storageKey: 's/2' }), SPACE, 'file', FIXED_NOW],
      ['a field added', bend(signed, { added: 1 }), SPACE, 'file', FIXED_NOW],
      ['an undefined field added', bend(signed, { added: undefined }), SPACE, 'file', FIXED_NOW],
      ['a null field added', bend(signed, { added: null }), SPACE, 'file', FIXED_NOW],
      ['tag order bent', bend(signed, { tags: ['a', 'b'] }), SPACE, 'file', FIXED_NOW],
      ['other house expected', signed, 'sp-other', 'file', FIXED_NOW],
      ['other kind expected', signed, SPACE, 'folder', FIXED_NOW],
      ['record in another house', bend(signed, { spaceId: 'sp-other' }), SPACE, 'file', FIXED_NOW],
      ['record id bent', bend(signed, { id: 'f-2' }), SPACE, 'file', FIXED_NOW],
      ['proof v 2', bend(signed, { writeProof: { ...proof, v: 2 } }), SPACE, 'file', FIXED_NOW],
      ['proof v "1"', bend(signed, { writeProof: { ...proof, v: '1' } }), SPACE, 'file', FIXED_NOW],
      ['proof kind folder', bend(signed, { writeProof: { ...proof, record_kind: 'folder' } }), SPACE, 'file', FIXED_NOW],
      ['proof id number', bend(signed, { writeProof: { ...proof, record_id: 1 } }), SPACE, 'file', FIXED_NOW],
      ['signer empty', bend(signed, { writeProof: { ...proof, signer_id: '' } }), SPACE, 'file', FIXED_NOW],
      ['signer other', bend(signed, { writeProof: { ...proof, signer_id: OTHER_ID } }), SPACE, 'file', FIXED_NOW],
      ['signer upper case', bend(signed, { writeProof: { ...proof, signer_id: ME.toUpperCase() } }), SPACE, 'file', FIXED_NOW],
      ['no proof', record, SPACE, 'file', FIXED_NOW],
      ['proof text', bend(signed, { writeProof: 'x' }), SPACE, 'file', FIXED_NOW],
      ['proof null', bend(signed, { writeProof: null }), SPACE, 'file', FIXED_NOW],
      ['record null', null, SPACE, 'file', FIXED_NOW],
      ['record text', 'f-1', SPACE, 'file', FIXED_NOW],
      ['updatedAt a number', bend(signed, { updatedAt: 5 }), SPACE, 'file', FIXED_NOW],
      ['updatedAt broken', bend(signed, { updatedAt: 'gestern' }), SPACE, 'file', FIXED_NOW],
      ['now 5 min before (edge)', signed, SPACE, 'file', Date.parse(AT) - 5 * 60 * 1000],
      ['now 5 min and 1 ms before', signed, SPACE, 'file', Date.parse(AT) - 5 * 60 * 1000 - 1],
      ['account signature cut', bend(signed, { writeProof: { ...proof, account_signature: proof.account_signature.slice(0, 20) } }), SPACE, 'file', FIXED_NOW],
      ['account signature empty', bend(signed, { writeProof: { ...proof, account_signature: '' } }), SPACE, 'file', FIXED_NOW],
      ['cert of another device', bend(signed, { writeProof: { ...proof, signer_account_key_cert: otherProofCert } }), SPACE, 'file', FIXED_NOW],
      ['cert empty', bend(signed, { writeProof: { ...proof, signer_account_key_cert: '' } }), SPACE, 'file', FIXED_NOW],
      ['account key of another', bend(signed, { writeProof: { ...proof, signer_account_key_jwk: pub(OTHER_ACCOUNT.publicJwk) } }), SPACE, 'file', FIXED_NOW],
      ['identity key of another', bend(signed, { writeProof: { ...proof, signer_identity_public_key_jwk: pub(OTHER.publicJwk) } }), SPACE, 'file', FIXED_NOW],
      ['identity key broken', bend(signed, { writeProof: { ...proof, signer_identity_public_key_jwk: { kty: 'EC', x: 'AA' } } }), SPACE, 'file', FIXED_NOW],
      ['account key text', bend(signed, { writeProof: { ...proof, signer_account_key_jwk: 'k' } }), SPACE, 'file', FIXED_NOW],
      ['account key missing', bend(signed, { writeProof: { ...proof, signer_account_key_jwk: null } }), SPACE, 'file', FIXED_NOW],
    ];
    const write = [];
    for (const [name, rec, spaceId, kind, now] of writeCases) {
      const ret = await w.verifySpaceIndexWriteProof(rec as never, { spaceId, kind: kind as never, now });
      write.push({ name, record: J(rec), spaceId, kind, now, ret: J(ret ?? null) });
    }
    // The app makes no proof without these (the creator's side).
    const writeDrafts = [];
    for (const [name, rec, kind] of [
      ['no id', bend(record, { id: '' }), 'file'], ['no house', bend(record, { spaceId: '' }), 'file'],
      ['updatedAt broken', bend(record, { updatedAt: 'x' }), 'file'], ['no kind', record, ''],
      ['a folder', { id: 'fo-1', spaceId: SPACE, name: 'n', updatedAt: AT, createdAt: AT, createdByDeviceId: ME }, 'folder'],
    ] as Array<[string, Record<string, unknown>, string]>) {
      const p = await w.createSpaceIndexWriteProof({ kind: kind as never, record: rec as never });
      writeDrafts.push({ name, record: J(rec), kind, ret: J(p) });
    }

    // ── creation proof ──
    const created = await w.createSpaceIndexCreateProof({ kind: 'file', record: record as never });
    if (!created) throw new Error('house-proofs: no creation proof');
    const withCreate = { ...record, createProof: created };
    const version = { id: 'fv-1', spaceId: SPACE, fileId: 'f-1', createdAt: '2026-10-21T10:30:00.000Z', createdByDeviceId: ME, createProof: created };
    const createCases: Array<[string, unknown, string, string]> = [
      ['valid', withCreate, SPACE, 'file'],
      ['a version with its file\'s proof', version, SPACE, 'fileVersion'],
      ['a version of another file', bend(version, { fileId: 'f-2' }), SPACE, 'fileVersion'],
      ['a version, fileId a number', bend(version, { fileId: 1 }), SPACE, 'fileVersion'],
      ['as a folder', withCreate, SPACE, 'folder'],
      ['as a tag (not self-created)', withCreate, SPACE, 'fileTag'],
      ['as settings', withCreate, SPACE, 'settings'],
      ['createdAt bent', bend(withCreate, { createdAt: '2026-10-21T10:00:01.000Z' }), SPACE, 'file'],
      ['creator another', bend(withCreate, { createdByDeviceId: OTHER_ID }), SPACE, 'file'],
      ['creator empty', bend(withCreate, { createdByDeviceId: '' }), SPACE, 'file'],
      ['creator number', bend(withCreate, { createdByDeviceId: 7 }), SPACE, 'file'],
      ['other house', withCreate, 'sp-other', 'file'],
      ['proof v 2', bend(withCreate, { createProof: { ...created, v: 2 } }), SPACE, 'file'],
      ['proof created_at number', bend(withCreate, { createProof: { ...created, created_at: 1 } }), SPACE, 'file'],
      ['proof record id bent', bend(withCreate, { createProof: { ...created, record_id: 'f-2' } }), SPACE, 'file'],
      ['proof of a folder', bend(withCreate, { createProof: { ...created, record_kind: 'folder' } }), SPACE, 'file'],
      ['proof missing', record, SPACE, 'file'],
      ['record null', null, SPACE, 'file'],
      ['signature bent', bend(withCreate, { createProof: { ...created, account_signature: created.account_signature.replace(/^./, (c) => (c === 'A' ? 'B' : 'A')) } }), SPACE, 'file'],
      ['the record bent elsewhere still holds', bend(withCreate, { name: 'other', storageKey: 's/9' }), SPACE, 'file'],
    ];
    const create = [];
    for (const [name, rec, spaceId, kind] of createCases) {
      create.push({ name, record: J(rec), spaceId, kind, ret: await w.verifySpaceIndexCreateProof(rec as never, { spaceId, kind: kind as never }) });
    }
    const createDrafts = [];
    for (const [name, rec, kind] of [
      ['a tag', record, 'fileTag'], ['created by another', bend(record, { createdByDeviceId: OTHER_ID }), 'file'],
      ['no createdAt', bend(record, { createdAt: '' }), 'file'], ['createdAt a number', bend(record, { createdAt: 5 }), 'file'],
      ['a download', { id: 'dl-1', spaceId: SPACE, createdAt: AT, createdByDeviceId: ME, updatedAt: AT }, 'download'],
    ] as Array<[string, Record<string, unknown>, string]>) {
      const p = await w.createSpaceIndexCreateProof({ kind: kind as never, record: rec as never });
      createDrafts.push({ name, record: J(rec), kind, ret: J(p) });
    }

    // ── delete proof ──
    const del = await d.createSpaceIndexDeleteProof({ spaceId: SPACE, kind: 'file', recordId: 'f-1', roomId: 'room-1', deletedAt: AT });
    const delNoRoom = await d.createSpaceIndexDeleteProof({ spaceId: SPACE, kind: 'folder', recordId: 'fo-1', roomId: null, deletedAt: AT });
    if (!del || !delNoRoom) throw new Error('house-proofs: no delete proof');
    const delCases: Array<[string, unknown, Record<string, unknown>]> = [
      ['valid', del, { spaceId: SPACE, kind: 'file', recordId: 'f-1', now: FIXED_NOW }],
      ['valid, nothing expected but the house', del, { spaceId: SPACE, now: FIXED_NOW }],
      ['valid without a room', delNoRoom, { spaceId: SPACE, kind: 'folder', now: FIXED_NOW }],
      ['other kind expected', del, { spaceId: SPACE, kind: 'folder', now: FIXED_NOW }],
      ['other record expected', del, { spaceId: SPACE, recordId: 'f-2', now: FIXED_NOW }],
      ['empty kind expected (not asked)', del, { spaceId: SPACE, kind: '', recordId: '', now: FIXED_NOW }],
      ['other house', del, { spaceId: 'sp-other', now: FIXED_NOW }],
      ['room bent', bend(del, { room_id: 'room-2' }), { spaceId: SPACE, now: FIXED_NOW }],
      ['room emptied', bend(del, { room_id: '' }), { spaceId: SPACE, now: FIXED_NOW }],
      ['room taken away', bend(del, { room_id: null }), { spaceId: SPACE, now: FIXED_NOW }],
      ['room a number', bend(del, { room_id: 3 }), { spaceId: SPACE, now: FIXED_NOW }],
      ['room missing (undefined)', (() => { const x: Record<string, unknown> = { ...del }; delete x.room_id; return x; })(), { spaceId: SPACE, now: FIXED_NOW }],
      ['deleted_at bent', bend(del, { deleted_at: '2026-10-21T11:00:01.000Z' }), { spaceId: SPACE, now: FIXED_NOW }],
      ['deleted_at broken', bend(del, { deleted_at: 'x' }), { spaceId: SPACE, now: FIXED_NOW }],
      ['deleted_at number', bend(del, { deleted_at: 5 }), { spaceId: SPACE, now: FIXED_NOW }],
      ['now 5 min before (edge)', del, { spaceId: SPACE, now: Date.parse(AT) - 300000 }],
      ['now 5 min and 1 ms before', del, { spaceId: SPACE, now: Date.parse(AT) - 300001 }],
      ['record kind empty', bend(del, { record_kind: '' }), { spaceId: SPACE, now: FIXED_NOW }],
      ['record id number', bend(del, { record_id: 1 }), { spaceId: SPACE, now: FIXED_NOW }],
      ['signer other', bend(del, { signer_id: OTHER_ID }), { spaceId: SPACE, now: FIXED_NOW }],
      ['v 2', bend(del, { v: 2 }), { spaceId: SPACE, now: FIXED_NOW }],
      ['proof null', null, { spaceId: SPACE, now: FIXED_NOW }],
      ['proof text', 'x', { spaceId: SPACE, now: FIXED_NOW }],
      ['signature empty', bend(del, { account_signature: '' }), { spaceId: SPACE, now: FIXED_NOW }],
      ['account key of another', bend(del, { signer_account_key_jwk: pub(OTHER_ACCOUNT.publicJwk) }), { spaceId: SPACE, now: FIXED_NOW }],
    ];
    const deletes = [];
    for (const [name, p, exp] of delCases) {
      deletes.push({ name, proof: J(p), expected: exp, ret: await d.verifySpaceIndexDeleteProof(p as never, exp as never) });
    }
    const deleteDrafts = [];
    for (const [name, args] of [
      ['no record id', { spaceId: SPACE, kind: 'file', recordId: '', roomId: null, deletedAt: AT }],
      ['deletedAt broken', { spaceId: SPACE, kind: 'file', recordId: 'f-1', roomId: null, deletedAt: 'x' }],
      ['room undefined', { spaceId: SPACE, kind: 'file', recordId: 'f-1', roomId: undefined, deletedAt: AT }],
    ] as Array<[string, Record<string, unknown>]>) {
      deleteDrafts.push({ name, args: J(args), ret: J(await d.createSpaceIndexDeleteProof(args as never)) });
    }

    // ── delegation grant ──
    const key = { keyType: 'jwk' as const, privateKeyJwk: DEVICE.privateJwk };
    const grant = await g.createDelegationGrant({ spaceId: SPACE, granteeDeviceId: OTHER_ID, capabilities: ['zeta', 'manage'], signingKey: key, founderDeviceId: ME, founderPublicKeyJwk: pub(DEVICE.publicJwk), now: FIXED_NOW });
    const grantDrafts = [];
    for (const [name, a] of [
      ['given caps and ttl', { capabilities: ['zeta', 'manage'], ttlDays: 7 }],
      ['no caps', { capabilities: [] }],
      ['ttl 0', { capabilities: ['manage'], ttlDays: 0 }],
      ['ttl negative', { capabilities: ['manage'], ttlDays: -3 }],
      ['ttl fraction', { capabilities: ['manage'], ttlDays: 0.5 }],
    ] as Array<[string, { capabilities: string[]; ttlDays?: number }]>) {
      const out = await g.createDelegationGrant({ spaceId: SPACE, granteeDeviceId: OTHER_ID, signingKey: key, founderDeviceId: ME, founderPublicKeyJwk: pub(DEVICE.publicJwk), now: FIXED_NOW, ...a });
      grantDrafts.push({ name, args: J(a), ret: J(out) });
    }
    const grantVerify: Array<Record<string, unknown>> = [];
    const gv = async (name: string, gr: unknown, founder: string | null) => {
      grantVerify.push({ name, grant: J(gr), founder, ret: await g.verifyDelegationGrant(gr as never, founder) });
    };
    await gv('valid', grant, ME);
    await gv('caps reordered (sorted in the canonical)', bend(grant, { capabilities: ['manage', 'zeta'] }), ME);
    await gv('a cap added', bend(grant, { capabilities: ['manage', 'zeta', 'x'] }), ME);
    await gv('other founder expected', grant, OTHER_ID);
    await gv('no founder known', grant, null);
    await gv('founder empty', grant, '');
    await gv('caps not a list', bend(grant, { capabilities: 'manage' }), ME);
    await gv('signature empty', bend(grant, { signature: '' }), ME);
    await gv('signature a number', bend(grant, { signature: 5 }), ME);
    await gv('expiry bent', bend(grant, { expires_at: grant.expires_at + 1 }), ME);
    await gv('issued as text', bend(grant, { issued_at: String(grant.issued_at) }), ME);
    await gv('grantee bent', bend(grant, { grantee_device_id: ME }), ME);
    await gv('house bent', bend(grant, { space_id: 'sp-other' }), ME);
    await gv('key of another', bend(grant, { founder_public_key_jwk: pub(OTHER.publicJwk) }), ME);
    await gv('key broken', bend(grant, { founder_public_key_jwk: { kty: 'EC' } }), ME);
    await gv('v 2', bend(grant, { v: 2 }), ME);
    await gv('null', null, ME);
    await gv('caps with a number', bend(grant, { capabilities: [1, 'manage'] }), ME);
    // A function as the expected founder (3510ab) is asked on the web; the core gets its answer.
    const fnFits = await g.verifyDelegationGrant(grant, (id) => id === ME);
    const fnRefuses = await g.verifyDelegationGrant(grant, () => false);
    const usable = [];
    const DAY = 86_400_000;
    for (const [name, gr, spaceId, grantee, cap, now] of [
      ['valid', grant, SPACE, OTHER_ID, 'manage', FIXED_NOW],
      ['other cap', grant, SPACE, OTHER_ID, 'read', FIXED_NOW],
      ['other grantee', grant, SPACE, ME, 'manage', FIXED_NOW],
      ['other house', grant, 'sp-other', OTHER_ID, 'manage', FIXED_NOW],
      ['a minute before issue (skew)', grant, SPACE, OTHER_ID, 'manage', FIXED_NOW - 60_000],
      ['a minute and 1 ms before issue', grant, SPACE, OTHER_ID, 'manage', FIXED_NOW - 60_001],
      ['at expiry', grant, SPACE, OTHER_ID, 'manage', FIXED_NOW + 30 * DAY],
      ['1 ms before expiry', grant, SPACE, OTHER_ID, 'manage', FIXED_NOW + 30 * DAY - 1],
      ['issued as text', bend(grant, { issued_at: String(FIXED_NOW) }), SPACE, OTHER_ID, 'manage', FIXED_NOW],
      ['caps not a list', bend(grant, { capabilities: 'manage' }), SPACE, OTHER_ID, 'manage', FIXED_NOW],
      ['v 2', bend(grant, { v: 2 }), SPACE, OTHER_ID, 'manage', FIXED_NOW],
      ['null', null, SPACE, OTHER_ID, 'manage', FIXED_NOW],
      ['expiry NaN-like (null)', bend(grant, { expires_at: null }), SPACE, OTHER_ID, 'manage', FIXED_NOW],
    ] as Array<[string, unknown, string, string, string, number]>) {
      usable.push({ name, grant: J(gr), spaceId, grantee, cap, now, ret: g.isGrantUsable(gr as never, spaceId, grantee, cap, now) });
    }

    // ── folder marker (the founder's choice, its store family) ──
    const shareKey = (folder: string) => `aregoland_space_folder_share:${SPACE}:${folder}`;
    const markers = [];
    for (const [name, text] of [
      ['restricted', '{"mode":"restricted","roles":["trainer",5,"admin"],"memberDeviceIds":["d-1",null],"keyId":"fk-1","setAt":"2026-10-21"}'],
      ['all', '{"mode":"all"}'],
      ['other mode', '{"mode":"some","roles":[]}'],
      ['broken', '{"mode":'],
      ['a list', '[1]'],
      ['null', 'null'],
      ['empty', ''],
      ['roles text', '{"mode":"restricted","roles":"admin","memberDeviceIds":{},"keyId":3,"setAt":null}'],
    ]) {
      ls.setItem(shareKey('fo-m'), text);
      markers.push({ name, text, ret: J(s.loadFolderSharePolicy(SPACE, 'fo-m')) });
    }
    ls.removeItem(shareKey('fo-m'));
    const missing = J(s.loadFolderSharePolicy(SPACE, 'fo-m'));

    // ── signed folder policy ──
    ls.setItem('aregoland_spaces', JSON.stringify([{ id: SPACE, name: 'Haus', founderId: ME, members: [] }]));
    const shareDrafts = [];
    for (const [name, a] of [
      ['restricted, unsorted with a twin', { mode: 'restricted', roles: ['trainer', 'admin', 'trainer'], memberDeviceIds: ['d-2', 'd-1'] }],
      ['all with lists given', { mode: 'all', roles: ['x'], memberDeviceIds: ['y'] }],
      ['previous later than now', { mode: 'restricted', roles: [], memberDeviceIds: [], previousIssuedAt: FIXED_NOW + 5000 }],
      ['previous NaN', { mode: 'restricted', roles: ['a'], previousIssuedAt: Number.NaN }],
      ['given time', { mode: 'all', issuedAt: 1234 }],
      ['other mode', { mode: 'some' }],
      ['a role empty', { mode: 'restricted', roles: [''] }],
      ['a role of 201', { mode: 'restricted', roles: ['r'.repeat(201)] }],
      ['65 roles', { mode: 'restricted', roles: Array.from({ length: 65 }, (_, i) => `r${i}`) }],
      ['folder id of 201', { mode: 'all', folderId: 'f'.repeat(201) }],
      ['another founder', { mode: 'all', founderId: OTHER_ID }],
    ] as Array<[string, Record<string, unknown>]>) {
      const out = await s.createSignedFolderSharePolicy({ spaceId: SPACE, folderId: 'fo-1', founderId: ME, ...a } as never);
      shareDrafts.push({ name, args: J(a), ret: J(out) });
    }
    const pol = await s.createSignedFolderSharePolicy({ spaceId: SPACE, folderId: 'fo-1', founderId: ME, mode: 'restricted', roles: ['trainer', 'admin'], memberDeviceIds: ['d-1'] });
    const polAll = await s.createSignedFolderSharePolicy({ spaceId: SPACE, folderId: 'fo-2', founderId: ME, mode: 'all', issuedAt: FIXED_NOW - 1000 });
    if (!pol || !polAll) throw new Error('house-proofs: no folder policy');
    const shareVerify = [];
    for (const [name, p, exp] of [
      ['valid', pol, { spaceId: SPACE, founderId: ME, now: FIXED_NOW }],
      ['valid all', polAll, { spaceId: SPACE, founderId: ME, now: FIXED_NOW }],
      ['other founder expected', pol, { spaceId: SPACE, founderId: OTHER_ID, now: FIXED_NOW }],
      ['no founder', pol, { spaceId: SPACE, founderId: undefined, now: FIXED_NOW }],
      ['other house', pol, { spaceId: 'sp-other', founderId: ME, now: FIXED_NOW }],
      ['roles unsorted', bend(pol, { roles: ['trainer', 'admin'] }), { spaceId: SPACE, founderId: ME, now: FIXED_NOW }],
      ['a role twice', bend(pol, { roles: ['admin', 'admin', 'trainer'] }), { spaceId: SPACE, founderId: ME, now: FIXED_NOW }],
      ['a member added', bend(pol, { member_device_ids: ['d-1', 'd-2'] }), { spaceId: SPACE, founderId: ME, now: FIXED_NOW }],
      ['mode lifted', bend(pol, { mode: 'all' }), { spaceId: SPACE, founderId: ME, now: FIXED_NOW }],
      ['all with a role', bend(polAll, { roles: ['x'] }), { spaceId: SPACE, founderId: ME, now: FIXED_NOW }],
      ['issued bent', bend(pol, { issued_at: pol.issued_at + 1 }), { spaceId: SPACE, founderId: ME, now: FIXED_NOW }],
      ['issued as text', bend(pol, { issued_at: String(pol.issued_at) }), { spaceId: SPACE, founderId: ME, now: FIXED_NOW }],
      ['issued 5 min ahead (edge)', pol, { spaceId: SPACE, founderId: ME, now: pol.issued_at - 300000 }],
      ['issued 5 min and 1 ms ahead', pol, { spaceId: SPACE, founderId: ME, now: pol.issued_at - 300001 }],
      ['folder empty', bend(pol, { folder_id: '' }), { spaceId: SPACE, founderId: ME, now: FIXED_NOW }],
      ['folder of 201', bend(pol, { folder_id: 'f'.repeat(201) }), { spaceId: SPACE, founderId: ME, now: FIXED_NOW }],
      ['roles text', bend(pol, { roles: 'admin' }), { spaceId: SPACE, founderId: ME, now: FIXED_NOW }],
      ['v 2', bend(pol, { v: 2 }), { spaceId: SPACE, founderId: ME, now: FIXED_NOW }],
      ['signature empty', bend(pol, { account_signature: '' }), { spaceId: SPACE, founderId: ME, now: FIXED_NOW }],
      ['null', null, { spaceId: SPACE, founderId: ME, now: FIXED_NOW }],
    ] as Array<[string, unknown, { spaceId: string; founderId: string | undefined; now: number }]>) {
      shareVerify.push({ name, policy: J(p), expected: J(exp), ret: await s.verifySignedFolderSharePolicy(p as never, exp) });
    }
    // Incoming lists: floors from the local list, the newest per folder, the cap, the check.
    const older = await s.createSignedFolderSharePolicy({ spaceId: SPACE, folderId: 'fo-1', founderId: ME, mode: 'all', issuedAt: pol.issued_at - 10 });
    const newer = await s.createSignedFolderSharePolicy({ spaceId: SPACE, folderId: 'fo-1', founderId: ME, mode: 'all', issuedAt: pol.issued_at + 10 });
    const p3 = await s.createSignedFolderSharePolicy({ spaceId: SPACE, folderId: 'fo-3', founderId: ME, mode: 'restricted', roles: ['admin'], issuedAt: FIXED_NOW - 5 });
    const incoming = [];
    for (const [name, local, inc, founderId] of [
      ['all new', [], [pol, polAll], ME],
      ['older than the local one', [pol], [older], ME],
      ['same as the local one', [pol], [pol], ME],
      ['newer than the local one', [pol], [newer], ME],
      ['two of one folder: the newest', [], [older, newer, pol], ME],
      ['a bent one among good', [], [bend(p3!, { roles: ['admin', 'x'] }), polAll], ME],
      ['the newest is bent, the older is not looked at', [], [pol, bend(newer!, { mode: 'restricted' })], ME],
      ['no founder', [], [pol], undefined],
      ['incoming not a list', [], { a: pol }, ME],
      ['local not a list', 'x', [pol], ME],
      ['odd shapes', [null, 1, { v: 1, space_id: SPACE }], [null, 'x', { ...pol, space_id: 'sp-other' }, { ...pol, issued_at: '1' }, pol], ME],
      ['another founder signed', [], [pol], OTHER_ID],
    ] as Array<[string, unknown, unknown, string | undefined]>) {
      const out = await s.verifyIncomingFolderSharePolicies({ spaceId: SPACE, founderId, local, incoming: inc, now: FIXED_NOW });
      incoming.push({ name, local: J(local), incoming: J(inc), founderId: founderId ?? null, ret: J(out) });
    }
    // The cap: 1001 incoming of 1001 folders; restrictions first, then newest.
    // Shape only: combining reads no signature.
    const many = Array.from({ length: 1001 }, (_, i) => ({ v: 1, space_id: SPACE, folder_id: `f-${i}`, issued_at: 1000 + i, mode: i % 3 ? 'all' : 'restricted', roles: [], member_device_ids: [] }));
    const combine = [];
    for (const [name, local, accepted] of [
      ['local and accepted', [older, p3], [pol, polAll]],
      ['an accepted older than local', [newer], [pol]],
      ['equal stamps keep the first', [pol], [bend(pol!, { roles: ['z'] })]],
      ['local odd', 'x', [pol]],
      ['the cap of 500, restrictions first', many, []],
    ] as Array<[string, unknown, unknown[]]>) {
      combine.push({ name, local: J(local), accepted: J(accepted), ret: J(s.combineFolderSharePolicies(local, accepted as never, SPACE)) });
    }
    // Forwarding: the marker and the house's signed policy must both admit the requester.
    const forward = [];
    const setSpacePolicies = (list: unknown[]) => ls.setItem('aregoland_spaces', JSON.stringify([{ id: SPACE, name: 'Haus', founderId: ME, members: [], folderSharePolicies: list }]));
    for (const [name, marker, list, folder, requester, roles] of [
      ['nothing restricts', null, [], 'fo-1', 'd-9', []],
      ['marker admits by role', { mode: 'restricted', roles: ['admin'], memberDeviceIds: [] }, [], 'fo-1', 'd-9', ['admin']],
      ['marker admits by id', { mode: 'restricted', roles: [], memberDeviceIds: ['d-9'] }, [], 'fo-1', 'd-9', []],
      ['marker refuses', { mode: 'restricted', roles: ['admin'], memberDeviceIds: [] }, [], 'fo-1', 'd-9', ['trainer']],
      ['marker all, signed refuses', { mode: 'all' }, [pol], 'fo-1', 'd-9', []],
      ['signed admits', null, [pol], 'fo-1', 'd-1', []],
      ['signed admits by role, newest wins', null, [pol, newer], 'fo-1', 'd-9', []],
      ['older restriction under a newer all', null, [newer, pol], 'fo-1', 'd-9', []],
      ['a policy of another house is not read', null, [{ ...pol, space_id: 'sp-other' }], 'fo-1', 'd-9', []],
      ['another folder', null, [pol], 'fo-9', 'd-9', []],
    ] as Array<[string, unknown, unknown[], string, string, string[]]>) {
      if (marker === null) ls.removeItem(shareKey(folder)); else ls.setItem(shareKey(folder), JSON.stringify(marker));
      setSpacePolicies(list);
      forward.push({
        name, marker: J(marker), policies: J(list), folder, requester, roles,
        allowed: s.folderKeyForwardAllowed(SPACE, folder, requester, roles),
        restricted: s.folderRestrictedForForwarding(SPACE, folder),
        newest: J(s.signedFolderSharePolicyFor(SPACE, folder)),
      });
      ls.removeItem(shareKey(folder));
    }
    // Saving and clearing the marker publish (as the founder): the house's list after each.
    const publish: Array<Record<string, unknown>> = [];
    const spaceList = () => JSON.parse(ls.getItem('aregoland_spaces') ?? '[]')[0]?.folderSharePolicies ?? null;
    setSpacePolicies([]);
    const pstep = async (name: string, f: () => unknown) => {
      let ret: unknown;
      try { ret = await f(); } catch (e) { ret = { throws: String(e) }; }
      publish.push({ name, ret: J(ret), marker: ls.getItem(shareKey('fo-p')), policies: J(spaceList()) });
    };
    await pstep('publish without a marker (nothing to lift)', () => s.publishFolderSharePolicy(SPACE, 'fo-p'));
    await pstep('save restricted', () => s.saveFolderSharePolicy(SPACE, 'fo-p', { mode: 'restricted', roles: ['trainer', 'admin'], memberDeviceIds: ['d-1'], keyId: 'fk-1', setAt: AT }));
    await pstep('publish (the save\'s own run)', () => s.publishFolderSharePolicy(SPACE, 'fo-p'));
    await pstep('publish the same again', () => s.publishFolderSharePolicy(SPACE, 'fo-p'));
    await pstep('save another choice', () => s.saveFolderSharePolicy(SPACE, 'fo-p', { mode: 'restricted', roles: ['admin'], memberDeviceIds: [], keyId: 'fk-2', setAt: AT }));
    await pstep('publish it', () => s.publishFolderSharePolicy(SPACE, 'fo-p'));
    await pstep('clear', () => s.clearFolderSharePolicy(SPACE, 'fo-p'));
    await pstep('publish the lift', () => s.publishFolderSharePolicy(SPACE, 'fo-p'));
    await pstep('publish all restricted of the house', () => s.publishFolderSharePoliciesForSpace(SPACE));
    ls.setItem(shareKey('fo-q'), JSON.stringify({ mode: 'restricted', roles: ['x'], memberDeviceIds: [] }));
    ls.setItem(shareKey('fo-r'), JSON.stringify({ mode: 'all' }));
    await pstep('publish all restricted of the house, two markers', () => s.publishFolderSharePoliciesForSpace(SPACE));
    await pstep('a marker with a role of 201: nothing signed', async () => {
      ls.setItem(shareKey('fo-p'), JSON.stringify({ mode: 'restricted', roles: ['r'.repeat(201)], memberDeviceIds: [] }));
      return s.publishFolderSharePolicy(SPACE, 'fo-p');
    });
    ls.setItem('aregoland_spaces', JSON.stringify([{ id: SPACE, name: 'Haus', founderId: OTHER_ID, members: [] }]));
    await pstep('not the founder: nothing', () => s.publishFolderSharePolicy(SPACE, 'fo-q'));
    await pstep('resign, not the founder', () => s.resignRetiredFolderSharePolicies(SPACE));

    return {
        about: 'the signed forms of the house cloud (3835cp, card 10)',
        sources: [
          'src/app/lib/space-cloud-index-write-signature.ts', 'src/app/lib/space-cloud-index-delete-signature.ts',
          'src/app/lib/space-cloud-delegation.ts', 'src/app/lib/space-cloud-folder-share-policy.ts',
        ],
        note: 'ECDSA P-256/SHA-256 signatures made with a deterministic nonce by the writer: verify them, do not expect to reproduce them. Records, proofs and lists are JSON text as the app holds them; `ret` is the app\'s answer (JSON text, or a boolean).',
        now: FIXED_NOW, me: ME, other: OTHER_ID, space: SPACE,
        values, write, writeDrafts, create, createDrafts, deletes, deleteDrafts,
        grant: J(grant), grantDrafts, grantVerify, grantByFunction: { fits: fnFits, refuses: fnRefuses }, usable,
        markers, markerMissing: missing, shareDrafts, shareVerify, incoming, combine, forward, publish,
    };
  } finally {
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const bad: string[] = [];
  const write = (name: string) => doc.write.find((c) => c.name === name)?.ret;
  if (write('valid') === 'null' || write('keys reordered') === 'null') bad.push('house-proofs: a good write proof was refused');
  if (write('name bent') !== 'null') bad.push('house-proofs: a bent record kept its write proof');
  if (!doc.create.find((c) => c.name === 'valid')?.ret) bad.push('house-proofs: a good creation proof was refused');
  if (doc.deletes.find((c) => c.name === 'room bent')?.ret) bad.push('house-proofs: a bent delete proof held');
  if (!doc.grantVerify.find((c) => c.name === 'valid')?.ret) bad.push('house-proofs: a good grant was refused');
  if (doc.shareVerify.find((c) => c.name === 'mode lifted')?.ret) bad.push('house-proofs: a lifted folder policy held');
  return bad;
}
