/**
 * Shared device roster vectors (N2, 3642o, card 2 rest part 3b, 3906p): the
 * roster as it is shared with contacts and received from them, written by the
 * web app's own functions —
 *
 *   * the signed canonical forms (`device-roster-share.ts`: the roster, the
 *     profiles, the names given to a peer's devices; `roster-attestation.ts`:
 *     the attestation and the attestable devices) over ordered, unordered,
 *     odd and missing members;
 *   * the signature cache per version stamp;
 *   * the names given to a contact's devices (`peer-device-names.ts`);
 *   * the contacts' rosters `aregoland_contact_device_rosters`
 *     (`contact-device-rosters.ts`): the gate (stamp, size), last writer
 *     wins, the attestation and its upgrade, the self-certified entries, newer
 *     profiles kept, a removal while a check was running, the readers.
 *
 * One attestation is real, made once with the app's own signing and fixed here
 * (signatures are random); the check runs as on a device. Every step's input is also kept
 * as its wire text (`wire`) — the file sorts members, the forms keep
 * JavaScript's order. After every step: the answer, whether it threw, the
 * events and the stored strings. Since 3906p these functions are adapters
 * over the core's account card (part `rosters`, start module): the committed
 * file is the web app's behaviour from before the switch
 * (`core/tests/vectors_account_rosters.rs`).
 */
import { FIXED_NOW, installEnv } from './env';

const MIN = 60_000;
const T0 = FIXED_NOW;
const iso = (t: number) => new Date(t).toISOString();

const K0 = { id: 'b57a6da772ba97ca36a7c4a6', jwk: {"kty": "EC", "crv": "P-256", "x": "ikDuEfH1wIVukQVBsgqXnM4S-spgxKTZoHSArj9F4_A", "y": "oyk9QzaK2lkX-wGSbBL3GB_FwxIE8qZit9zS3_DMqhY", "ext": true} };
const K1 = { id: '76440e38104750fdf8c41a14', jwk: {"kty": "EC", "crv": "P-256", "x": "7ltNOiShB7F8uCWOqe5nzHTHz6mP5pBt_ryCHl2Lt7g", "y": "HKjJhbx6_gSq9oE6PjAnRlZDK9L17mLVwN8ShrIGiwA", "ext": true} };
const K2 = { id: '27ef52af6ed664300ad1f49a', jwk: {"kty": "EC", "crv": "P-256", "x": "L8PJ2S6bTn2GZXtehJykKIdB0szzxdRSihmFDcx41aA", "y": "hjsKGIfGo062yPEol1DYskFgNTUUV1Uip6fvng0OE0U", "ext": true} };
const K3 = { id: '5a7dadbd7ea08a21a4670aba', jwk: {"kty": "EC", "crv": "P-256", "x": "DGzOzeUsvxwxguM7A5y4LmHeaV4taX9rFPpdyjHxBQY", "y": "yVQerDlDEVdPvNF7vr7eeaLlAYmw-fhQEOWva5zGI0M", "ext": true} };

