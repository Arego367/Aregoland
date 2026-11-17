/**
 * A child's guardian devices (cover 4456, piece 4456ap; card 2 2.5 — 812,
 * 1561e, 1606, 2912x, 3329l, S17), written by the web app's own code before
 * the four copies asked the core:
 *
 *   * `childGuardianStateRecipients` (the child's state, its name goes out):
 *     the anchored guardians and the ATTESTED devices of their shared lists,
 *     every key certifying itself for its id;
 *   * `guardianRecipients` (sealing the child's reports): the anchored
 *     guardians and every listed device, with the key it carries;
 *   * `guardianDeviceIds` (the house scope): the anchored guardians and the
 *     attested devices, ids only;
 *   * `currentGuardianDeviceIds` (the pulls, the end of a guardianship): the
 *     anchored guardians and every listed device, ids only.
 *
 * Over worlds that change: no list yet, an attested list, the proof of this
 * session gone, a second guardian with a plain list, a guardian without a
 * key, a contact key that is not the guardian's own. After every step: the
 * answer and the facts the web read (the guardians, their direct key, each
 * listed device with its key, the attested ids). Built in a process of its
 * own (`isolated.ts`). The committed file is the web app's behaviour from
 * before the switch (`core/tests/vectors_guardian_devices.rs`).
 */
import { installEnv } from './env';

type Step = Record<string, unknown> & { op: string };

