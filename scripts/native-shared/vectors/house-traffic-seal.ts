/**
 * The house traffic writer's stand-in for `space-sync-crypto.ts` (4009c):
 * everything as it is, but the 1:1 seal of `encryptSpaceSync` — which needs a
 * live Olm/Signal session — is handed to the writer (`__houseTrafficSeal`),
 * which records what was sealed for whom and gives a fixed envelope. Only the
 * writer `house-traffic.ts` loads it (through a resolve hook); the app never.
 */
export * from '../../../src/app/lib/space-sync-crypto.ts';

export async function encryptSpaceSync(myDeviceId: string, targetUserId: string, payload: unknown): Promise<unknown> {
  const seal = (globalThis as { __houseTrafficSeal?: (my: string, to: string, p: unknown) => unknown }).__houseTrafficSeal;
  if (!seal) throw new Error('house-traffic-seal: no writer');
  return seal(myDeviceId, targetUserId, payload);
}
