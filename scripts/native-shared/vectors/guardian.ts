/**
 * Guardian vectors: a guardian's setting sent to the child's device
 * (`src/app/lib/guardian-settings-crypto.ts`), the child's relay to all its
 * guardians' devices, padded to one size (`src/app/lib/guardian-relay-crypto.ts`),
 * and the seal-key certificate a hardware-account device publishes so these
 * envelopes can reach it (`src/app/lib/device-seal-key.ts`, identity form).
 */
import { readFileSync } from 'node:fs';
import { decryptGuardianSettingPayload, encryptGuardianSettingPayload } from '../../../src/app/lib/guardian-settings-crypto';
import { openGuardianRelay, sealForRecipients } from '../../../src/app/lib/guardian-relay-crypto';
import { canonicalSealJwk, verifySealCert } from '../../../src/app/lib/device-seal-key';
import { deriveDeviceIdFromJwk, signData } from '../../../src/app/auth/crypto';
import { installEnv, p256FromScalar, pattern, unb64, type Env } from './env';

const CHILD = { deviceId: 'AL-CHILD-0001', ...p256FromScalar(pattern(32, 40)) };
const GUARDIAN_A = { deviceId: 'AL-GUARDIAN-0001', ...p256FromScalar(pattern(32, 41)) };
const GUARDIAN_B = { deviceId: 'AL-GUARDIAN-0002', ...p256FromScalar(pattern(32, 42)) };
const SETTING = JSON.stringify({ kind: 'screen_time', minutes: 90 });
const RELAY = { t: 'child_report', at: 1792584000000, text: 'Bin angekommen' };

const stable = (v: object): string => JSON.stringify(Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b))));

function seedIdentity(env: Env, who: { deviceId: string; privateJwk: JsonWebKey; publicJwk: JsonWebKey }): void {
  env.storage.setItem('aregoland_identity', JSON.stringify({
    deviceId: who.deviceId, displayName: 'Vektor', privateKeyJwk: who.privateJwk, publicKeyJwk: who.publicJwk, createdAt: '2026-10-21T12:00:00.000Z',
  }));
}

async function sealCert() {
  // A self-certifying identity: the device id is derived from the key.
  const identity = p256FromScalar(pattern(32, 43));
  const deviceId = await deriveDeviceIdFromJwk(identity.publicJwk);
  const seal = p256FromScalar(pattern(32, 44));
  const at = 1792584000000;
  const payload = `aregoland-seal-key:v1|${deviceId}|${canonicalSealJwk(seal.publicJwk)}|${at}`;
  const sig = await signData({ keyType: 'software', privateKeyJwk: identity.privateJwk } as never, payload);
  return {
    note: 'Identity form: sig = ECDSA P-256/SHA-256 (IEEE P1363, base64) by the identity key over utf8("aregoland-seal-key:v1|<deviceId>|<canonical seal JWK>|<at>"); canonical JWK = JSON.stringify({kty, crv, x, y}). The signature was made with a deterministic nonce by the writer: verify it, do not expect to reproduce it.',
    deviceId, identityPublicJwk: identity.publicJwk, payload,
    cert: { jwk: JSON.parse(canonicalSealJwk(seal.publicJwk)), at, sig },
  };
}

export async function build() {
  const env = installEnv('guardian');
  try {
    const setting = await encryptGuardianSettingPayload(CHILD.deviceId, CHILD.publicJwk, SETTING);
    const settingEphemeral = env.generated.filter((g) => g.algorithm === 'ECDH').at(-1)?.privateJwk ?? null;
    const { sealed: relay } = await sealForRecipients(
      [{ deviceId: GUARDIAN_A.deviceId, jwk: GUARDIAN_A.publicJwk }, { deviceId: GUARDIAN_B.deviceId, jwk: GUARDIAN_B.publicJwk }],
      RELAY,
    );
    const relayEphemerals = env.generated.filter((g) => g.algorithm === 'ECDH').slice(-2).map((g) => g.privateJwk ?? null);
    return {
      format: 'guardian',
      sources: ['src/app/lib/guardian-settings-crypto.ts', 'src/app/lib/guardian-relay-crypto.ts', 'src/app/lib/device-seal-key.ts', 'src/app/lib/cross-owner-crypto.ts'],
      setting: {
        note: 'base64(PWv1 blob, cloud.json) of utf8(setting JSON), sealed for the child device. A payload that is not PWv1 is read as plaintext (old form).',
        child: CHILD, ephemeralPrivateJwk: settingEphemeral, plaintext: SETTING, payload: setting,
      },
      relay: {
        note: 'One base64 PWv1 envelope per guardian device. Plaintext is padded to 2048 bytes: u32be(len) | utf8(JSON) | zeros.',
        guardians: [GUARDIAN_A, GUARDIAN_B], payload: RELAY, payloadJson: JSON.stringify(RELAY), ephemeralPrivateJwks: relayEphemerals, sealed: relay,
      },
      sealCert: await sealCert(),
    };
  } finally {
    env.restore();
  }
}

export async function check(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const bad: string[] = [];
  const env = installEnv('guardian|check');
  try {
    const setting = await decryptGuardianSettingPayload(doc.setting.child.privateJwk, doc.setting.child.deviceId, doc.setting.payload);
    if (setting !== doc.setting.plaintext) bad.push('guardian: the setting does not open on the child device');
    for (const g of doc.relay.guardians) {
      seedIdentity(env, g);
      const opened = await openGuardianRelay(doc.relay.sealed);
      if (!opened || stable(opened) !== stable(doc.relay.payload)) bad.push(`guardian: the relay does not open on ${g.deviceId}`);
    }
    const ok = await verifySealCert(doc.sealCert.deviceId, doc.sealCert.identityPublicJwk, doc.sealCert.cert);
    if (!ok) bad.push('guardian: verifySealCert refuses the seal certificate');
  } finally {
    env.restore();
  }
  return bad;
}

/**
 * The other way (3642k): `guardian-core.json` holds a setting, a relay and an
 * identity-form seal certificate made by the native core
 * (`core/examples/guardian_vectors.rs`; its signature is RFC 6979). Written once and
 * committed — the core draws its randomness from the system — and opened and
 * verified here with the web app's own functions.
 */
export const core = {
  async build() {
    return JSON.parse(readFileSync(new URL('../../../native/shared/generated/vectors/guardian-core.json', import.meta.url), 'utf-8'));
  },
  check: (doc: never) => checkCore(doc),
};

async function checkCore(doc: Awaited<ReturnType<typeof build>>): Promise<string[]> {
  const bad = (await check(doc).catch((e: unknown) => [`guardian: the web check threw (${String(e)})`])).map((m) => m.replace(/^guardian:/, 'guardian-core:'));
  const env = installEnv('guardian-core|check');
  try {
    const later = { ...doc.sealCert.cert, at: doc.sealCert.cert.at + 1 };
    if (await verifySealCert(doc.sealCert.deviceId, doc.sealCert.identityPublicJwk, later)) bad.push('guardian-core: a seal certificate with another time verifies');
    // Every envelope is the padded size: PWv1 header 81 + 2048 + GCM tag 16.
    if (doc.relay.sealed.some((s) => unb64(s).length !== 81 + 2048 + 16)) bad.push('guardian-core: a relay envelope is not the padded size');
  } finally {
    env.restore();
  }
  return bad;
}