export async function build() {
  const env = installEnv('guardian-devices-vectors-4456ap');
  try {
    const win = (globalThis as unknown as { window: Record<string, unknown> }).window;
    win.dispatchEvent = () => true;
    if (typeof (globalThis as unknown as { CustomEvent?: unknown }).CustomEvent !== 'function') (globalThis as unknown as { CustomEvent: unknown }).CustomEvent = class { type: string; constructor(t: string) { this.type = t; } };
    const core = await import('../../../src/app/lib/core/app-core');
    await core.whenCards();
    const C = await import('../../../src/app/auth/crypto');
    const ID = await import('../../../src/app/auth/identity');
    const CT = await import('../../../src/app/auth/contacts');
    const LK = await import('../../../src/app/lib/learned-identity-keys');
    const RO = await import('../../../src/app/lib/contact-device-rosters');
    const RS = await import('../../../src/app/lib/device-roster-share');
    const ST = await import('../../../src/app/lib/child-guardian-state');
    const RC = await import('../../../src/app/lib/guardian-relay-crypto');
    const SC = await import('../../../src/app/lib/guardian-calendar-scope');
    const RX = await import('../../../src/app/lib/guardian-relay-outbox');
    const { attestedAccount } = await import('../../../tests/harness/attested-roster.mjs');

    // Two real guardian accounts with attested lists (the harness clears the store).
    const a = await attestedAccount();
    const b = await attestedAccount('2026-02-01T00:00:00.000Z');
    const pair = async () => {
      const kp = await C.generateIdentityKeyPair();
      const { publicKeyJwk } = await C.exportKeyPairAsJWK(kp);
      return { deviceId: await C.deriveDeviceIdFromJwk(publicKeyJwk), publicKeyJwk };
    };
    const stranger = await pair();
    const lone = await pair();
    localStorage.clear();
    const G1 = a.main.deviceId, G1b = a.second.deviceId, G2 = b.main.deviceId, G2b = b.second.deviceId;

    const steps: Array<{ step: Step; run: () => Promise<unknown> }> = [];
    const st = (step: Step, run: () => unknown) => steps.push({ step, run: async () => run() });
    const child = (guardians: string[]) => st({ op: 'world', label: `guardians ${guardians.length}` }, () => localStorage.setItem('aregoland_identity', JSON.stringify({ deviceId: 'KID-1', displayName: 'Mia', publicKeyJwk: {}, privateKeyJwk: {}, is_child: true, guardians, guardian_confirmed: true })));
    const contacts = (label: string, list: Array<{ deviceId: string; publicKeyJwk?: unknown }>) => st({ op: 'world', label }, () => localStorage.setItem('aregoland_contacts', JSON.stringify(list.map((c) => ({ displayName: 'Verwalter', addedAt: '2026-01-01T00:00:00.000Z', ...c })))));
    const facts = () => ID.getVerwalter().map((g) => {
      const id = String(g ?? '');
      const direct = CT.loadContacts().find((c) => c.deviceId === id)?.publicKeyJwk ?? LK.getLearnedIdentityKey(id) ?? null;
      return {
        id,
        key: direct,
        devices: RO.getContactDevices(id).map((d) => ({ deviceId: d?.deviceId ?? null, key: d?.publicKeyJwk ?? null })),
        attested: RO.getAttestedContactDevices(id).map((d) => ({ deviceId: d?.deviceId ?? null, key: d?.publicKeyJwk ?? null })),
      };
    });
    const ask = (label: string) => {
      st({ op: 'state', label }, async () => ({ facts: facts(), out: await ST.childGuardianStateRecipients() }));
      st({ op: 'relay', label }, () => ({ facts: facts(), out: RC.guardianRecipients() }));
      st({ op: 'scope', label }, () => ({ facts: facts(), out: [...SC.guardianDeviceIds()] }));
      st({ op: 'current', label }, () => ({ facts: facts(), out: [...RX.currentGuardianDeviceIds()] }));
    };

    child([G1]);
    ask('no key, no list');
    contacts('G1 a contact', [{ deviceId: G1, publicKeyJwk: a.main.publicKeyJwk }]);
    ask('a key, no list');
    st({ op: 'roster', label: 'G1 attested list arrives' }, () => RS.handleIncomingDeviceRoster(G1, a.msg));
    ask('an attested list');
    st({ op: 'proof', label: 'the session proof is gone' }, () => RO.clearProvenAttestations());
    ask('the list, proof gone');
    st({ op: 'roster', label: 'G1 list again' }, () => RS.handleIncomingDeviceRoster(G1, a.msg));
    child([G1, G2, '', 'G-UNKNOWN']);
    contacts('both contacts', [{ deviceId: G1, publicKeyJwk: a.main.publicKeyJwk }, { deviceId: G2, publicKeyJwk: b.main.publicKeyJwk }]);
    ask('two guardians, one list');
    st({ op: 'roster', label: 'G2 list arrives' }, () => RS.handleIncomingDeviceRoster(G2, b.msg));
    ask('two guardians, two lists');
    st({ op: 'proof', label: 'the session proof is gone' }, () => RO.clearProvenAttestations());
    ask('two lists, proof gone');
    contacts('a contact key that is not his', [{ deviceId: G1, publicKeyJwk: stranger.publicKeyJwk }, { deviceId: G2, publicKeyJwk: b.main.publicKeyJwk }]);
    ask('a foreign contact key');
    st({ op: 'roster', label: 'G1 list again' }, () => RS.handleIncomingDeviceRoster(G1, a.msg));
    ask('a foreign contact key, attested list');
    contacts('no contacts', []);
    st({ op: 'learn', label: 'a learned key for the lone guardian' }, () => LK.storeLearnedIdentityKey(lone.deviceId, lone.publicKeyJwk as JsonWebKey, 'Papa'));
    child([lone.deviceId, G2]);
    ask('a learned key, a guardian with a list');
    child([G1]);
    contacts('a contact key that is not his', [{ deviceId: G1, publicKeyJwk: stranger.publicKeyJwk }]);
    st({ op: 'roster', label: 'G1 list removed' }, () => RO.removeContactRoster(G1));
    ask('a foreign contact key, no list');
    child([]);
    ask('no guardians');
    void G1b; void G2b;

    const out: unknown[] = [];
    for (const { step, run } of steps) {
      let ret: unknown = null;
      let error: string | null = null;
      try { ret = (await run()) ?? null; } catch (e) { error = `threw ${(e as Error)?.name ?? 'Error'}`; }
      out.push({ ...step, error, ret: ret === null ? null : JSON.parse(JSON.stringify(ret)) });
    }
    localStorage.clear();
    return { about: "a child's guardian devices, the four copies (cover 4456, 4456ap)", steps: out };
  } finally {
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const problems: string[] = [];
  const steps = doc.steps as Array<{ op: string; label?: string; ret: { out?: unknown[] } | null }>;
  const size = (op: string, label: string) => steps.find((s) => s.op === op && s.label === label)?.ret?.out?.length ?? 0;
  const labels = [...new Set(steps.map((s) => s.label ?? ''))];
  if (!labels.some((l) => size('state', l) >= 2)) problems.push('guardian-devices: no attested second device ever counted');
  // In one and the same world: every listed device (the pulls) counts more than the attested ones (the house scope).
  if (!labels.some((l) => size('current', l) > size('scope', l))) problems.push('guardian-devices: the unattested devices never made a difference');
  return problems;
}
