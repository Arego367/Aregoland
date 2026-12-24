import i18n from "@/i18n/i18n";
import { resolvePeerLabel } from "@/app/lib/app-helpers";

/**
 * 6660w (rules 279/280, cards 4.29/4.30): the sentence after a contact request
 * the receiver's switch refused. The same at every age; it names neither
 * parents nor a level. `house` = asked out of a house, else by recommendation
 * or contact link.
 */
export function requestRefusalText(targetDeviceId: string, displayName: string | null | undefined, house: boolean): string {
  return i18n.t(house ? "contactRequest.refusedHouse" : "contactRequest.refusedLink", { name: resolvePeerLabel(targetDeviceId, displayName ?? undefined) });
}
