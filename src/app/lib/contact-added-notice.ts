/**
 * 3328 — „<Name> ist jetzt dein Kontakt": ONE notice per person.
 *
 * Before, three ways said „<Name> hat dich als Kontakt hinzugefügt": the
 * sym_pairing (a real add), the id handshake of a pair room (only a
 * connection — that one says nothing any more, see use-p2p-handlers) and the
 * family link (on every arrival). The repeat guard was the contact STATUS,
 * which is a per-device cache: every own device told it again, the second one
 * even when I had added the person myself, and the sender's resends (448bw,
 * up to five in 22 s plus the drain) raced past the check, which stood after
 * two awaits.
 *
 * The travelling mark is the contact entry itself (pot `contact`): a person
 * already in my list — on this device or arrived from another own device —
 * gets no notice. The check is synchronous and is taken at the frame's start,
 * before any await; {@link claimContactAddedNotice} also remembers the claim
 * for the session, so copies that arrive while the first is still being
 * processed stay silent. Own devices and own identities never get a notice.
 */

import i18n from "@/i18n/i18n";
import { loadContacts } from "@/app/auth/contacts";
import { findIdentityContact } from "@/app/lib/identities/identity-contacts";
import { isOwnIdentityDevice, ownIdentityForDevice } from "@/app/lib/identities/haus-identity";
import { getAccountRoster } from "@/app/lib/account-devices";
import { decideNotif } from "@/app/lib/notif-gate";
import { postAppNotification } from "@/app/lib/app-notification";
import { targetForChat, deliverNotificationTarget } from "@/app/lib/notification-target";
import type { AppToastInfo } from "@/app/lib/app-toast";

const claimed = new Set<string>();

/** Is `deviceId` me — this device, a device of my account or one of my identities? */
export function isOwnContactPeer(deviceId: string): boolean {
  if (!deviceId) return true;
  if (ownIdentityForDevice(deviceId)) return true;
  if (isOwnIdentityDevice(deviceId)) return true;
  return getAccountRoster().some((d) => d?.deviceId === deviceId);
}

/**
 * Call synchronously when the add frame arrives, before any await. True = this
 * person is new to me and nobody claimed the notice yet; the claim holds for
 * the session. `furtherId`: the own further identity the frame is for (3301).
 */
export function claimContactAddedNotice(deviceId: string, furtherId?: string | null): boolean {
  if (isOwnContactPeer(deviceId)) return false;
  const key = `${furtherId ?? ""}|${deviceId}`;
  if (claimed.has(key)) return false;
  const known = furtherId
    ? !!findIdentityContact(furtherId, deviceId)
    : loadContacts().some((c) => c.deviceId === deviceId);
  claimed.add(key);
  return !known;
}

/** The notice itself: toast + system notification, gated by the contact switch and quiet mode. */
export function showContactAddedNotice(
  deviceId: string,
  name: string,
  setToast: (toast: AppToastInfo | null) => void,
  opts: { systemNotification?: boolean } = {},
): void {
  const decision = decideNotif("contact", { senderDeviceId: deviceId });
  if (!decision.show) return;
  const text = i18n.t("contactRequest.nowContactToast", { name });
  setToast({
    text,
    type: "info",
    onClick: () => deliverNotificationTarget(targetForChat(deviceId)),
  });
  if (opts.systemNotification === false) return;
  postAppNotification(i18n.t("contactRequest.nowContactTitle"), {
    body: text,
    icon: "/favicon.ico",
    tag: `aregoland-contact-${deviceId}`,
    silent: !decision.sound,
  }, targetForChat(deviceId));
}

/** Test seam: forget the session's claims. */
export function resetContactAddedNoticeClaims(): void {
  claimed.clear();
}
