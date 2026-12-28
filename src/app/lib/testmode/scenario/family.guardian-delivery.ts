import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { appCoreStarted, CoreCard, queryCard } from '@/app/lib/core/app-core';
import { devicesAwaitingResend } from '@/app/lib/child-settings-resend';

/**
 * 4150c (card 2 2.10 „Core module", 2.5.20): a guardian's setting to every
 * device of the child runs in the core's start module (part
 * `guardianDelivery`) — the refusals that end a delivery for good against the
 * ones that heal, the one time of a sending (a broken one becomes now), the
 * server request and the held package each device gets with its signature,
 * time and head, and a device nobody marked does not wait. The core is only
 * asked: nothing is sealed or sent, no mark is written.
 */
export default scenarioOf({
  id: 'family.guardian-delivery',
  texts: {
    title: 'Verwalter-Einstellung an die Kind-Geräte',
    steps: {
      refusals: 'Endgültige Ablehnungen beenden die Zustellung, vorübergehende nicht',
      stamp: 'Eine Sendung hat einen Zeitpunkt, ein kaputter wird zu jetzt',
      forms: 'Anfrage und gehaltenes Paket tragen Unterschrift, Zeit und Stufe',
      waiting: 'Ein nicht vorgemerktes Gerät wartet nicht auf Nachlieferung',
    },
  },
  timeoutMs: 15_000,
  async run(ctx) {
    if (!appCoreStarted()) throw new Error('the start module of the core is not running');
    const ask = <T,>(question: Record<string, unknown>): T => queryCard<T>(CoreCard.Account, { guardianDelivery: question });
    await ctx.step('refusals', async () => {
      for (const code of ['child_not_found', 'not_guardian', 'invalid_signature', 'guardian_not_confirmed']) {
        if (ask<boolean>({ q: 'finalRefusal', code }) !== true) throw new Error(`${code} does not end the delivery`);
      }
      for (const code of ['slow_down', 'server_error', '']) {
        if (ask<boolean>({ q: 'finalRefusal', code }) !== false) throw new Error(`${JSON.stringify(code)} ends the delivery though it heals`);
      }
    });
    await ctx.step('stamp', async () => {
      const at = '2026-11-02T08:00:00.000Z';
      if (ask<string>({ q: 'stamp', at }) !== at) throw new Error('the set time of the guardian was not kept');
      const before = Date.now();
      const now = Date.parse(ask<string>({ q: 'stamp', at: 'gestern' }));
      if (Number.isNaN(now) || Math.abs(now - before) > 60_000) throw new Error('a broken time did not become now');
    });
    await ctx.step('forms', async () => {
      const devices = ['testlauf-kind-a', 'testlauf-kind-b'];
      const f = ask<{ body: string; frame: string }>({
        q: 'forms', guardianId: 'testlauf-verwalter', childId: devices[1], kategorie: 'fsk', aktion: 'update',
        payloadEncrypted: 'testlauf-verschlossen', signature: 'testlauf-unterschrift', timestamp: '2026-11-02T08:00:00.000Z',
        extra: { fsk_level: 6 }, format: 1, headSignature: 'testlauf-kopf', devices,
      });
      const body = JSON.parse(f.body) as Record<string, unknown>;
      const frame = JSON.parse(f.frame) as Record<string, unknown>;
      if (body.child_id !== devices[1] || body.fsk_level !== 6 || body.signature !== 'testlauf-unterschrift') throw new Error(`the server request reads ${f.body}`);
      if (frame.type !== 'child_settings_update' || frame.fsk_level !== 6 || frame.head_signature !== 'testlauf-kopf'
        || JSON.stringify(frame.head_devices) !== JSON.stringify(devices)) throw new Error(`the held package reads ${f.frame}`);
    });
    await ctx.step('waiting', async () => {
      const waiting = devicesAwaitingResend(['testlauf-kind-ungemerkt']);
      if (waiting.has('testlauf-kind-ungemerkt')) throw new Error('a device nobody marked waits for a re-delivery');
    });
  },
});
