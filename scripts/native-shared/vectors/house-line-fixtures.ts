/**
 * The keys and signed records of `house-line.ts` (N2, 4008a) — made ONCE by
 * this script and kept in `house-line-fixtures.json`, because ECDSA
 * signatures are randomized: the vector file must come out byte for byte the
 * same on every run. Real WebCrypto, real app functions for the canonical
 * forms; the proofs and grants check under the app's own verifiers.
 *
 *   npx tsx scripts/native-shared/vectors/house-line-fixtures.ts > scripts/native-shared/vectors/house-line-fixtures.json
 */
import { FIXED_NOW, installEnv } from './env';

const env = installEnv('house-line-fixtures-4008a');
const { deriveDeviceIdFromJwk, exportKeyPairAsJWK, generateIdentityKeyPair, signData } = await import('../../../src/app/auth/crypto');
const { nodeGrantCanonical } = await import('../../../src/app/lib/node-grant');

const CERT_DOMAIN = 'aregoland-account-key-cert:v1:';
const DEVICES_DOMAIN = 'aregoland-space-member-devices:v2:';
const canonicalPub = (jwk: JsonWebKey) => JSON.stringify({ kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y });

interface Pair { publicKeyJwk: JsonWebKey; privateKeyJwk: JsonWebKey }
interface Device { deviceId: string; device: Pair; accountKeyCert: string }

async function account() {
  const accountKey = await exportKeyPairAsJWK(await generateIdentityKeyPair()) as Pair;
  const deviceOf = async (): Promise<Device> => {
    const device = await exportKeyPairAsJWK(await generateIdentityKeyPair()) as Pair;
    const deviceId = await deriveDeviceIdFromJwk(device.publicKeyJwk);
    const accountKeyCert = await signData({ privateKeyJwk: device.privateKeyJwk }, CERT_DOMAIN + canonicalPub(accountKey.publicKeyJwk));
    return { deviceId, device, accountKeyCert };
  };
  return { accountKey, main: await deviceOf(), second: await deviceOf() };
}
type Account = Awaited<ReturnType<typeof account>>;

/** A member-device proof the way `buildOwnMemberDevices` signs it. */
async function proof(acc: Account, signer: Pair, spaceId: string, memberId: string, devices: Device[], issuedAt: string) {
  const entries = devices
    .map((d) => ({ deviceId: d.deviceId, publicKeyJwk: d.device.publicKeyJwk, accountKeyCert: d.accountKeyCert }))
    .sort((a, b) => (a.deviceId < b.deviceId ? -1 : a.deviceId > b.deviceId ? 1 : 0));
  const canon = entries.map((d) => ({ id: d.deviceId, key: canonicalPub(d.publicKeyJwk), cert: d.accountKeyCert }));
  const sig = await signData({ privateKeyJwk: signer.privateKeyJwk }, DEVICES_DOMAIN + JSON.stringify({ spaceId, memberId, devices: canon, issuedAt }));
  return { devices: entries, issuedAt, identityPublicKeyJwk: acc.main.device.publicKeyJwk, accountKeyJwk: acc.accountKey.publicKeyJwk, accountKeyCert: acc.main.accountKeyCert, sig };
}

/** A node grant the way `createNodeGrant` signs it, on the founder's device. */
async function grant(acc: Account, spaceId: string, nodeId: string, nodeKey: JsonWebKey, active: boolean, issuedAt: number) {
  const base = { space_id: spaceId, node_id: nodeId, founder_id: acc.main.deviceId, issued_at: issuedAt, active, node_key_jwk: { kty: 'EC', crv: 'P-256', x: nodeKey.x!, y: nodeKey.y! } };
  const account_signature = await signData({ privateKeyJwk: acc.accountKey.privateKeyJwk }, nodeGrantCanonical(base as never));
  return { v: 1, ...base, founder_identity_public_key_jwk: acc.main.device.publicKeyJwk, founder_account_key_jwk: acc.accountKey.publicKeyJwk, founder_account_key_cert: acc.main.accountKeyCert, account_signature };
}

try {
  const SPACE = 'haus-4008-line';
  const OTHER = 'haus-nebenan';
  const ISSUED = new Date(FIXED_NOW - 60_000).toISOString();
  const founder = await account();
  const member = await account();
  const me = await account();
  const stranger = await account();
  const nodeKey = (await exportKeyPairAsJWK(await generateIdentityKeyPair()) as Pair).publicKeyJwk;
  const NODE = 'node-house4008a1';
  const out = {
    note: 'Made once by house-line-fixtures.ts (4008a); real ECDSA P-256 keys and signatures for the house line vectors.',
    space: SPACE,
    other: OTHER,
    node: NODE,
    issued: ISSUED,
    founder: { id: founder.main.deviceId, pc: founder.second.deviceId },
    member: { id: member.main.deviceId, tablet: member.second.deviceId },
    me: { id: me.main.deviceId, pc: me.second.deviceId, accountKeyJwk: { ...me.accountKey.publicKeyJwk } },
    stranger: { id: stranger.main.deviceId },
    proofs: {
      // The founder's proof naming his PC (a first sync from the founder's sibling).
      founder: await proof(founder, founder.accountKey, SPACE, founder.main.deviceId, [founder.second], ISSUED),
      member: await proof(member, member.accountKey, SPACE, member.main.deviceId, [member.second], ISSUED),
      // MY account's proof naming my PC (the second device's first sync).
      mine: await proof(me, me.accountKey, SPACE, me.main.deviceId, [me.second], ISSUED),
      // The same, replayed from another house.
      mineOtherHouse: await proof(me, me.accountKey, OTHER, me.main.deviceId, [me.second], ISSUED),
      // The stranger's own proof naming my PC under HIS account key.
      strangerNamesMe: await proof(stranger, stranger.accountKey, SPACE, stranger.main.deviceId, [me.second], ISSUED),
      // My public account key copied, signed by the stranger.
      forgedMine: { ...(await proof(stranger, stranger.accountKey, SPACE, stranger.main.deviceId, [me.second], ISSUED)), accountKeyJwk: me.accountKey.publicKeyJwk },
      // A stranger's proof naming the founder's PC (a first sync from a look-alike).
      strangerNamesFounderPc: await proof(stranger, stranger.accountKey, SPACE, founder.main.deviceId, [founder.second], ISSUED),
    },
    grants: {
      active: await grant(founder, SPACE, NODE, nodeKey, true, FIXED_NOW - 120_000),
      withdrawn: await grant(founder, SPACE, NODE, nodeKey, false, FIXED_NOW - 30_000),
      byStranger: await grant(stranger, SPACE, NODE, nodeKey, true, FIXED_NOW - 20_000),
      otherHouse: await grant(founder, OTHER, NODE, nodeKey, true, FIXED_NOW - 10_000),
    },
  };
  process.stdout.write(`${JSON.stringify(out, null, 2)}\n`);
} finally {
  env.restore();
}
