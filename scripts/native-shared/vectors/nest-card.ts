/**
 * Nest card vectors (N2 follow-up 4459g; card 10, 4220 stage 1 part 4,
 * 4353b, 4237t, 577a): written by the web app's own `nest-card.ts`,
 * `nest-endpoints-sync.ts` and `nest-types.ts`.
 *
 * Recorded: a file's byte area by its type and which areas hold bytes; one
 * device id in both written forms; the signed strings of a card and its line
 * part; a list of Nest addresses from another device, cleaned; a contact's
 * Nest card taken (good, the same again, with a newer or a bad line part, an
 * older or a newer card, a removal, every wrong form) with the contacts'
 * Nests kept after each step; my own card read back from what is stored,
 * signed, given a line part and removed. Keys are fresh per run: device ids
 * and key coordinates as role names, a signature as whether it holds. Since
 * 4459g the files are adapters over the core (card 10 part `nestCard`), so
 * writing this file runs the core — the committed file is the web app's
 * behaviour from before the switch (`core/tests/vectors_nest_card.rs`).
 */
import { type Scenario, type Step, j, play, problemsOf, text, throws, withRig } from './people';

const step = (op: string, args: Record<string, unknown> = {}): Step => {
  const out: Step = { op };
  for (const [k, v] of Object.entries(args)) if (v !== undefined) out[k] = j(v);
  return out;
};

const LINE_A = 'A'.repeat(43);
const LINE_B = 'B'.repeat(43);
const T1 = '2026-11-20T10:00:00.000Z';
const T2 = '2026-11-20T11:00:00.000Z';
const T3 = '2026-11-20T12:00:00.000Z';
const T4 = '2026-11-20T13:00:00.000Z';

const PURE: Scenario = {
  name: 'areas, device ids and signed strings',
  steps: [
    ...['image/png', 'IMAGE/JPEG', 'video/mp4', 'Video/X-Matroska', 'application/pdf', 'text/plain', '', null, 'imagex/png', ' image/png', 'audio/ogg', 'image', 'video/'].map((mime) => step('area', { mime })),
    step('area', { absent: true }),
    ...['photos', 'videos', 'documents', 'people', 'day', 'other', ''].map((area) => step('byteArea', { area })),
    ...[['AC-ABCD-1234', 'abcd1234'], ['AC-AB-CD', 'AC-ABCD'], ['', ''], ['ac-ab', 'AB'], ['AC-12', 'AC-13'], ['x', ''], ['AC-', 'ac-'], ['a-b-c', 'ABC'], ['AC-AC-1', 'AC1']].map(([a, b]) => step('same', { a, b })),
    step('cardSigned', { nestId: 'AC-NEST-1', x: 'xx', y: 'yy', at: T1 }),
    step('cardSigned', { nestId: '', x: '', y: '', at: T1 }),
    step('lineSigned', { nestId: 'AC-NEST-1', key: LINE_A, at: T1 }),
  ],
};

const long = 'https://a.example/' + 'p'.repeat(282);
const ENDPOINTS: Scenario = {
  name: "another device's Nest addresses",
  steps: [
    null, 'x', 5, {}, [], [null, 5, 'https://a.example', []],
    [{ url: 'https://a.example' }],
    [{ url: 'https://a.example', deviceId: 'AC-1' }, { url: 'https://a.example', deviceId: 'AC-2' }],
    [{ url: 'ftp://a.example' }, { url: 'javascript:alert(1)' }, { url: 'not a url' }, { url: '//a.example' }],
    [{ url: long }, { url: long + 'q' }],
    [{ url: 'http://10.0.0.2:8787', deviceId: 7 }, { url: 'http://10.0.0.3:8787', deviceId: 'd'.repeat(100) }, { url: 'http://10.0.0.4:8787', deviceId: 'd'.repeat(101) }],
    [{ url: 'HTTPS://A.EXAMPLE/x' }, { url: 'https://a.example/x' }, { url: 'https://a.example/x/' }],
    [{ url: 5 }, { deviceId: 'AC-1' }, { url: 'https://b.example', extra: true }],
    Array.from({ length: 25 }, (_, i) => ({ url: `https://n${i}.example` })),
    [...Array.from({ length: 3 }, () => ({ url: 'https://dup.example' })), ...Array.from({ length: 22 }, (_, i) => ({ url: `https://m${i}.example` }))],
  ].map((value) => step('clean', { value })),
};

