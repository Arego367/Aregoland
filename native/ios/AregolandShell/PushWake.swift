#if os(iOS)
import Foundation
import UIKit
import UserNotifications

/// The wake-up channel of the iPhone app (cover sheet 3375ab), the counterpart
/// of FCM in the Android shell: APNs straight from our server
/// (signaling-server/apns.js), no Firebase. The shell registers with APNs at
/// start (no dialog: the token comes without the permission), keeps the device
/// token and hands
/// it to the page — `get_fcm_token` answers it (the command keeps Tauri's name),
/// the `fcmTokenChanged` event brings a new one — and the page registers it with
/// provider `apns` or `apns-dev`, whichever host this build's entitlement names.
///
/// Wake-ups stay content-free (350a, 3407): the kind travels sealed under the
/// install's wake key, made here once (32 random bytes, base64url) and handed
/// over with the token (`get_push_wake_key`).
enum PushWake {
    private static let tokenKey = "push.apnsToken"

    /// `apns-dev` for a development-signed build, `apns` for TestFlight and the
    /// store — read from the entitlement's value the build put into Info.plist.
    static var provider: String {
        Bundle.main.object(forInfoDictionaryKey: "AregolandApsEnvironment") as? String == "production" ? "apns" : "apns-dev"
    }

    static var token: String { UserDefaults.standard.string(forKey: tokenKey) ?? "" }

    static func tokenArrived(_ data: Data) {
        let hex = data.map { String(format: "%02x", $0) }.joined()
        guard hex != token else { return }
        UserDefaults.standard.set(hex, forKey: tokenKey)
        ShellEvents.shared.trigger("fcmTokenChanged", ["token": hex])
    }

    /// 3407's key, kept in the shared keychain group so the notification extension can open
    /// the sealed kind (NotifShared, 3375ac).
    static var wakeKey: String { NotifShared.wakeKey }

    /// 3412d: the system dialog only when the page asks — a notification
    /// feature is used for the first time or the push switch is turned on
    /// (`request_notification_permission`, notif-permission-ask.ts), never at
    /// start, so never before the privacy consent and never unprompted on a
    /// child account (card 3 §3.1). Asks only while unanswered; a yes or no
    /// stands and is just reported.
    static func requestPermission() async -> Bool {
        let center = UNUserNotificationCenter.current()
        let settings = await center.notificationSettings()
        switch settings.authorizationStatus {
        case .notDetermined:
            let granted = (try? await center.requestAuthorization(options: [.alert, .sound, .badge])) ?? false
            print("push: notifications \(granted ? "allowed" : "not allowed")")
            return granted
        case .denied:
            return false
        default:
            return true // authorized, provisional, ephemeral
        }
    }

    /// 3547: the permission as the settings notice shows it — "granted",
    /// "default" (never asked) or "denied" (refused: only the settings help).
    /// Only looks, never asks.
    static func permissionState() async -> String {
        switch await UNUserNotificationCenter.current().notificationSettings().authorizationStatus {
        case .notDetermined: return "default"
        case .denied: return "denied"
        default: return "granted"
        }
    }

    /// 3547: this app's notification page in the iPhone's settings — the way
    /// back after a refusal (the system dialog does not come again).
    @MainActor static func openSettings() {
        let page: String
        if #available(iOS 16.0, *) { page = UIApplication.openNotificationSettingsURLString } else { page = UIApplication.openSettingsURLString }
        if let url = URL(string: page) { UIApplication.shared.open(url) }
    }
}

/// The app's delegate on iPhone/iPad: the APNs and PushKit registration at
/// start, the token's way in. No permission question here (3412d): neither
/// registration needs it — the APNs token comes without it, and PushKit calls
/// are shown by CallKit, not as notifications — so incoming calls work before
/// the page ever asked.
final class ShellAppDelegate: NSObject, UIApplicationDelegate, UNUserNotificationCenterDelegate {
    func application(_ application: UIApplication,
                     didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
        let center = UNUserNotificationCenter.current()
        center.delegate = self
        application.registerForRemoteNotifications()
        print("push: APNs registration asked")
        VoipCalls.shared.start() // calls through PushKit + CallKit (3375cm)
        // 3489fw/3435am: a test device stays awake — set on every activation,
        // not once: iOS drops the idle-timer switch while the app is away, and
        // the iPhone locked again after 3435aj set it only at start. Only the
        // test app (3653d); the store app leaves the person's setting alone.
        #if TEST_APP
        TestApp.Diagnostics.shared.start() // 3653aa: MetricKit's crash and hang reports
        TestApp.applyScreenStaysOn()
        NotificationCenter.default.addObserver(forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main) { _ in
            TestApp.applyScreenStaysOn()
        }
        #endif
        return true
    }

    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
        print("push: APNs token arrived") // never the token itself
        PushWake.tokenArrived(deviceToken)
    }

    func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) {
        print("push: APNs registration failed: \(error.localizedDescription)")
    }

    /// While the app is in front nothing is shown — the page has the news
    /// already, as on Android (AregolandFcmService: only when not visible).
    /// 3489: but the wake-up itself goes into the page, as Android's `pushWakeup`
    /// does — without it the notification self-test (test-notification.ts,
    /// scenario connection.wake-self) never heard its wake-up come back here.
    /// The same fields as the FCM data: `_t`, the opened kind, `test` as '1'.
    func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification,
                                withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void) {
        let info = notification.request.content.userInfo
        if info["_t"] as? String == "wakeup" {
            var payload: [String: Any] = ["_t": "wakeup"]
            if let opened = (info["s"] as? String).flatMap(NotifShared.openSeal) {
                if let kind = opened.kind { payload["kind"] = kind }
                if opened.test { payload["test"] = "1" }
                if opened.quiet { payload["quiet"] = "1" }
            }
            ShellEvents.shared.trigger("pushWakeup", payload)
        }
        completionHandler([])
    }
}
#endif
