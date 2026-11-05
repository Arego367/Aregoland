// 3260: the rights of the house cloud from the role in the house (card 6.3
// phase-1 mapping, card 10.7), one place so the mapping is testable
// (tests/space-cloud-guest-read.spec.ts). Since 4015a the rule stands in the
// core (`core/src/cards/house/room_cloud.rs`):
//   * founder/admin → read + write + delete everything
//   * other roles (member, custom) → read + write
//     (own file deleted via canDeleteEntry in the tab)
//   * guest → read only (3248g: before, he saw nothing; the receiver gates let
//     him read). Reading is therefore NO right here — every role reads.
import { houseRoles, houseText } from "@/app/lib/core/house-core";

export interface HouseCloudRights {
  canWrite: boolean;
  canDelete: boolean;
  isFounder: boolean;
}

export function houseCloudRights(role: string): HouseCloudRights {
  return houseRoles<HouseCloudRights>("houseCloudRights", { role: houseText(role) });
}
