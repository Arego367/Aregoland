import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { apiUrl } from '@/app/lib/server-base';
import { getNestByteTransport } from '@/app/lib/nest/nest-byte-transport';
import { deriveDeviceIdFromJwk, signData } from '@/app/auth/crypto';
import { getDeviceTrust } from '@/app/auth/device-trust';
import { checkLockButton } from '@/app/lib/testmode/lock-button-check';
import { lockFilingOf, reportDeviceRevoked } from '@/app/auth/device-revocation';
import { lockForNote, signOffDevice } from '@/app/lib/device-removal';
import { dismissRemovedDeviceNote, getRemovedDeviceNotes, noteDeviceRemoved, removedNoteLockKey, storeOpenLocks } from '@/app/lib/removed-devices';
import { getEudiHash, loadIdentity, readOwnClusterDevices, requiresTouchToSign, signStorageVoucher } from '@/app/auth/identity';
import { sameDeviceId } from '@/app/lib/nest/nest-card';

/**
 * 6931 (cards 10.66, 2.7.11): a Nest leaves the account without a lock, and no
 * notice claims a missing one. A throwaway Nest made in memory is linked under
 * this account and taken out again by the removal's own step (`signOffDevice`)
 * — the account's secret is not rotated, the rig's devices stay as they are.
 *  - `link`: the server lists it as a storage device of the account;
 *  - `remove`: it is out of the list, and no lock was asked for;
 *  - `refused`: the server takes no lock for a removed Nest (`foreign`) — the
 *    answer every Nest removal got before and showed as a lost connection;
 *  - `note`: a note of before 6931 („lock missing") is put right by the filing
 *    of the open locks and carries the sentence for a device without a lock;
 *  - `reasons`: only an answer that says „not now" counts as `offline`;
 *  - `button` (6931e): „Sperre nachholen" on a made-up fingerprint device, with
 *    each of the five answers (`lock-button-check.ts`).
 */
export default scenarioOf({
  id: 'connection.nest-removal',
  texts: {
    title: 'Nest entfernen',
    steps: {
      reasons: 'Nur eine fehlende Verbindung gilt als fehlende Verbindung',
      button: 'Fingerabdruck-Gerät: „Sperre nachholen“ mit jeder Antwort',
      link: 'Probe-Nest steht in der Geräte-Liste',
      remove: 'Es ist entfernt, ohne dass eine Sperre verlangt wird',
      refused: 'Der Server nimmt für ein entferntes Nest keine Sperre an',
      note: 'Der Hinweis vermisst keine Sperre',
    },
  },
  timeoutMs: 60_000,
  async run(ctx) {
    await ctx.step('reasons', async () => {
      const cases: [number, string | null, string][] = [
        [200, null, 'stored'], [503, null, 'offline'], [429, null, 'offline'],
        [403, 'not_same_account', 'foreign'], [403, 'device_not_verified', 'refused'], [400, 'timestamp_expired', 'refused'],
      ];
      for (const [status, error, want] of cases) {
        const got = await lockFilingOf(new Response(JSON.stringify(error ? { error } : {}), { status }));
        if (got !== want) throw new Error(`Antwort ${status} ${error ?? ''} gilt als ${got} statt ${want}`);
      }
    });
    const me = loadIdentity();
    const eudiHash = getEudiHash();
    await ctx.step('button', () => checkLockButton(ctx.signal));
    const rest = ['link', 'remove', 'refused', 'note'];
    const cannot = !me || !eudiHash ? 'no account anchor on this device'
      : requiresTouchToSign(me) ? 'this device signs only with a touch'
        : !getDeviceTrust() ? 'this device is not confirmed' : null;
    if (cannot || !me || !eudiHash) { for (const name of rest) ctx.skip(name, cannot ?? ''); return; }
    const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']) as CryptoKeyPair;
    const publicKeyJwk = await crypto.subtle.exportKey('jwk', pair.publicKey);
    const privateKeyJwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
    const nestId = await deriveDeviceIdFromJwk(publicKeyJwk);
    const post = (path: string, body: unknown, signal?: AbortSignal) => fetch(apiUrl(path), {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal,
    });
    const listed = async () => {
      const snap = await readOwnClusterDevices();
      if (snap.self !== 'listed') throw new Error(`Geräte-Liste nicht lesbar (${snap.self})`);
      return snap.devices.find((d) => sameDeviceId(d.deviceId, nestId));
    };
    let linked = false;
    try {
      await ctx.step('link', async () => {
        const timestamp = new Date().toISOString();
        const signature = await signData({ keyType: 'jwk', privateKeyJwk }, nestId + 'identity_link' + eudiHash + timestamp);
        const storage_proof = await signStorageVoucher(me, nestId, eudiHash);
        linked = true;
        const res = await post('/identity/link', {
          eudi_hash: eudiHash, device_id: nestId, key_material: 'software', public_key_jwk: publicKeyJwk,
          signature, timestamp, role: 'storage', storage_proof,
        }, ctx.signal);
        if (!res.ok) throw new Error(`das Probe-Nest ließ sich nicht verbinden (${res.status} ${(await res.text()).slice(0, 80)})`);
        if (!(await listed())?.isStorageDevice) throw new Error('das Probe-Nest steht nicht als Nest in der Geräte-Liste');
      });
      await ctx.step('remove', async () => {
        const { lock, remaining } = await signOffDevice({ deviceId: nestId, storage: true });
        linked = false;
        if (lock !== 'none') throw new Error(`für das Nest wurde eine Sperre verlangt (${lock})`);
        if (remaining.some((d) => sameDeviceId(d.deviceId, nestId)) || await listed()) throw new Error('das Nest steht nach dem Entfernen noch in der Geräte-Liste');
        if (removedNoteLockKey({ lockSignalSent: lockForNote(lock) }, null) !== 'settings.deviceRemovedNoteNoLock') throw new Error('der Hinweis verspricht oder vermisst eine Sperre');
      });
      await ctx.step('refused', async () => {
        const filed = await reportDeviceRevoked(nestId);
        if (filed !== 'foreign') throw new Error(`der Server antwortet auf die Sperre eines entfernten Nests mit ${filed} statt foreign`);
      });
      await ctx.step('note', async () => {
        try {
          noteDeviceRemoved(nestId, '[Testlauf] Nest', false);
          await storeOpenLocks({ force: true });
          const note = getRemovedDeviceNotes().find((n) => n.id === nestId);
          if (!note) throw new Error('der Hinweis zum entfernten Nest fehlt');
          if (note.lockSignalSent !== undefined) throw new Error('der Hinweis meldet weiter eine fehlende Sperre');
        } finally {
          dismissRemovedDeviceNote(nestId);
        }
      });
    } finally {
      if (linked) {
        // The removal did not get there: the probe leaves by itself.
        const timestamp = new Date().toISOString();
        const signature = await signData({ keyType: 'jwk', privateKeyJwk }, nestId + 'identity_unlink' + eudiHash + nestId + timestamp);
        await post('/identity/unlink', { eudi_hash: eudiHash, device_id: nestId, target_device_id: nestId, signature, timestamp, public_key_jwk: publicKeyJwk }).catch(() => null);
      }
      getNestByteTransport().forgetStandIn(nestId);
    }
  },
});
