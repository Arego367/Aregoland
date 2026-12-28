import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { apiUrl } from '@/app/lib/server-base';
import { deriveDeviceIdFromJwk, signData } from '@/app/auth/crypto';
import { getEudiHash, loadIdentity } from '@/app/auth/identity';
import { recoveryVaultFingerprint, type RecoveryVault } from '@/app/auth/eudi-recovery';
import { ensureAccountRecoveryKey } from '@/app/lib/identities/identity-recovery';
import { buildRecoveryVault } from '@/app/lib/nest/nest-recovery';

/**
 * 5713 (card 2 2.7.22): a further person device is vouched for. `key`: this
 * device's account recovery key stands at the server (`ensureAccountRecoveryKey`
 * sets it when it does not yet). `vault`: the recovery vault this device would
 * deposit carries the key's private half, and its fingerprint counts it (so a
 * vault with the key is deposited anew). `refused`: ONLY with the key standing —
 * a throwaway identity made in memory posts an unvouched `/identity/link` under
 * this device's own anchor and is refused with `person_proof_required`; a
 * refusal writes nothing (no row, no hold). Without the key the account would
 * still be in the transition and the link would go through, so nothing is sent
 * then and the step fails. Nothing is stored.
 */
export default scenarioOf({
  id: 'connection.person-voucher',
  texts: {
    title: 'Weiteres Gerät nur mit Nachweis',
    steps: {
      key: 'Konto-Rettungsschlüssel steht beim Server',
      vault: 'Tresor trägt den Schlüssel',
      refused: 'Gerät ohne Nachweis wird abgewiesen',
    },
  },
  timeoutMs: 60_000,
  async run(ctx) {
    const self = loadIdentity();
    const eudiHash = getEudiHash();
    let keyStands = false;
    await ctx.step('key', async () => {
      if (!self || !eudiHash) throw new Error('dieses Gerät hat keine Identität oder keinen Konto-Anker');
      keyStands = await ensureAccountRecoveryKey();
      if (!keyStands) throw new Error('der Konto-Rettungsschlüssel steht nicht beim Server');
    });
    await ctx.step('vault', async () => {
      const vault = buildRecoveryVault();
      if (!vault) return; // no account secret here: this device deposits no vault
      const jwk = vault.account_recovery_jwk;
      if (!jwk?.d || jwk.kty !== 'EC' || jwk.crv !== 'P-256') throw new Error('der Tresor trägt keinen Konto-Rettungsschlüssel');
      const without: RecoveryVault = { ...vault };
      delete without.account_recovery_jwk;
      if ((await recoveryVaultFingerprint(vault)) === (await recoveryVaultFingerprint(without))) throw new Error('der Fingerabdruck des Tresors zählt den Schlüssel nicht');
    });
    await ctx.step('refused', async () => {
      if (!keyStands || !eudiHash) throw new Error('ohne gemeldeten Schlüssel wird nichts gesendet (der Link ginge im Übergang durch)');
      const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']) as CryptoKeyPair;
      const publicKeyJwk = await crypto.subtle.exportKey('jwk', pair.publicKey);
      const privateKeyJwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
      const deviceId = await deriveDeviceIdFromJwk(publicKeyJwk);
      const timestamp = new Date().toISOString();
      const signature = await signData({ keyType: 'jwk', privateKeyJwk }, deviceId + 'identity_link' + eudiHash + timestamp);
      const res = await fetch(apiUrl('/identity/link'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ eudi_hash: eudiHash, device_id: deviceId, public_key_jwk: publicKeyJwk, signature, timestamp, key_material: 'software' }),
        signal: ctx.signal,
      });
      const body = await res.json().catch(() => null) as { error?: string } | null;
      if (res.status !== 403 || body?.error !== 'person_proof_required') {
        throw new Error(`ein Gerät ohne Nachweis bekam ${res.status} ${body?.error ?? ''} statt 403 person_proof_required (Kennung ${deviceId})`);
      }
    });
  },
});
