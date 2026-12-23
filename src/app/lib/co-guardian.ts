/**
 * 6838 (cards 4.12, 11.14): is this sender the other guardian of a child of
 * mine? The child names its guardians in its own round (`family-round.ts`,
 * taken only from the child itself); the sender is one of them, or a PROVEN
 * further device of one (never a claimed one). Two guardians need not be
 * contacts of each other, yet the pocket money of their child travels between
 * them — the sender gate lets such a person's family packets through
 * (`rx_gate.rs`, `coMember`), and each packet's own check still decides.
 */
import { buildDeliveryIndex } from '@/app/lib/delivery-targets';
import { getFamilyRound } from '@/app/lib/family-round';
import { loadLinkedChildren } from '@/app/lib/guardian-children';

export function isCoGuardian(deviceId: string): boolean {
  if (!deviceId) return false;
  const guardians = new Set(loadLinkedChildren().flatMap((c) => getFamilyRound(c.childId)?.guardianIds ?? []));
  if (guardians.size === 0) return false;
  if (guardians.has(deviceId)) return true;
  const index = buildDeliveryIndex();
  return [...guardians].some((g) => index.sameAccount(g, deviceId));
}
