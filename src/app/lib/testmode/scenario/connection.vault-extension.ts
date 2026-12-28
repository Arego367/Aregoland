import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { apiUrl } from '@/app/lib/server-base';
import { getTestBridge } from '@/app/lib/testmode/app-bridge';
import { isAccountUnverified } from '@/app/lib/child-lock';
import { deriveDeviceIdFromJwk, signData } from '@/app/auth/crypto';
import { linkVaultDevice, unlinkVaultDevice } from '@/app/lib/passwords/vault-device-api';
import { askUntilAnswered } from '@/app/lib/account-truth';
import { httpProbe } from '@/app/lib/testmode/virtual-accounts';
import { VIRTUAL_SERVER } from '@/app/lib/testmode/scenario-shared';

/**
 * 3724 (card 13.9): the browser extension's way through the server, played by
 * this device — a test device runs no extension. A fresh key as the extension
 * makes it (`deriveDeviceIdFromJwk`), registered by this device as „Gerät
 * verbinden" does (`/identity/link-vault`); then the extension's own signed
 * question for its peers (`/identity/vault-peers`, `engine.ts`) must name this
 * device; removed again, the same question must say `not_a_vault_device` —
 * the only answer the extension takes as „removed". A level-0 account holds
 * no extension: nothing to check there.
 *
 * 3798: each call is answered in a tenth of a second; one that hangs names
 * itself after {@link VAULT_CALL_WAIT_MS} instead of running into the
 * scenario's bare time limit, with what plain HTTP reached meanwhile (4203).
 */
const VAULT_CALL_WAIT_MS = 20_000;

function vaultCallWithin<T>(what: string, call: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    call,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        void httpProbe(VIRTUAL_SERVER, 3_000).then((probe) => reject(new Error(`${what} blieb ohne Antwort (${VAULT_CALL_WAIT_MS / 1000} s gewartet); ${probe}`)));
      }, VAULT_CALL_WAIT_MS);
    }),
  ]).finally(() => clearTimeout(timer));
}

export default scenarioOf({
  id: 'connection.vault-extension',
  texts: {
    title: 'Browser-Erweiterung über den Server',
    steps: {
      key: 'Schlüssel wie die Erweiterung anlegen',
      link: 'Erweiterung verbinden',
      peers: 'Erweiterung findet dieses Gerät',
      unlink: 'Erweiterung entfernen',
      removed: 'Erweiterung erfährt das Entfernen',
    },
  },
  timeoutMs: 60_000,
  async run(ctx) {
    if (isAccountUnverified()) return;
    const { identity } = getTestBridge();
    const ext = await ctx.step('key', async () => {
      const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
      const full = await crypto.subtle.exportKey('jwk', pair.publicKey);
      const publicKeyJwk: JsonWebKey = { kty: full.kty, crv: full.crv, x: full.x, y: full.y };
      const privateKeyJwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
      return { deviceId: await deriveDeviceIdFromJwk(publicKeyJwk), publicKeyJwk, privateKeyJwk };
    });
    // 3873: a short network gap („Load failed" on the Mac, 247 ms after a
    // green link) is no finding about the extension — the question is a read
    // and is asked again after a pause, signed afresh, as /code and the
    // live-root reads do (3632, 3834). An HTTP answer of any status counts at once.
    const askPeers = async (): Promise<{ status: number; peers: string[] | null; error: unknown }> => {
      const res = await askUntilAnswered(async () => {
        const timestamp = String(Date.now());
        const signature = await signData({ privateKeyJwk: ext.privateKeyJwk }, ext.deviceId + 'vault_peers' + timestamp);
        return fetch(apiUrl('/identity/vault-peers'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ device_id: ext.deviceId, public_key_jwk: ext.publicKeyJwk, timestamp, signature }),
          signal: ctx.signal,
        }).catch((e: unknown) => {
          if (ctx.signal.aborted || !(e instanceof TypeError)) throw e;
          return null;
        });
      }, [1500, 4000]);
      if (!res) throw new Error('/identity/vault-peers: no answer (network)');
      const body = (await res.json().catch(() => null)) as { peers?: unknown; error?: unknown } | null;
      return { status: res.status, peers: Array.isArray(body?.peers) ? body.peers.filter((p): p is string => typeof p === 'string') : null, error: body?.error };
    };
    let linked = false;
    try {
      await ctx.step('link', async () => {
        // Set before the call: one that ran past the wait may still land, and the
        // test extension must not stay in the account's list.
        linked = true;
        await vaultCallWithin('„Gerät verbinden" (link-vault)', linkVaultDevice({ deviceId: ext.deviceId, publicKeyJwk: ext.publicKeyJwk, deviceName: 'Testlauf-Erweiterung' }));
      });
      await ctx.step('peers', async () => {
        const r = await vaultCallWithin('die Frage der Erweiterung (vault-peers)', askPeers());
        if (r.status !== 200 || !r.peers) throw new Error(`HTTP ${r.status}${r.error ? ` ${String(r.error)}` : ''}`);
        if (!r.peers.includes(identity.deviceId)) throw new Error(`dieses Gerät fehlt unter den ${r.peers.length} Geräten der Erweiterung`);
      });
      await ctx.step('unlink', async () => {
        await vaultCallWithin('das Entfernen (unlink-vault)', unlinkVaultDevice(ext.deviceId));
        linked = false;
      });
      await ctx.step('removed', async () => {
        const r = await vaultCallWithin('die Frage der Erweiterung (vault-peers)', askPeers());
        if (r.status !== 404 || r.error !== 'not_a_vault_device') {
          throw new Error(`die Erweiterung erfährt nicht, dass sie entfernt ist (HTTP ${r.status}${r.error ? ` ${String(r.error)}` : ''})`);
        }
      });
    } finally {
      // 4203: the clean-up goes out without holding the verdict — awaited, a
      // removal hanging on a dead line held a red step's own sentence back
      // until the scenario's bare time limit („timed out after 60000 ms").
      if (linked) void unlinkVaultDevice(ext.deviceId).catch(() => {});
    }
  },
});
