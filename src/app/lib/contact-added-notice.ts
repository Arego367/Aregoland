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
 * before any await. Own devices and own identities never get a notice.
 *
 * 3347i: WHO announces is decided at the end, not at the start. The claim at
 * the start burned the notice for the session: a first copy that then failed
 * its key or binding check took it with it, and the valid copy behind it
 * stayed silent; a person removed and added again in the same session was
 * never announced again. Now {@link showContactAddedNotice} takes the mark —
 * after the contact is saved —, so copies that overlap the first one still
 * stay silent (the first to get through announces), a failed copy takes
 * nothing, and a person no longer in the list at a frame's start is new again.
 */

import i18n from "@/i18n/i18n";
import { loadContacts } from "@/app/auth/contacts";
import { findIdentityContact } from "@/app/lib/identities/identity-contacts";
import { isOwnIdentityDevice, ownIdentityForDevice } from "@/app/lib/identities/haus-identity";
import { getAccountRoster } from "@/app/lib/account-devices";
import { decideNotif } from "@/app/lib/notif-gate";
import { postAppNotification, appIsInForeground } from "@/app/lib/app-notification";
import { targetForChat, deliverNotificationTarget } from "@/app/lib/notification-target";
import type { AppToastInfo } from "@/app/lib/app-toast";

/** Adds announced in this session, by `<furtherId>|<deviceId>`. */
const announced = new Set<string>();
const keyOf = (deviceId: string, furtherId?: string | null): string => `${furtherId ?? ""}|${deviceId}`;

/** Is `deviceId` me — this device, a device of my account or one of my identities? */
export function isOwnContactPeer(deviceId: string): boolean {
  if (!deviceId) return true;
  if (ownIdentityForDevice(deviceId)) return true;
  if (isOwnIdentityDevice(deviceId)) return true;
  return getAccountRoster().some((d) => d?.deviceId === deviceId);
}

/**
 * Call synchronously when the add frame arrives, before any await. True = this
 * person is new to me right now, so this frame may announce the add once it
 * got through ({@link showContactAddedNotice} decides which copy). `furtherId`:
 * the own further identity the frame is for (3301).
 */
export function claimContactAddedNotice(deviceId: string, furtherId?: string | null): boolean {
  if (isOwnContactPeer(deviceId)) return false;
  const known = furtherId
    ? !!findIdentityContact(furtherId, deviceId)
    : loadContacts().some((c) => c.deviceId === deviceId);
  if (known) return false;
  // Not in the list now: an add announced earlier was undone since (removed,
  // or it never got stored) — this one is new again. An announcement is only
  // ever made after the contact is saved, so an overlapping copy of the SAME
  // add cannot get here after it.
  announced.delete(keyOf(deviceId, furtherId));
  return true;
}

/**
 * The notice itself: toast + system notification, gated by the contact switch
 * and quiet mode. Call only after the contact is saved, for a frame whose
 * claim was due; of overlapping copies the first one announces (3347i).
 */
export function showContactAddedNotice(
  deviceId: string,
  name: string,
  setToast: (toast: AppToastInfo | null) => void,
  opts: { systemNotification?: boolean; furtherId?: string | null } = {},
): void {
  const key = keyOf(deviceId, opts.furtherId);
  if (announced.has(key)) return;
  announced.add(key);
  const decision = decideNotif("contact", { senderDeviceId: deviceId });
  if (!decision.show) return;
  const text = i18n.t("contactRequest.nowContactToast", { name });
  setToast({
    text,
    type: "info",
    onClick: () => deliverNotificationTarget(targetForChat(deviceId)),
  });
  if (opts.systemNotification === false) return;
  // 2958me (Aras 955): whoever looks at the app has the toast; the system
  // notification is for the app in the background (or unfocused on a PC).
  if (appIsInForeground()) return;
  postAppNotification(i18n.t("contactRequest.nowContactTitle"), {
    body: text,
    icon: "/favicon.ico",
    tag: `aregoland-contact-${deviceId}`,
    silent: !decision.sound,
  }, targetForChat(deviceId));
}

/** Test seam: forget the session's announcements. */
export function resetContactAddedNoticeClaims(): void {
  announced.clear();
}
