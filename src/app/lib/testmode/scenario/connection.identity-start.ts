import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { electMainDeviceId, getVerwalter, hasConfirmedVerwalter, isVerwalterConfirmedByServer, loadIdentity, ownDeviceOrder, type LinkedDevice } from '@/app/auth/identity';

/**
 * 3824k: card 2's identity on this device's core — the START module (card
 * 0.134.5; the identity is read at boot and by the first screen, 3824). The
 * stored record is read through the core twice and must be the same text, with
 * a device id of the known shapes and never that id as its name (961); the
 * guardian fields read as a list of ids, and a guardian confirmed in the strict
 * reading (an explicit server yes) is confirmed in the shown one too;
 * the main-device election picks the oldest person device of a made-up list
 * (deviceId breaks a tie, a separated or storage device never counts) and its
 * order follows the same rule. Read only: nothing is written, nothing is sent.
 */
const DEVICE_ID = /^(?:[0-9a-f]{12}|[0-9a-f]{24}|AC-[0-9a-f]{2,4}(?:-[0-9a-f]{2,4})+)$/i;

export default scenarioOf({
  id: 'connection.identity-start',
  texts: {
    title: 'Identität liest sich aus dem Startmodul',
    steps: {
      read: 'Eigene Identität zweimal gleich lesen, Kennung nicht als Name',
      guardians: 'Verwalter als Liste von Kennungen lesen',
      main: 'Hauptgerät aus einer Probeliste wählen und ordnen',
    },
  },
  timeoutMs: 20_000,
  async run(ctx) {
    await ctx.step('read', async () => {
      const id = loadIdentity();
      if (!id) throw new Error('auf diesem Gerät steht keine Identität');
      if (!DEVICE_ID.test(id.deviceId.trim())) throw new Error(`die Geräte-Kennung „${id.deviceId}“ hat keine bekannte Form`);
      if (id.displayName && id.displayName.trim() === id.deviceId.trim()) throw new Error('die Geräte-Kennung steht als Name in der Identität');
      if (typeof id.isMainDevice !== 'boolean') throw new Error('die Identität sagt nicht, ob dies das Hauptgerät ist');
      if (JSON.stringify(loadIdentity()) !== JSON.stringify(id)) throw new Error('die Identität liest sich beim zweiten Mal anders');
    });
    await ctx.step('guardians', async () => {
      const ids = getVerwalter();
      if (!Array.isArray(ids) || ids.some((x) => typeof x !== 'string' || !x)) throw new Error('die Verwalter lesen sich nicht als Liste von Kennungen');
      const lenient = hasConfirmedVerwalter();
      const strict = isVerwalterConfirmedByServer();
      if (typeof lenient !== 'boolean' || typeof strict !== 'boolean') throw new Error('die Bestätigung des Verwalters liest sich nicht als ja oder nein');
      // The strict reading counts only an explicit yes; the shown one also a missing field (1346, 1730u).
      if (strict && !lenient) throw new Error('streng bestätigt, in der Anzeige aber unbestätigt');
    });
    await ctx.step('main', async () => {
      const dev = (deviceId: string, createdAt: string, extra: Partial<LinkedDevice> = {}): LinkedDevice => ({
        deviceId, isSeparated: false, createdAt, lastSeenAt: createdAt, online: false, hasAttestation: false, ...extra,
      });
      const devices = [
        dev('b00000000000000000000002', '2026-01-02T08:00:00.000Z'),
        dev('a00000000000000000000009', '2026-01-01T08:00:00.000Z', { isSeparated: true }),
        dev('c00000000000000000000003', '2026-01-03T08:00:00.000Z'),
        dev('900000000000000000000001', '2025-12-01T08:00:00.000Z', { isStorageDevice: true }),
        dev('a00000000000000000000001', '2026-01-02T08:00:00.000Z'),
      ];
      const elected = electMainDeviceId(devices);
      if (elected !== 'a00000000000000000000001') throw new Error(`die Wahl fiel auf ${elected ?? 'keines'} statt auf das älteste Personen-Gerät`);
      const order = ownDeviceOrder(devices).join(' ');
      const want = 'a00000000000000000000001 b00000000000000000000002 c00000000000000000000003';
      if (order !== want) throw new Error(`die Reihenfolge ist „${order}“ statt „${want}“`);
      if (electMainDeviceId([]) !== null) throw new Error('aus einer leeren Liste wurde ein Hauptgerät gewählt');
    });
  },
});