// A real attestation, made once with the app's own signing (two device keys,
// one account key): signatures are random, so they are fixed here.
const ATT = {"U": "2026-10-21T11:30:00.000Z", "id4": "6e931b009803cfde0c0f6736", "id5": "a6676c0a1b79cee8594dd767", "d4": {"kty": "EC", "crv": "P-256", "x": "pX8NAX0ZEZryZu0GNiBD2qw40GfKXUI6LKMNAdj4SYM", "y": "HLA3aZ2ZOw1MTGfCtupJuYnfuts3Ysu0RcgKu8PZDKA", "ext": true}, "d5": {"kty": "EC", "crv": "P-256", "x": "PD6c_XU1ewgJ8tBYPHyylwpsmMrRpzTCu_ny7lNobwo", "y": "Jjxx1QsaP6Xjpc_8FERalcqkx3s8LZZKMNcReufci3A", "ext": true}, "acc": {"kty": "EC", "crv": "P-256", "x": "hSWuoSueC8Y4tT1whJYqCpqjudVA-JtkjLRYmP6aBwg", "y": "ON5qIrHFhVrVfstndRXMO4U0zuiCl8K5bSAZFQSYXms", "ext": true}, "cert4": "DZQyangPWDmAArCn6Zy8YFqEck14QanEWr+BIKrPAo5vOZn0JYlwqFlyPGF1aRm6xpQOYisjZJ39NHkEZRLdxQ==", "cert5": "3lOz0zqElZxAvAzCy1ehmaFcJ+645EtUhLv5t/o28W2e3+1lFW8NMfZDSxK3F+RHeMjsDmbXx/5vn1/1iLfB0A==", "att": "mFEN2GbY8voi46voVvGRdvDoOQW0bf+GKPMgsKraem+QienNrQQ3mVN2Ct74K1ki/AkIP7acYIiE309sMP8wiA=="};
const D4 = { deviceId: ATT.id4, publicKeyJwk: ATT.d4, isMain: true, updatedAt: ATT.U, accountKeyCert: ATT.cert4 };
const D5 = { deviceId: ATT.id5, publicKeyJwk: ATT.d5, isMain: false, updatedAt: ATT.U, accountKeyCert: ATT.cert5 };
const attested = (extra: Record<string, unknown> = {}) => ({ devices: [D4, D5], updatedAt: ATT.U, rosterAttestation: ATT.att, accountKeyJwk: ATT.acc, ...extra });

const KEYS = ['aregoland_contact_device_rosters', 'aregoland_peer_device_names', 'aregoland_account_devices_share_sig'] as const;

type Step = Record<string, unknown> & { op: string };
interface Scenario { name: string; steps: Step[] }

let clock = T0;
function installClock(): () => void {
  const RealDate = Date;
  class ClockDate extends RealDate {
    constructor(...args: unknown[]) {
      if (args.length === 0) super(clock);
      else super(...(args as [number]));
    }
    static now(): number { return clock; }
  }
  (globalThis as { Date: DateConstructor }).Date = ClockDate as unknown as DateConstructor;
  return () => { (globalThis as { Date: DateConstructor }).Date = RealDate; };
}

const events: Array<{ type: string; detail?: unknown }> = [];
function installEvents(): () => void {
  const g = globalThis as Record<string, unknown>;
  const had = g.dispatchEvent;
  g.dispatchEvent = (e: Event & { detail?: unknown }) => {
    if (e.type !== 'aregoland-local-store-changed') events.push(e.detail === undefined ? { type: e.type } : { type: e.type, detail: e.detail });
    return true;
  };
  return () => { g.dispatchEvent = had; };
}

const dev = (k: { id: string; jwk: unknown }, extra: Record<string, unknown> = {}) =>
  ({ deviceId: k.id, publicKeyJwk: k.jwk, isMain: false, updatedAt: iso(T0 - MIN), ...extra });
const msg = (devices: unknown, updatedAt: unknown, extra: Record<string, unknown> = {}) => ({ devices, updatedAt, ...extra });

const ODD = [
  [], [dev(K1), dev(K0, { isMain: true })], [{ publicKeyJwk: { y: 'B', x: 'A', crv: 'P-256', kty: 'EC', ext: true }, deviceId: 'b', isMain: 'ja' }, { deviceId: 'a' }],
  [dev(K2, { name: 'Pixel', kind: 'android', profileAt: iso(T0) }), dev(K1, { profileAt: '' }), dev(K0, { name: 5, profileAt: iso(T0), appVersion: '1 (2)' })],
  [{ deviceId: 'b', accountKeyCert: 'c-b', publicKeyJwk: { kty: 'EC', crv: 'P-256', x: 'X', y: 'Y', d: 'secret' } }, { deviceId: 'a', accountKeyCert: '', publicKeyJwk: {} }, { deviceId: 'c', accountKeyCert: 'c-c', publicKeyJwk: null }, { deviceId: 'a2', accountKeyCert: 'c-a2', publicKeyJwk: { kty: 'EC' }, isMain: true }, null],
  [{ deviceId: 'ü' }, { deviceId: 'Z' }, { deviceId: 'a' }, { deviceId: '😀' }, { deviceId: 'a' }],
];
const ROWS = [[], [{ deviceId: 'b', name: 'B', profileAt: iso(T0), extra: 1 }, { name: 'A', deviceId: 'a', profileAt: iso(T0) }], [{ deviceId: 'x' }]];

