/**
 * Founder page-report intake vectors (N2, cover 4457 step ag, card 6 part
 * `intake`): what `applyIncomingPageReport` in `src/app/lib/page-reports.ts`
 * decided itself before its rules ran on the core — which node frame a
 * founder's device takes at all (a house id and a node id, the house known,
 * this device the founder's: the founder's own id, or a device the founder's
 * member entry names — a member's own id winning over a listed device), and
 * what the opened payload is (the node asking for the public site, a report,
 * or nothing that counts).
 *
 * Every frame is sealed for this device with the node's own `sealFor`
 * (daemon/wishes-crypto.js); after every step the answer and the reports this
 * house holds. Built in a process of its own (`isolated.ts`). The committed
 * file is the web app's behaviour from before the switch
 * (`core/tests/vectors_page_intake.rs`).
 */
import { installEnv } from './env';

export async function build() {
  const env = installEnv('page-intake-vectors-4457ag');
  const g = globalThis as unknown as Record<string, unknown>;
  const hadFetch = g.fetch;
  g.fetch = async () => new Response('no', { status: 503 });
  try {
    await (await import('../../../src/app/lib/core/app-core')).whenCards();
    const D = await import('../../../src/app/auth/device-id');
    const P = await import('../../../src/app/lib/page-reports');
    const { sealFor } = await import('../../../daemon/wishes-crypto.js');
    localStorage.clear();
    const win = g.window as Record<string, unknown>;
    win.dispatchEvent = () => true;
    if (typeof g.CustomEvent !== 'function') g.CustomEvent = class { type: string; constructor(t: string) { this.type = t; } };

    // A fixed key (made once): this device's id stays the same from run to run.
    const publicKeyJwk = {"key_ops": ["verify"], "ext": true, "kty": "EC", "x": "AStL-PedS6UW2WAsBikc-IAl2AQ8PlUhwmTDHy2qMl8", "y": "NB4CKxUogGJ3F46kzGEN0V4ro2qABB0Z0AAuYmvduD0", "crv": "P-256"} as JsonWebKey;
    const privateKeyJwk = {"key_ops": ["sign"], "ext": true, "kty": "EC", "x": "AStL-PedS6UW2WAsBikc-IAl2AQ8PlUhwmTDHy2qMl8", "y": "NB4CKxUogGJ3F46kzGEN0V4ro2qABB0Z0AAuYmvduD0", "crv": "P-256", "d": "8hCbX2Ct__DfW8tJv8hxuAj0R3m72YXFjZhuQwRPwTs"} as JsonWebKey;
    const me = await D.deriveDeviceId(await crypto.subtle.importKey('jwk', publicKeyJwk, { name: 'ECDSA', namedCurve: 'P-256' }, true, ['verify']));
    localStorage.setItem('aregoland_identity', JSON.stringify({ deviceId: me, publicKeyJwk, privateKeyJwk, displayName: 'Ich', keyType: 'jwk', createdAt: '2026-01-01T00:00:00.000Z' }));

    const member = (deviceId: string, devices: string[] = [], extra: Record<string, unknown> = {}) => ({
      deviceId, name: deviceId, role: 'member', joinedAt: '2026-01-01T00:00:00.000Z',
      ...(devices.length ? { memberDevices: { devices: devices.map((d) => ({ deviceId: d })) } } : {}), ...extra,
    });
    const house = (id: string, founderId: string, members: unknown[]) => ({ id, name: `Haus ${id}`, founderId, members, createdAt: '2026-01-01T00:00:00.000Z' });
    const spaces = [
      house('own', me, [member(me)]),
      house('sib', 'F1', [member('F1', [me])]),
      house('foreign', 'F2', [member('F2'), member(me)]),
      house('taken', 'F3', [member(me), member('F3', [me])]),
      house('listed-first', 'F4', [member('M1', [me]), member('F4', [me])]),
      house('nofounder', '', [member(me)]),
    ];
    localStorage.setItem('aregoland_spaces', JSON.stringify(spaces));

    const ID = (c: string) => `${c.repeat(8)}-${c.repeat(4)}-${c.repeat(4)}-${c.repeat(4)}-${c.repeat(12)}`;
    const raw = (id: string) => ({ id, received_at: '2026-11-19T10:00:00.000Z', target: { kind: 'block', id: 'termine', title: 'Termine' }, quote: 'Fest', reasons: ['spam'], note: 'n', contact: null, name: null, good_faith: false });
    const seal = async (payload: unknown) => sealFor(me, publicKeyJwk, payload);
    const report = (space: string, id: string) => ({ kind: 'public-report', op: 'report', space_id: space, report: raw(id) });

    const steps: unknown[] = [];
    const st = async (label: string, frame: Record<string, unknown>, payload: unknown, space: string) => {
      const sealed = frame.enc === undefined && payload !== undefined ? { ...frame, enc: await seal(payload) } : frame;
      let ret: unknown = null;
      let error: string | null = null;
      try { ret = await P.applyIncomingPageReport(sealed as never); } catch (e) { error = `threw ${(e as Error).message}`; }
      steps.push({ label, frame: JSON.stringify({ ...frame, enc: payload === undefined ? frame.enc ?? null : '(sealed)' }), payload: JSON.stringify(payload ?? null), space, me, ret: JSON.stringify(ret), error, held: JSON.stringify(P.loadPageReports(space).map((r) => r.id)) });
    };

    await st('no house id', { node_id: 'n1' }, report('own', ID('a')), 'own');
    await st('no node id', { space_id: 'own' }, report('own', ID('a')), 'own');
    await st('house id a number', { space_id: 5, node_id: 'n1' }, report('own', ID('a')), 'own');
    await st('unknown house', { space_id: 'nope', node_id: 'n1' }, report('nope', ID('a')), 'nope');
    await st('not the founder', { space_id: 'foreign', node_id: 'n1' }, report('foreign', ID('b')), 'foreign');
    await st('a house without founder', { space_id: 'nofounder', node_id: 'n1' }, report('nofounder', ID('b')), 'nofounder');
    await st('own id is the founder', { space_id: 'own', node_id: 'n1' }, report('own', ID('c')), 'own');
    await st('listed by the founder', { space_id: 'sib', node_id: 'n1' }, report('sib', ID('d')), 'sib');
    await st('own member id wins over the founder listing it', { space_id: 'taken', node_id: 'n1' }, report('taken', ID('e')), 'taken');
    await st('an earlier member lists it first', { space_id: 'listed-first', node_id: 'n1' }, report('listed-first', ID('f')), 'listed-first');
    await st('no enc', { space_id: 'own', node_id: 'n1', enc: null }, undefined, 'own');
    await st('enc not sealed for me', { space_id: 'own', node_id: 'n1', enc: 'AAAA' }, undefined, 'own');
    await st('a report for another house', { space_id: 'own', node_id: 'n1' }, report('sib', ID('1')), 'own');
    await st('a report with another op', { space_id: 'own', node_id: 'n1' }, { ...report('own', ID('2')), op: 'delete' }, 'own');
    await st('another kind', { space_id: 'own', node_id: 'n1' }, { ...report('own', ID('3')), kind: 'wish' }, 'own');
    await st('a payload not an object', { space_id: 'own', node_id: 'n1' }, 'text', 'own');
    await st('a report that does not read', { space_id: 'own', node_id: 'n1' }, { ...report('own', ID('4')), report: { id: 'kaputt' } }, 'own');
    await st('the same report again', { space_id: 'own', node_id: 'n1' }, report('own', ID('c')), 'own');
    await st('the node asks for the site', { space_id: 'own', node_id: 'n1' }, { kind: 'public-site', op: 'request', space_id: 'own' }, 'own');
    await st('the node asks for the site again', { space_id: 'own', node_id: 'n1' }, { kind: 'public-site', op: 'request', space_id: 'own' }, 'own');
    await st('a site request for another house', { space_id: 'own', node_id: 'n1' }, { kind: 'public-site', op: 'request', space_id: 'sib' }, 'own');
    await st('a site answer, not a request', { space_id: 'own', node_id: 'n1' }, { kind: 'public-site', op: 'answer', space_id: 'own' }, 'own');
    localStorage.clear();
    return { about: 'a node frame at the founder\'s device: which frames it takes, whose device it is, what the opened payload is, what is stored (card 0 reports; cover 4457 step ag)', spaces: JSON.stringify(spaces), steps };
  } finally {
    g.fetch = hadFetch;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.steps as Array<{ label: string; ret: string; error: string | null }>;
  if (steps.some((s) => s.error)) problems.push('page-intake: a step threw');
  if (steps.find((s) => s.label === 'own id is the founder')?.ret !== 'true') problems.push('page-intake: the founder did not take a report');
  if (steps.find((s) => s.label === 'not the founder')?.ret !== 'false') problems.push('page-intake: a member took a founder report');
  return problems;
}
