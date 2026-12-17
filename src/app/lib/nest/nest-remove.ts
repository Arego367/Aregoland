/**
 * 6280d (Aras Q1666/Q1667): „Gerät entfernen" on the own Nest's page — the
 * Nest leaves the account the same way any other device does (card 10.27):
 * the ONE removal way (`device-removal.ts`: unlink, revocation flag, shared
 * device list, account-secret rotation for the devices that stay). Then its
 * addresses leave the Nest list (which travels to the own devices, so its row
 * goes on all of them), and the new secret goes to the account's other
 * Nests, as the device list does after removing a device (2949f).
 *
 * The two confirmations and the touch prompt stay with the page.
 */
import { removeOtherDevices } from "@/app/lib/device-removal";
import { getNestByteTransport } from "@/app/lib/nest/nest-byte-transport";
import { sameDeviceId } from "@/app/lib/nest/nest-card";
import { handOverSecretToNests } from "@/app/lib/nest/nest-secret-handover";
import { logDiag, shortId as diagShortId } from "@/app/lib/diagnostics";

export type NestRemoval =
  /** Nothing removed: the server refused or was not reached. */
  | { kind: "failed" }
  /** Nothing removed: a house seat could not move (`device-removal.ts`). */
  | { kind: "houses"; houses: string[] }
  | {
      kind: "done";
      /** Every revocation flag got through. */
      flagsOk: boolean;
      /** The rotation reached a key change (the cert prompt follows on touch devices). */
      keyRotated: boolean;
      /** Other own Nests that did not take the new secret. */
      nestsOpen: number;
    };

export async function removeOwnNest(nestId: string, label: string): Promise<NestRemoval> {
  let out;
  try {
    out = await removeOtherDevices([{ deviceId: nestId, label }]);
  } catch {
    logDiag("sync", "nest removal failed", `peer=${diagShortId(nestId)}`);
    return { kind: "failed" };
  }
  if (out.kind !== "done") return { kind: "houses", houses: out.houses };
  if (!out.removed.length) return { kind: "failed" };
  const t = getNestByteTransport();
  const rest = t.getStoredEndpoints().filter((e) => !(e.deviceId && sameDeviceId(e.deviceId, nestId)));
  t.setEndpoints(rest);
  t.forgetStandIn(nestId);
  const urls = t.getShownEndpoints().map((e) => e.url);
  const results = urls.length ? await handOverSecretToNests(urls) : [];
  const nestsOpen = results.filter((r) => r !== "handed" && r !== "current" && r !== "nothing").length;
  logDiag("sync", "nest removed", `peer=${diagShortId(nestId)} rotated=${out.keyRotated} open=${nestsOpen}`);
  return { kind: "done", flagsOk: out.flagsOk, keyRotated: out.keyRotated, nestsOpen };
}