const SCENARIOS: Scenario[] = [
  {
    name: 'canonical-forms',
    steps: [
      ...ODD.flatMap((devices) => [
        { op: 'canonRoster', devices, updatedAt: iso(T0) },
        { op: 'canonProfiles', devices },
        { op: 'attestable', devices },
        { op: 'canonAttestation', sender: K0.id, devices, updatedAt: iso(T0) },
      ]),
      ...ROWS.map((rows) => ({ op: 'canonPeer', rows })),
      { op: 'attestable', devices: 'nein' },
      { op: 'canonProfiles', devices: [null] },
    ],
  },
  {
    name: 'signature-cache',
    steps: [
      { op: 'sigRead', updatedAt: iso(T0) },
      { op: 'sigWrite', updatedAt: iso(T0), signature: 'sig-1' },
      { op: 'sigRead', updatedAt: iso(T0) }, { op: 'sigRead', updatedAt: iso(T0 + 1) },
      ...['kaputt', 'null', '{"updatedAt":5,"signature":"x"}', '[]', `{"signature":"s","updatedAt":"${iso(T0)}","extra":1}`].flatMap((value) => [
        { op: 'raw', key: 'aregoland_account_devices_share_sig', value }, { op: 'sigRead', updatedAt: iso(T0) },
      ]),
    ],
  },
  {
    name: 'peer-device-names',
    steps: [
      { op: 'peerGet', id: K1.id }, { op: 'peerAll' },
      { op: 'peerSet', id: K1.id, name: '  Emmas\nHandy  ' },
      { op: 'peerSet', id: K2.id, name: '\u0007' }, { op: 'peerSet', id: '', name: 'X' },
      { op: 'peerSet', id: K2.id, name: 'n'.repeat(90), now: T0 + MIN },
      { op: 'peerGet', id: K1.id }, { op: 'peerAll' },
      { op: 'peerDrop', id: K1.id, other: iso(T0 - MIN) }, { op: 'peerDrop', id: K1.id, other: iso(T0) },
      { op: 'peerDrop', id: K1.id, other: 'kaputt' }, { op: 'peerDrop', id: K1.id, other: '' },
      { op: 'peerDrop', id: K1.id, other: iso(T0 + 1) }, { op: 'peerGet', id: K1.id },
      { op: 'raw', key: 'aregoland_peer_device_names', value: `{"x":null,"y":{"deviceId":"y","name":"","profileAt":"${iso(T0)}"},"z":{"deviceId":"z","name":"Z","profileAt":"kaputt"},"w":{"name":"W","profileAt":"${iso(T0)}"},"v":{"deviceId":"v","name":"V","profileAt":"${iso(T0)}","extra":true}}` },
      { op: 'peerAll' }, { op: 'peerGet', id: 'v' }, { op: 'peerGet', id: 'w' }, { op: 'peerGet', id: 'z' },
      { op: 'peerForget', ids: ['v', 'nope', 'y'] }, { op: 'peerForget', ids: [] },
      ...['kaputt', 'null', '5', '[]'].flatMap((value) => [{ op: 'raw', key: 'aregoland_peer_device_names', value }, { op: 'peerAll' }, { op: 'peerSet', id: 'q', name: 'Q' }]),
    ],
  },
  {
    name: 'contact-rosters',
    steps: [
      { op: 'devices', contact: K0.id }, { op: 'all' }, { op: 'legacy' },
      // The gate: stamp, size, shape.
      ...[msg('x', iso(T0)), msg([dev(K1)], ''), msg([dev(K1)], 'kaputt'), msg([dev(K1)], iso(T0 + 11 * MIN)),
        msg(Array.from({ length: 33 }, () => dev(K1)), iso(T0)), msg([], iso(T0)), msg([{ deviceId: K1.id, publicKeyJwk: K2.jwk }], iso(T0))].map((m) => ({ op: 'save', contact: K0.id, msg: m })),
      { op: 'save', contact: '', msg: msg([dev(K1)], iso(T0)) },
      // Taken: only the self-certified entries, profiles only when they were proven.
      { op: 'save', contact: K0.id, msg: msg([dev(K0, { isMain: 'ja', name: 'Hidden', profileAt: iso(T0), accountKeyCert: 'c0', sealCert: { sig: 's' }, extra: 1 }), dev(K1, { updatedAt: 5 }), { deviceId: K2.id, publicKeyJwk: K3.jwk }, null], iso(T0)) },
      { op: 'devices', contact: K0.id }, { op: 'attested', contact: K0.id }, { op: 'find', id: K1.id },
      { op: 'save', contact: K0.id, msg: msg([dev(K0)], iso(T0)) },
      { op: 'save', contact: K0.id, msg: msg([dev(K0)], iso(T0 - 1)) },
      { op: 'save', contact: K0.id, msg: msg([dev(K0, { name: 'Neu', profileAt: iso(T0 + MIN) }), dev(K1, { name: 'Pixel', profileAt: iso(T0 + MIN) })], iso(T0 + MIN)), withProfiles: true, now: T0 + 2 * MIN },
      { op: 'devices', contact: K0.id },
      // An older profile keeps the newer one stored (and the entry drops its certificates).
      { op: 'save', contact: K0.id, msg: msg([dev(K0, { name: 'Alt', profileAt: iso(T0), accountKeyCert: 'c0b' }), dev(K1)], iso(T0 + 2 * MIN)), withProfiles: true, now: T0 + 3 * MIN },
      { op: 'devices', contact: K0.id },
      // Attested: a list first stored without its attestation, then the same
      // version with it — an upgrade, the list stays; a replay changes nothing.
      { op: 'save', contact: ATT.id4, msg: { devices: [D4, D5], updatedAt: ATT.U } },
      { op: 'attested', contact: ATT.id4 }, { op: 'find', id: ATT.id5 },
      { op: 'save', contact: ATT.id4, msg: attested() },
      { op: 'attested', contact: ATT.id4 }, { op: 'find', id: ATT.id5 }, { op: 'find', id: K1.id }, { op: 'all' }, { op: 'legacy' },
      { op: 'save', contact: ATT.id4, msg: attested() },
      // The attestation of another sender, or for another contact, proves nothing.
      { op: 'save', contact: ATT.id5, msg: attested() },
      { op: 'attested', contact: ATT.id5 },
      { op: 'verifyStored' },
      { op: 'attested', contact: ATT.id4 },
      // A newer version without the account's signature: stored, nothing proven any more.
      { op: 'save', contact: ATT.id4, msg: { devices: [D4], updatedAt: iso(T0), rosterAttestation: ATT.att, accountKeyJwk: ATT.acc } },
      { op: 'attested', contact: ATT.id4 }, { op: 'devices', contact: ATT.id4 },
      // Removed: the list and its proof go.
      { op: 'remove', contact: K0.id }, { op: 'remove', contact: K0.id }, { op: 'remove', contact: '' }, { op: 'devices', contact: K0.id },
      { op: 'remove', contact: ATT.id5 }, { op: 'attested', contact: ATT.id5 },
      { op: 'verifyStored' },
      // Stored shapes the readers meet.
      { op: 'raw', key: 'aregoland_contact_device_rosters', value: `{"${K1.id}":{"devices":[{"deviceId":"${K2.id}"}],"updatedAt":"x","attested":["${K2.id}"]},"${K2.id}":{"devices":[],"attested":["a"]},"${K3.id}":{"devices":[1],"attested":[],"attestation":{"sig":"s"}},"q":{"devices":[{"deviceId":"q"}],"attested":["q"]}}` },
      { op: 'legacy' }, { op: 'all' }, { op: 'devices', contact: K1.id }, { op: 'devices', contact: 'nope' },
      ...['kaputt', 'null', '5', '[]', `{"${K1.id}":null}`].flatMap((value) => [{ op: 'raw', key: 'aregoland_contact_device_rosters', value }, { op: 'devices', contact: K1.id }, { op: 'legacy' }, { op: 'all' }, { op: 'find', id: K2.id }]),
    ],
  },
];