// A card: `who` names the signer and Nest (roles), `at`, and how it is spoiled.
const ABSORB: Scenario = {
  name: "a contact's Nest card",
  steps: [
    step('absorb', { nest: 'nest1', at: T2 }),
    step('absorb', { nest: 'nest1', at: T2 }),
    step('absorb', { nest: 'nest1', at: T2, line: { key: LINE_A, at: T2 } }),
    step('absorb', { nest: 'nest1', at: T2, line: { key: LINE_A, at: T1 } }),
    step('absorb', { nest: 'nest1', at: T2, line: { key: LINE_B, at: T3 } }),
    step('absorb', { nest: 'nest1', at: T2, line: { key: LINE_A, at: T4, spoil: 'sig' } }),
    step('absorb', { nest: 'nest1', at: T2, line: { key: 'short', at: T4 } }),
    step('absorb', { nest: 'nest1', at: T2, line: { key: LINE_A, at: '' } }),
    step('absorb', { nest: 'nest1', at: T2, line: { key: LINE_A, at: T4, signFor: 'nest2' } }),
    step('absorb', { nest: 'nest2', at: T1 }),
    step('absorb', { nest: 'nest2', at: T3, spoil: 'sig' }),
    step('absorb', { nest: 'nest2', at: T3, spoil: 'id' }),
    step('absorb', { nest: 'nest2', at: T3, line: { key: LINE_A, at: T3 } }),
    step('absorb', { gone: true, at: T1 }),
    step('absorb', { gone: true, at: T3 }),
    step('absorb', { gone: true, at: T4 }),
    step('absorb', { gone: true, at: T4 }),
    step('absorb', { nest: 'nest1', at: T4, contact: 'other' }),
  ],
};

const SHAPES: Scenario = {
  name: "a contact's Nest card of the wrong form",
  steps: ['v2', 'atEmpty', 'atNumber', 'sigNumber', 'nestIdNumber', 'curve', 'kty', 'noX', 'xNumber', 'noJwk', 'noAccountKey', 'null', 'string', 'noContact', 'goneWithJwk', 'goneNoStore', 'lineString', 'lineSigNumber']
    .map((spoil) => step('absorbForm', { spoil })),
};

const OWN: Scenario = {
  name: 'my own Nest card',
  steps: [
    step('own'),
    ...['garbage', '{"v":2,"sig":"s"}', '{"v":1}', '{"v":1,"sig":5}', '[]', 'null', '{"v":1,"sig":"s","nestId":"AC-X"}'].map((stored) => step('ownStored', { stored })),
    step('sign', { nest: 'nest1', at: T1 }),
    step('sign', { nest: 'nest1', at: T2, noY: true }),
    step('line', { nest: 'nest1', key: LINE_A, at: T2 }),
    step('line', { nest: 'nest1', key: LINE_A, at: T3 }),
    step('line', { nest: 'nest1', key: LINE_B, at: T3, bare: true }),
    step('line', { nest: 'nest2', key: LINE_A, at: T3 }),
    step('line', { nest: 'nest1', key: 'short', at: T3 }),
    step('sign', { nest: 'nest2', at: T3 }),
    step('sign', { gone: true, at: T4 }),
    step('line', { nest: 'nest2', key: LINE_A, at: T4 }),
  ],
};

export const SCENARIOS = [PURE, ENDPOINTS, ABSORB, SHAPES, OWN];

const val = (t: unknown): unknown => (t === undefined ? undefined : JSON.parse(t as string));

const b64 = (buf: ArrayBuffer) => {
  const bytes = new Uint8Array(buf);
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
};
const unb64 = (t: string) => Uint8Array.from(atob(t), (c) => c.charCodeAt(0));

