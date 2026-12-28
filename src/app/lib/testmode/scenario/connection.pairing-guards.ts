import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { loadIdentity } from '@/app/auth/identity';
import { whenCards } from '@/app/lib/core/app-core';
import { newNonce } from '@/app/lib/testmode/peer';
import { DEVICE_ADD_ACK_DOMAIN, ackProof, forgetAckNonce, judgeAck, newAckNonce, rememberAckNonce } from '@/app/lib/pairing-ack-proof';
import { AnchorInbox, PAIR_CODE_LENGTH, newPairCode, normalizePairCode } from '@/app/lib/pairing-code-gate';
import { buildDeviceAddQrPayload, parseDeviceAddQrPayload } from '@/app/lib/device-pairing';
import { recoveryVaultFingerprint, type RecoveryVault, type VaultIdentity } from '@/app/auth/eudi-recovery';

/**
 * 3747e (card 2): the pairing guards and the vault fingerprint as this device's
 * core answers them (cards module, 0.134.5, moved in 3747). The typed short code
 * is brought into its form; a confirmation counts only with the proof over a
 * number remembered here, never over another, never for the other kind, never
 * once forgotten; the own device code reads back as the own device and a code
 * with a changed id is refused; a held anchor is found by its code only; the
 * vault fingerprint does not depend on the order of the identities. Nothing is
 * stored: the remembered number is forgotten again, the inbox emptied.
 */
function testIdentity(id: string): VaultIdentity {
  return { id, profile_root: `root-${id}`, account_secret: `secret-${id}`, recovery_jwk: { kty: 'EC', crv: 'P-256', x: 'x', y: 'y', d: 'd' }, nickname: id, created_at: '2020-01-01T00:00:00.000Z', hidden: false };
}

export default scenarioOf({
  id: 'connection.pairing-guards',
  texts: {
    title: 'Geräte koppeln: Code, Bestätigung, Geräte-Code',
    steps: {
      code: 'Getippter Kurzcode wird erkannt',
      ack: 'Bestätigung zählt nur mit passendem Beweis',
      'device-code': 'Eigener Geräte-Code wird gelesen, ein veränderter abgelehnt',
      inbox: 'Angekommener Anker wird über seinen Code gefunden',
      fingerprint: 'Tresor-Fingerabdruck hängt nicht an der Reihenfolge',
    },
  },
  timeoutMs: 20_000,
  async run(ctx) {
    await whenCards();
    const nonce = newNonce();
    await ctx.step('code', async () => {
      const code = newPairCode();
      if (code.length !== PAIR_CODE_LENGTH) throw new Error(`code ${code} has ${code.length} characters`);
      const typed = ` ${code.toLowerCase().split('').join(' ')} `;
      const got = normalizePairCode(typed);
      if (got !== code) throw new Error(`typed ${JSON.stringify(typed)} became ${JSON.stringify(got)}, not ${code}`);
    });
    await ctx.step('ack', async () => {
      const scanner = `aa${nonce}`;
      const target = `bb${nonce}`;
      const mine = newAckNonce();
      const other = newAckNonce();
      rememberAckNonce('device', target, mine);
      try {
        const proof = await ackProof(DEVICE_ADD_ACK_DOMAIN, mine, scanner, target);
        const foreign = await ackProof(DEVICE_ADD_ACK_DOMAIN, other, scanner, target);
        if (await judgeAck('device', scanner, target, proof) !== 'accept') throw new Error('the proof over the remembered number is refused');
        if (await judgeAck('device', scanner, target, foreign) !== 'reject') throw new Error('a proof over another number is taken');
        if (await judgeAck('device', scanner, target, undefined) !== 'reject') throw new Error('a confirmation without proof is taken');
        if (await judgeAck('nest', scanner, target, proof) !== 'reject') throw new Error('the device number counts for a nest');
        forgetAckNonce('device', target);
        if (await judgeAck('device', scanner, target, proof) !== 'reject') throw new Error('the number still counts after it was forgotten');
      } finally {
        forgetAckNonce('device', target);
      }
    });
    await ctx.step('device-code', async () => {
      const identity = loadIdentity();
      if (!identity) throw new Error('this device has no identity');
      const code = await buildDeviceAddQrPayload(identity);
      const read = await parseDeviceAddQrPayload(code);
      if (!read || read.deviceId !== identity.deviceId) throw new Error(`the own code reads as ${read?.deviceId ?? 'nothing'}`);
      const at = code.indexOf(identity.deviceId);
      const last = identity.deviceId.slice(-1);
      const changed = identity.deviceId.slice(0, -1) + (last === '0' ? '1' : '0');
      const forged = code.slice(0, at) + changed + code.slice(at + identity.deviceId.length);
      if (await parseDeviceAddQrPayload(forged)) throw new Error('a code with a changed id is taken');
    });
    await ctx.step('inbox', async () => {
      const inbox = new AnchorInbox();
      try {
        const code = newPairCode();
        inbox.add({ from: null, eudiHash: `testlauf-${nonce}`, accountSecret: null, guardianIds: [], ackNonce: null, pairCode: code });
        if (inbox.size !== 1 || !inbox.hasCoded || inbox.hasLegacy) throw new Error(`flags ${JSON.stringify({ size: inbox.size, coded: inbox.hasCoded, legacy: inbox.hasLegacy })}`);
        const hit = inbox.pick(code.toLowerCase());
        if (hit.kind !== 'match' || hit.anchor.eudiHash !== `testlauf-${nonce}`) throw new Error(`the own code finds ${hit.kind}`);
        const wrong = code === 'AAAAAA' ? 'BBBBBB' : 'AAAAAA';
        if (inbox.pick(wrong).kind !== 'no-match') throw new Error('another code finds the anchor');
      } finally {
        inbox.clear();
      }
      const left: number = inbox.size;
      if (left !== 0) throw new Error(`${left} anchors left after clear`);
    });
    await ctx.step('fingerprint', async () => {
      const base: RecoveryVault = { v: 1, eudi_hash: `testlauf-${nonce}`, account_secret: 'secret', guardian_ids: [], created_at: '2020-01-01T00:00:00.000Z' };
      const ab = await recoveryVaultFingerprint({ ...base, identities: [testIdentity('a1'), testIdentity('B2')] });
      const ba = await recoveryVaultFingerprint({ ...base, identities: [testIdentity('B2'), testIdentity('a1')] });
      const none = await recoveryVaultFingerprint(base);
      const later = await recoveryVaultFingerprint({ ...base, created_at: '2021-01-01T00:00:00.000Z' });
      if (ab !== ba) throw new Error('the fingerprint depends on the order of the identities');
      if (ab === none) throw new Error('the identities do not count');
      if (later !== none) throw new Error('the time of deposit changes the fingerprint');
    });
  },
});