export async function build() {
  const env = installEnv('account-rosters-vectors-3906');
  const restoreClock = installClock();
  const restoreEvents = installEvents();
  try {
    const S = await import('../../../src/app/lib/device-roster-share');
    const A = await import('../../../src/app/lib/roster-attestation');
    const P = await import('../../../src/app/lib/peer-device-names');
    const C = await import('../../../src/app/lib/contact-device-rosters');

    const stored = () => Object.fromEntries(KEYS.map((k) => [k, localStorage.getItem(k)]));
    const text = (v: unknown) => (v === undefined ? null : JSON.stringify(v));

    const scenarios = [];
    for (const sc of SCENARIOS) {
      localStorage.clear();
      C.clearProvenAttestations();
      clock = T0;
      const out = [];
      for (const step of sc.steps) {
        if (typeof step.now === 'number') clock = step.now;
        events.length = 0;
        let ret: unknown = null;
        let error: string | null = null;
        const args = Object.fromEntries(Object.entries(step).filter(([k]) => k !== 'op' && k !== 'now'));
        try {
          switch (step.op) {
            case 'raw':
              if (step.value === null) localStorage.removeItem(step.key as string);
              else localStorage.setItem(step.key as string, step.value as string);
              break;
            case 'canonRoster': ret = S.canonicalRoster(step.devices as never, step.updatedAt as string); break;
            case 'canonProfiles': ret = S.canonicalProfiles(step.devices as never); break;
            case 'canonPeer': ret = S.canonicalPeerProfiles(step.rows as never); break;
            case 'attestable': ret = text(A.attestableDevices(step.devices as never)); break;
            case 'canonAttestation': ret = A.canonicalRosterAttestation(step.sender as string, step.devices as never, step.updatedAt as string); break;
            case 'sigRead': ret = S.cachedRosterSignature(step.updatedAt as string); break;
            case 'sigWrite': S.writeSigCache({ updatedAt: step.updatedAt as string, signature: step.signature as string }); break;
            case 'peerGet': ret = text(P.getPeerDeviceName(step.id as string)); break;
            case 'peerAll': ret = text(P.getAllPeerDeviceNames()); break;
            case 'peerSet': ret = text(P.setPeerDeviceName(step.id as string, step.name as string)); break;
            case 'peerDrop': ret = P.dropPeerDeviceNameIfOlder(step.id as string, step.other as string); break;
            case 'peerForget': P.forgetPeerDeviceNames(step.ids as string[]); break;
            case 'save': ret = await C.saveContactRoster(step.contact as string, step.msg as never, step.withProfiles === true); break;
            case 'devices': ret = text(C.getContactDevices(step.contact as string)); break;
            case 'attested': ret = text(C.getAttestedContactDevices(step.contact as string)); break;
            case 'find': ret = C.findContactByDevice(step.id as string); break;
            case 'all': ret = text(C.getAllContactRosters()); break;
            case 'legacy': ret = C.legacyRosterAnchors(); break;
            case 'remove': C.removeContactRoster(step.contact as string); break;
            case 'verifyStored': ret = await C.verifyStoredAttestations(); break;
            default: throw new Error(`account-rosters vectors: no op ${step.op}`);
          }
        } catch {
          error = 'threw';
        }
        out.push({ ...step, wire: JSON.stringify(args), ret: ret === undefined ? null : ret, error, events: [...events], after: stored() });
      }
      scenarios.push({ name: sc.name, steps: out });
    }
    localStorage.clear();
    C.clearProvenAttestations();
    return { about: 'the roster shared with contacts: canonical forms, signature cache, peer names, contact rosters (card 2, 3906p)', scenarios };
  } finally {
    restoreEvents();
    restoreClock();
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  if (doc.scenarios.length !== SCENARIOS.length) problems.push('account-rosters: a scenario is missing');
  const steps = doc.scenarios.flatMap((s) => s.steps);
  if (!steps.some((s) => s.op === 'save' && s.ret === true)) problems.push('account-rosters: no roster was taken');
  if (!steps.some((s) => s.events.some((e) => e.type === 'aregoland-contact-devices-proven'))) problems.push('account-rosters: no device was proven');
  return problems;
}
