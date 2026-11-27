/**
 * The live line's gate for a key-succession chain (4931ai;
 * `src/app/lib/p2p-manager.ts`, the `onDeviceRoster` wrapper; 1843/1843s):
 * the chain that travels with a device roster is taken only from a line with
 * a peer, only as a non-empty list, and only from a peer this device has a
 * relation to — a list partner (a contact, my child, my guardian) or a
 * device that stands in a contact's device list; it is filed under that
 * peer. The roster itself goes on to its handler either way.
 *
 * The real wrapper runs (its lookups as they are), the core's door playing
 * the contact list and the contacts' device directory and recording the
 * chain's absorption. Replayed by the core in
 * `core/tests/vectors_lineage_gate.rs`; written from HEAD's web file and
 * through the adapter over the core, the same.
 */
import { installEnv } from './env';

const J = (v: unknown) => (v === undefined ? null : JSON.stringify(v));
const ME = 'a1a1a1a1a1a1a1a1a1a1a1a1';
const P = 'c1c1c1c1c1c1c1c1c1c1c1c1';
const ROOM = [ME, P].sort().join(':');

export async function build() {
  const env = installEnv('lineage-gate-4931ai');
  try {
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards?.();
    localStorage.setItem('aregoland_identity', JSON.stringify({ deviceId: ME, displayName: 'Ich', publicKeyJwk: { kty: 'EC' }, keyType: 'jwk', createdAt: '2026-10-01T09:00:00.000Z' }));
    // The door: the contact list and the device directory played, the absorption recorded.
    const play: { contact: boolean; listed: string | null } = { contact: false, listed: null };
    const absorbed: unknown[] = [];
    for (const path of ['../../../src/app/lib/core/wasm/aregoland_core.js', '../../../src/app/lib/core/wasm/aregoland_cards.js']) {
      const mod = await import(path);
      const proto = (mod as { AppCore: { prototype: Record<string, (c: unknown, q: string) => string> } }).AppCore.prototype;
      const realQuery = proto.query;
      proto.query = function (card: unknown, q: string) {
        const o = JSON.parse(q) as Record<string, Record<string, unknown>>;
        if (o.contacts?.q === 'list') return JSON.stringify({ list: JSON.stringify(play.contact ? [{ deviceId: P, name: 'Pia' }] : []), heal: false });
        if (o.rosters?.q === 'find') return JSON.stringify(o.rosters.deviceId === P ? play.listed : null);
        return realQuery.call(this, card, q);
      };
      const realAct = proto.act;
      proto.act = function (card: unknown, q: string) {
        const o = JSON.parse(q) as Record<string, Record<string, unknown>>;
        if (o.lineage?.op === 'absorb') { absorbed.push(['absorb', o.lineage.origin, o.lineage.raw]); return '0'; }
        return realAct.call(this, card, q);
      };
    }
    const M = await import('../../../src/app/lib/p2p-manager');
    const steps: Array<Record<string, unknown>> = [];
    const settle = async () => { for (let i = 0; i < 30; i++) await new Promise((r) => setTimeout(r, 0)); };
    const drive = async (name: string, msg: unknown, rel: { contact?: boolean; listed?: string | null; peer?: boolean } = {}) => {
      play.contact = !!rel.contact;
      play.listed = rel.listed ?? null;
      absorbed.length = 0;
      const m = new (M.P2PManager as unknown as new () => Record<string, unknown>)();
      const handed: unknown[] = [];
      m.peerForRoom = () => (rel.peer === false ? null : P);
      (m.onDeviceRoster as (cb: (r: string, x: unknown) => void) => void).call(m, (r, x) => handed.push([r, x]));
      (m.deviceRosterCb as (r: string, x: unknown) => void)(ROOM, msg);
      await settle();
      steps.push({ name, msg: J(msg), rel: J(rel), handed: J(handed), absorbed: J([...absorbed]) });
    };
    const lineage = [{ from: 'k1', to: 'k2', sig: 'S' }];
    const R = (o: Record<string, unknown> = {}) => ({ _t: 'device_roster', senderDeviceId: P, devices: [{ deviceId: P }], updatedAt: 5, accountKeyLineage: lineage, ...o });
    for (const [who, rel] of [['a contact', { contact: true }], ['a device in a contact\'s list', { listed: 'contact-x' }], ['both', { contact: true, listed: 'contact-x' }], ['a stranger', {}], ['a line without peer', { contact: true, peer: false }]] as Array<[string, Record<string, unknown>]>) {
      await drive(`${who}: a chain`, R(), rel);
      await drive(`${who}: an empty chain`, R({ accountKeyLineage: [] }), rel);
      await drive(`${who}: no chain`, R({ accountKeyLineage: undefined }), rel);
    }
    for (const [name, v] of [['an object', { a: 1 }], ['a text', 'k1>k2'], ['a number', 3], ['null', null], ['a list of junk', [5, 'x', null]], ['two links', [...lineage, { from: 'k2', to: 'k3', sig: 'T' }]]] as Array<[string, unknown]>) {
      await drive(`a contact: a chain that is ${name}`, R({ accountKeyLineage: v }), { contact: true });
    }
    await drive('a contact: no roster', null, { contact: true });
    return { note: 'the live line\'s gate for a key-succession chain (4931ai): each step one roster through the real onDeviceRoster wrapper, what reached the handler and which chain was absorbed under which peer.', room: ROOM, peer: P, steps };
  } finally {
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.steps as Array<{ name: string; absorbed: string }>;
  const any = (what: string, ok: boolean) => { if (!ok) problems.push(`lineage-gate: no step where ${what}`); };
  any('a contact\'s chain was absorbed', steps.some((s) => s.name === 'a contact: a chain' && s.absorbed !== '[]'));
  any('a stranger\'s chain was refused', steps.some((s) => s.name === 'a stranger: a chain' && s.absorbed === '[]'));
  if (steps.length < 20) problems.push(`lineage-gate: only ${steps.length} steps`);
  return problems;
}
