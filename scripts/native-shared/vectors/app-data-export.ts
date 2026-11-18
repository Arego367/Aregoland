/**
 * Data-export vectors (N2, cover 4457 piece 4a, card 0 DSGVO Art. 15/20): what
 * goes into `daten.json` — written by the web app's own code in
 * `src/app/lib/gdpr-export.ts` (`collectGdprExport`, `collectGdprExportFull`)
 * before its rules ran on the core:
 *
 *   * every category of the key table from what the device holds: JSON read
 *     as JSON, anything else as its text, the chat histories by prefix in the
 *     store's order, the moments with their recipient lists filled in;
 *   * the omissions: the identity and the cloud providers cut down to their
 *     allowed fields, every private key anywhere dropped, the omissions named
 *     only when their key lies here (the EUDI anchor too);
 *   * a sleeping profile read through its snapshot prefix like the active one;
 *   * the server part: none without an identity, taken and cleaned, and every
 *     gap — signature failed, unreachable, an error, an answer without the
 *     export.
 *
 * After every step: the result as JSON. Built in a process of its own
 * (`isolated.ts`). The committed file is the web app's behaviour from before
 * the switch (`core/tests/vectors_app_data_export.rs`).
 */
import { installEnv } from './env';

type Step = Record<string, unknown> & { op: string };

let now = Date.UTC(2026, 10, 17, 12, 0, 0);

