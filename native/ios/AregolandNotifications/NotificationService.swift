import UserNotifications

/// The iPhone's notification extension (cover sheet 3375ac). APNs brings every
/// visible wake-up with the one neutral line (`wakeup_text_generic`) and the
/// kind sealed in `s` (signaling-server/apns.js, 3407); here, on the device,
/// the kind is opened and the line put in the person's language — the texts the
/// page handed over (`set_notif_texts`). Quiet hours, the server's `quiet` and
/// the switches stay on the device too (NotifShared): what Android leaves
/// unshown (AregolandFcmService) is shown here without sound, and dropped
/// entirely once the app holds Apple's notification-filtering entitlement
/// (Info.plist `AregolandNotificationFiltering`). Calls do not come this way
/// (PushKit, 3375ad).
final class NotificationService: UNNotificationServiceExtension {
    private var contentHandler: ((UNNotificationContent) -> Void)?
    private var fallback: UNMutableNotificationContent?

    override func didReceive(_ request: UNNotificationRequest,
                             withContentHandler contentHandler: @escaping (UNNotificationContent) -> Void) {
        self.contentHandler = contentHandler
        guard let content = request.content.mutableCopy() as? UNMutableNotificationContent else {
            contentHandler(request.content)
            return
        }
        fallback = content
        let opened = (content.userInfo["s"] as? String).flatMap(NotifShared.openSeal)
        let kind = opened?.kind
        let test = opened?.test ?? false

        // 3495cd: a message/file wake-up naming only muted chats is not wanted.
        let mutedOnly = (kind == "message" || kind == "file")
            && NotifShared.isMutedOnly(nonce: content.userInfo["cn"] as? String, tags: content.userInfo["ct"] as? String)
        let wanted = NotifShared.pushEnabled && NotifShared.typeEnabled(kind) && !NotifShared.isQuietNow() && !mutedOnly
        if !wanted { // as Android: the test obeys the switches and quiet hours too
            if Bundle.main.object(forInfoDictionaryKey: "AregolandNotificationFiltering") as? Bool == true {
                NotifShared.saveExtDecision(kind: kind, opened: opened != nil, verdict: "dropped")
                contentHandler(UNNotificationContent()) // not shown at all
                return
            }
            content.sound = nil // shown, but silent, until the filtering entitlement is there
            NotifShared.saveExtDecision(kind: kind, opened: opened != nil, verdict: "silent")
        } else {
            if opened?.quiet == true || !NotifShared.soundsEnabled {
                content.sound = nil // 1763: enough sounds in this window — reported, but quietly
            }
            NotifShared.saveExtDecision(kind: kind, opened: opened != nil, verdict: "shown")
        }

        let line = NotifShared.line(for: kind)
        if test {
            content.title = NotifShared.text("wakeup_test_title")
            content.body = NotifShared.text("wakeup_test_body").replacingOccurrences(of: "%1$s", with: line)
        } else {
            content.title = ""
            content.body = line
        }
        contentHandler(content)
    }

    /// Out of time: the line as it came (the neutral one), never nothing.
    override func serviceExtensionTimeWillExpire() {
        NotifShared.saveExtDecision(kind: nil, opened: false, verdict: "timeout")
        if let contentHandler, let fallback { contentHandler(fallback) }
    }
}