async function rigOps() {
  await (await import('../../../src/app/lib/core/app-core')).whenCards();
  const { createIdentity } = await import('../../../src/app/auth/identity');
  const { deriveDeviceIdFromJwk } = await import('../../../src/app/auth/device-id');
  const C = await import('../../../src/app/lib/nest/nest-card');
  const E = await import('../../../src/app/lib/nest/nest-endpoints-sync');
  const N = await import('../../../src/app/lib/nest/nest-types');
  const AK = await import('../../../src/app/lib/account-key');
  await createIdentity('Ich');
  await AK.ensureAccountKey();
  const enc = new TextEncoder();
  const gen = async () => {
    const k = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
    const pub = await crypto.subtle.exportKey('jwk', k.publicKey);
    return { priv: k.privateKey, jwk: { kty: 'EC', crv: 'P-256', x: pub.x!, y: pub.y! } };
  };
  const signBy = async (k: { priv: CryptoKey }, data: string) => b64(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, k.priv, enc.encode(data)));
  const verifyBy = async (jwk: JsonWebKey, sig: unknown, data: string) => {
    if (typeof sig !== 'string') return false;
    try {
      const key = await crypto.subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', x: jwk.x, y: jwk.y }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
      return await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, unb64(sig), enc.encode(data));
    } catch { return false; }
  };
  const account = await gen();
  const stranger = await gen();
  const nests: Record<string, { jwk: { kty: string; crv: string; x: string; y: string }; id: string }> = {};
  for (const n of ['nest1', 'nest2']) {
    const k = await gen();
    nests[n] = { jwk: k.jwk, id: await deriveDeviceIdFromJwk(k.jwk) };
  }
  const names = new Map<string, string>();
  for (const [n, v] of Object.entries(nests)) {
    names.set(v.id, n);
    names.set(v.id.replace(/^AC-/, '').replace(/-/g, ''), `${n}-bare`);
    names.set(v.jwk.x, `${n}.x`);
    names.set(v.jwk.y, `${n}.y`);
  }
  const named = (v: unknown): unknown => JSON.parse(JSON.stringify(v ?? null, (_k, x) => (typeof x === 'string' && names.has(x) ? names.get(x) : x)));
  const setup = Object.fromEntries(Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)!).map((k) => [k, localStorage.getItem(k)!]));
  let carried: Record<string, string> = {};
  const CONTACT = 'AC-CONTACT-0001';
  const contactsKept = () => named(JSON.parse(localStorage.getItem('aregoland_contact_nests') ?? 'null'));
  const ownPub = () => AK.getAccountPublicKeyJwk() as JsonWebKey;
  const ownShown = async (card: unknown) => {
    if (!card || typeof card !== 'object') return named(card);
    const c = card as Record<string, any>;
    const out: Record<string, unknown> = { ...c, sig: await verifyBy(ownPub(), c.sig, C.nestCardSignedData(c.nestId, c.jwk?.x ?? '', c.jwk?.y ?? '', c.at)) };
    if (c.line) out.line = { ...c.line, sig: await verifyBy(ownPub(), c.line.sig, C.nestLineSignedData(c.nestId, c.line.key, c.line.at)) };
    return named(out);
  };
  const ownKept = async () => ownShown(JSON.parse(localStorage.getItem('aregoland_own_nest_card') ?? 'null'));

  const cardOf = async (a: Record<string, unknown>) => {
    const at = val(a.at) as string;
    if (a.gone !== undefined) return { v: 1, nestId: '', at, sig: await signBy(account, C.nestCardSignedData('', '', '', at)) };
    const n = nests[val(a.nest) as string];
    const spoil = val(a.spoil);
    const signedId = spoil === 'id' ? nests.nest1.id : n.id;
    const jwk = spoil === 'id' ? nests.nest2.jwk : n.jwk;
    const card: Record<string, unknown> = { v: 1, nestId: spoil === 'id' ? nests.nest1.id : n.id, jwk, at, sig: await signBy(spoil === 'sig' ? stranger : account, C.nestCardSignedData(signedId, jwk.x, jwk.y, at)) };
    const line = val(a.line) as Record<string, unknown> | undefined;
    if (line) {
      const forId = line.signFor ? nests[line.signFor as string].id : (card.nestId as string);
      card.line = { key: line.key, at: line.at, sig: await signBy(line.spoil === 'sig' ? stranger : account, C.nestLineSignedData(forId, line.key as string, line.at as string)) };
    }
    return card;
  };

  const run = async (st: Step): Promise<{ ret: unknown }> => {
    const a = st as Record<string, unknown>;
    // The harness empties the store per scenario: what earlier steps of this
    // scenario wrote is laid back, with the identity and account key.
    if (localStorage.length === 0) carried = {};
    for (const [k, v] of Object.entries({ ...setup, ...carried })) localStorage.setItem(k, v);
    const keep = () => { carried = Object.fromEntries(Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)!).map((k) => [k, localStorage.getItem(k)!])); };
    switch (st.op) {
      case 'area': return { ret: text(N.areaForMime(a.absent !== undefined ? undefined : (val(a.mime) as string | null))) };
      case 'byteArea': return { ret: text(N.isByteArea(val(a.area) as never)) };
      case 'same': return { ret: text(C.sameDeviceId(val(a.a) as string, val(a.b) as string)) };
      case 'cardSigned': return { ret: text(C.nestCardSignedData(val(a.nestId) as string, val(a.x) as string, val(a.y) as string, val(a.at) as string)) };
      case 'lineSigned': return { ret: text(C.nestLineSignedData(val(a.nestId) as string, val(a.key) as string, val(a.at) as string)) };
      case 'clean': return { ret: text(E.cleanEndpoints(val(a.value))) };
      case 'absorb': {
        const contact = a.contact !== undefined ? 'AC-CONTACT-0002' : CONTACT;
        const changed = await C.absorbContactNestCard(contact, await cardOf(a), account.jwk);
        keep();
        return { ret: text({ changed, kept: contactsKept(), of: named(C.contactNestOf(CONTACT)), all: C.contactNests().length }) };
      }
      case 'absorbForm': {
        const spoil = val(a.spoil) as string;
        localStorage.removeItem('aregoland_contact_nests');
        const card = (await cardOf({ nest: j('nest1'), at: j(T2), line: j({ key: LINE_A, at: T2 }) })) as Record<string, any>;
        let arg: unknown = card;
        let key: JsonWebKey | null = account.jwk;
        let contact = CONTACT;
        if (spoil === 'v2') card.v = 2;
        if (spoil === 'atEmpty') card.at = '';
        if (spoil === 'atNumber') card.at = 5;
        if (spoil === 'sigNumber') card.sig = 5;
        if (spoil === 'nestIdNumber') card.nestId = 5;
        if (spoil === 'curve') card.jwk = { ...card.jwk, crv: 'P-384' };
        if (spoil === 'kty') card.jwk = { ...card.jwk, kty: 'RSA' };
        if (spoil === 'noX') card.jwk = { ...card.jwk, x: '' };
        if (spoil === 'xNumber') card.jwk = { ...card.jwk, x: 5 };
        if (spoil === 'noJwk') delete card.jwk;
        if (spoil === 'noAccountKey') key = null;
        if (spoil === 'null') arg = null;
        if (spoil === 'string') arg = 'card';
        if (spoil === 'noContact') contact = '';
        if (spoil === 'lineString') card.line = 'line';
        if (spoil === 'lineSigNumber') card.line = { ...card.line, sig: 5 };
        if (spoil === 'goneWithJwk' || spoil === 'goneNoStore') {
          arg = { ...(await cardOf({ gone: true, at: j(T3) })), ...(spoil === 'goneWithJwk' ? { jwk: nests.nest1.jwk } : {}) };
          if (spoil === 'goneWithJwk') await C.absorbContactNestCard(CONTACT, await cardOf({ nest: j('nest1'), at: j(T1) }), account.jwk);
        }
        const changed = await C.absorbContactNestCard(contact, arg, key);
        return { ret: text({ changed, kept: contactsKept() }) };
      }
      case 'own': return { ret: text(await ownShown(C.getOwnNestCard())) };
      case 'ownStored': {
        localStorage.setItem('aregoland_own_nest_card', val(a.stored) as string);
        return { ret: text(await ownShown(C.getOwnNestCard())) };
      }
      case 'sign': {
        const at = val(a.at) as string;
        let nest: { nestId: string; jwk: JsonWebKey } | null = null;
        if (a.gone === undefined) {
          const n = nests[val(a.nest) as string];
          nest = { nestId: n.id, jwk: a.noY !== undefined ? { ...n.jwk, y: '' } : n.jwk };
        }
        const card = await C.signOwnNestCard(nest, at);
        keep();
        return { ret: text({ card: await ownShown(card), kept: await ownKept(), read: await ownShown(C.getOwnNestCard()) }) };
      }
      case 'line': {
        const n = nests[val(a.nest) as string];
        const id = a.bare !== undefined ? n.id.replace(/^AC-/, '').replace(/-/g, '').toLowerCase() : n.id;
        const card = await C.signOwnNestLine(id, val(a.key) as string, val(a.at) as string);
        keep();
        return { ret: text({ card: await ownShown(card), kept: await ownKept() }) };
      }
      default: throw new Error(`nest-card vectors: no op ${st.op}`);
    }
  };
  return run;
}

export async function build() {
  return withRig('nest-card-4459g', [], async (rig) => {
    const run = await rigOps();
    const played = await play(rig, SCENARIOS, () => false, run);
    return {
      note: "Card 10 Nest card, addresses and areas (4459g): the byte area of a type, the device id in both forms, the signed strings, another device's address list cleaned, a contact's card taken with the Nests kept after it, my own card read, signed, given a line and removed; device ids and key coordinates as role names, a signature as whether it holds (fresh keys per run).",
      sources: ['src/app/lib/nest/nest-card.ts', 'src/app/lib/nest/nest-endpoints-sync.ts', 'src/app/lib/nest/nest-types.ts'],
      scenarios: played,
    };
  });
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  return problemsOf(doc, 'nest-card', [
    ['no contact card was taken', (s) => s.op === 'absorb' && typeof s.ret === 'string' && s.ret.includes('"changed":true')],
    ['no line part was taken', (s) => s.op === 'absorb' && typeof s.ret === 'string' && s.ret.includes('"line":{')],
    ['no own card was signed', (s) => s.op === 'sign' && typeof s.ret === 'string' && s.ret.includes('"sig":true')],
    ['nothing threw', (s) => !throws(s)],
  ]);
}
