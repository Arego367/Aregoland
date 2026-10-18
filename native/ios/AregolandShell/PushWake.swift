#if os(iOS)
import Foundation
import UIKit
import UserNotifications

/// The wake-up channel of the iPhone app (cover sheet 3375ab), the counterpart
/// of FCM in the Android shell: APNs straight from our server
/// (signaling-server/apns.js), no Firebase. The shell asks for permission to
/// show notifications once at the first start (as the Android shell asks
/// POST_NOTIFICATIONS), registers with APNs, keeps the device token and hands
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
}

/// The app's delegate on iPhone/iPad: the permission question and the APNs
/// registration at start, the token's way in.
final class ShellAppDelegate: NSObject, UIApplicationDelegate, UNUserNotificationCenterDelegate {
    func application(_ application: UIApplication,
                     didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
        let center = UNUserNotificationCenter.current()
        center.delegate = self
        center.requestAuthorization(options: [.alert, .sound, .badge]) { granted, _ in
            print("push: notifications \(granted ? "allowed" : "not allowed")")
        }
        application.registerForRemoteNotifications()
        print("push: APNs registration asked")
        VoipCalls.shared.start() // calls through PushKit + CallKit (3375cm)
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
    func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification,
                                withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void) {
        completionHandler([])
    }
}
#endif