export async function build() {
  const env = installEnv('app-data-export-vectors-4457e');
  const RealDate = Date;
  class ClockDate extends RealDate {
    constructor(...a: unknown[]) {
      if (a.length === 0) super(now);
      else super(...(a as [number]));
    }
    static now() { return now; }
  }
  (globalThis as { Date: DateConstructor }).Date = ClockDate as unknown as DateConstructor;
  const realFetch = globalThis.fetch;
  let server: { status: number; body: unknown } | 'throw' = 'throw';
  (globalThis as { fetch: unknown }).fetch = async () => {
    if (server === 'throw') throw new TypeError('offline');
    return new Response(JSON.stringify(server.body), { status: server.status, headers: { 'Content-Type': 'application/json' } });
  };
  try {
    await (await import('../../../src/app/lib/core/app-core')).whenCards();
    const C = await import('../../../src/app/auth/crypto');
    const D = await import('../../../src/app/auth/device-id');
    const G = await import('../../../src/app/lib/gdpr-export');
    localStorage.clear();
    const pair = await C.generateIdentityKeyPair();
    const deviceId = await D.deriveDeviceId(pair.publicKey);
    const { publicKeyJwk, privateKeyJwk } = await C.exportKeyPairAsJWK(pair);
    const identity = { deviceId, displayName: 'Ich', publicKeyJwk, privateKeyJwk, keyType: 'jwk', createdAt: '2026-01-01T00:00:00.000Z', signingPrivateKeyJwk: { kty: 'EC', d: 'x' }, guardians: ['G1'], extra: 'raus' };
    const seed: Record<string, string> = {
      aregoland_identity: JSON.stringify(identity),
      aregoland_al_id: 'AL-77',
      aregoland_profile: JSON.stringify({ name: 'Ich', avatar: { kty: 'oct', k: 'geheim' }, nested: [{ key: { kty: 'RSA', p: '1', n: '2' } }, { key: { kty: 'EC', x: 'pub' } }] }),
      aregoland_contacts: JSON.stringify([{ deviceId: 'P1', name: 'Pia' }]),
      aregoland_chats: '[]',
      'aregoland_msg_ME1:P1': JSON.stringify([{ id: 'm1', text: 'hi', sender: 'me' }]),
      'aregoland_msg_group-x': 'kaputt{',
      aregoland_msg_: '{"leer":true}',
      aregoland_language: 'de',
      aregoland_dark_mode: 'true',
      aregoland_tasks: '[1, 2, 1e21, -0, 0.1]',
      aregoland_moments: JSON.stringify([{ id: 'mo1', recipientsRef: 'L1', text: 'a' }, { id: 'mo2', recipientsRef: 'L9' }, { id: 'mo3', recipients: ['x'] }, null, 'text', { recipientsRef: 5 }]),
      aregoland_moments_recipients: JSON.stringify({ L1: ['P1', 'P2'], L9: 'nicht-liste' }),
      aregoland_cloud_index_providers: JSON.stringify([{ id: 'c1', provider: 'webdav', label: 'NAS', config: { refresh_token: 'geheim' }, quotaBytes: 5, createdAt: 'x' }, 'kaputt', null]),
      aregoland_eudi_hash: 'ANKER',
      aregoland_world_seen: '"\\ud800 halb"',
      aregoland_unknown_key: 'nicht in der Tabelle',
    };
    for (const [k, v] of Object.entries(seed)) localStorage.setItem(k, v);
    // A sleeping profile under its snapshot prefix.
    localStorage.setItem('__p_s1__aregoland_profile', JSON.stringify({ name: 'Schlaf' }));
    localStorage.setItem('__p_s1__aregoland_msg_A:B', '[{"id":"x"}]');
    localStorage.setItem('__p_s1__aregoland_moments', '{"kein":"array"}');

    const steps: Array<{ step: Step; run: () => unknown }> = [];
    const st = (step: Step, run: () => unknown) => steps.push({ step, run });
    const raw = (key: string, value: string | null) => st({ op: 'raw', key, value }, () => { if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, value); });
    st({ op: 'collect', part: 'active' }, () => G.collectGdprExport(G.ACTIVE_PART));
    st({ op: 'collect', part: '__p_s1__' }, () => G.collectGdprExport(G.snapshotPart('__p_s1__')));
    st({ op: 'collect', part: '__p_none__', label: 'an empty part' }, () => G.collectGdprExport(G.snapshotPart('__p_none__')));
    raw('aregoland_eudi_hash', null);
    raw('aregoland_cloud_index_providers', '{"id":"c2","provider":"x","token":"t"}');
    raw('aregoland_moments_recipients', 'kaputt');
    st({ op: 'collect', part: 'active', label: 'no anchor, one provider, broken lists' }, () => G.collectGdprExport(G.ACTIVE_PART));
    raw('aregoland_moments_recipients', 'null');
    raw('aregoland_identity', '"nur ein Text"');
    st({ op: 'collect', part: 'active', label: 'odd identity, null lists' }, () => G.collectGdprExport(G.ACTIVE_PART));
    raw('aregoland_identity', JSON.stringify(identity));
    st({ op: 'full', label: 'no identity' }, () => G.collectGdprExportFull(null, G.snapshotPart('__p_s1__')));
    for (const [label, s] of [
      ['taken', { status: 200, body: { export: { konto: 'K', key: { kty: 'EC', d: 'z' }, liste: [{ kty: 'oct', k: 'k' }, 1] } } }],
      ['no export in the answer', { status: 200, body: { other: 1 } }],
      ['an error', { status: 503, body: { error: 'x' } }],
      ['unreachable', 'throw'],
    ] as Array<[string, typeof server]>) {
      st({ op: 'server', label, value: JSON.stringify(s) }, () => { server = s; });
      st({ op: 'full', label }, () => G.collectGdprExportFull(identity as never, G.snapshotPart('__p_s1__')));
    }
    st({ op: 'server', label: 'taken', value: JSON.stringify({ status: 200, body: { export: { a: 1 } } }) }, () => { server = { status: 200, body: { export: { a: 1 } } }; });
    st({ op: 'full', label: 'signature failed' }, () => G.collectGdprExportFull({ ...identity, privateKeyJwk: { kty: 'EC' } } as never, G.snapshotPart('__p_s1__')));
    st({ op: 'clock', ms: 1000 }, () => { now += 1000; });
    st({ op: 'full', label: 'active part, taken' }, () => G.collectGdprExportFull(identity as never, G.ACTIVE_PART));

    // What the part held when the step ran (its keys in the store's order) — the replay reads from it.
    const held = (step: Step): Array<[string, string | null]> | null => {
      const part = step.part === undefined && step.op === 'full' ? (String(step.label).startsWith('active') ? 'active' : '__p_s1__') : step.part;
      if (typeof part !== 'string') return null;
      const src = part === 'active' ? G.ACTIVE_PART : G.snapshotPart(part);
      return src.keys().map((k) => [k, src.get(k)]);
    };
    const out: unknown[] = [];
    for (const { step, run } of steps) {
      let ret: unknown = null;
      let error: string | null = null;
      try { ret = (await run()) ?? null; } catch { error = 'threw'; }
      out.push({ ...step, now, error, ret: ret === null ? null : JSON.stringify(ret), keys: Object.keys(localStorage).length, held: JSON.stringify(held(step)) });
    }
    localStorage.clear();
    return { about: 'what goes into daten.json: the categories from the device, the omissions and private keys cut, a sleeping profile, the server part and its gaps (card 0, DSGVO; cover 4457 piece 4a)', deviceId, steps: out };
  } finally {
    (globalThis as { fetch: unknown }).fetch = realFetch;
    (globalThis as { Date: DateConstructor }).Date = RealDate;
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.steps as Array<{ op: string; error: string | null; ret: string | null }>;
  if (steps.some((s) => s.error)) problems.push('app-data-export: a step threw');
  if (steps.some((s) => s.ret && /"d":|"k":"|privateKeyJwk|refresh_token|ANKER/.test(s.ret))) problems.push('app-data-export: a secret reached the export');
  if (!steps.some((s) => s.ret && s.ret.includes('"gaps"'))) problems.push('app-data-export: no gap was named');
  return problems;
}
