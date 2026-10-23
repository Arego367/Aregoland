# Apple shell — one app for iPhone, iPad and Mac (cover sheets 2711, 3375)

The same embedded web bundle as every shell, in a `WKWebView`; the seam from
`native/shared/ipc-shim.js`, the contract in `0 App Module.md` 0.91. Everything
Apple, no Tauri (Aras, 3375f). Updates only through the App Store.

Built only on the Mac at Aras' through the device jobs (`devices/`, run with
`kz-device mac start <work folder> <job>`), never by hand and never on a
simulator:

| Job | What it does |
| --- | --- |
| `ios-device` | builds, signs for development, installs on the iPhone at the Mac, launch check + screenshot; `ios-device probe` measures inside the page instead (below) |
| `mac-build` | the same for the Mac itself, as UI tests: launch check and page probe; `mac-build drive` runs the account flow instead |
| `apple-pair` | the Mac app makes an account, the iPhone app joins it as a second device (both driven, see below) |
| `ios-upload` / `mac-upload` | archive, store signing, upload to App Store Connect |
| `mac-direct` | Developer ID signed, notarized `.dmg` for our own download |
| `asc-builds` | what App Store Connect made of the uploads |
| `mac-devid-csr` | once: the certificate request for the Developer ID certificate |

The Xcode project is generated in the job from `project.yml` (XcodeGen); the
icon set from `desktop/src-tauri/icons/icon.png`; the web bundle, the shim and
the CSP are put into the app by `scripts/embed-web-bundle.sh`. Signing goes
only through the App Store Connect API key named in the Mac's `$KZ_CONFIG`.
Minimum: iOS 16, macOS 13.

**The page probe** (3375t): a Debug build started with `-KZProbe` measures
inside the running page what no one can check by hand on the devices —
a secure context with WebCrypto (ECDH, AES-GCM, Ed25519) under
`aregoland://app.localhost`, and the CSP holding on the custom scheme (an
inline script must not run) — and prints one `KZPROBE {…}` line
(`AregolandShell/DebugProbe.swift`). On the Mac the UI test `ProbeTests`
reads and checks it; on the iPhone the job reads the app's console, because
the iPhone's UI-test automation mode does not come up over ssh. Release
builds do not contain the probe.

**The page driver** (3375cc): a Debug build started with
`-KZFresh YES -KZDrive <scenario>` starts as a new device (in-memory website
data, no app store folder) and walks the scenario inside the page — steps found
by their visible German text, each printed as `KZSTEP <n> ok|skipped|missing`,
the end as `KZDRIVE ok|fail …`, also laid over the page
(`AregolandShell/DebugDriver.swift`). Scenarios: `account` (a new account to
the start page), `pairhost` and `pairjoin` (the two sides of pairing; values
the other side shows come in through the job). Run by `ios-device drive
[account]`, `mac-build drive` (UI test `DriveTests`) and `apple-pair`. Every
flag carries a value: on the Mac a bare word after a flag pair is read as a
file to open, and the app then opens no window. Every run leaves one test
account on the server.

**Push (3375ab):** the app asks for notifications at its first start and
registers with APNs (`PushWake.swift`); `aps-environment` by configuration
(`APS_ENVIRONMENT`: Debug `development`, Release `production`). The iPhone at
the Mac never opens the development push connection, so a development build
gets no token there — `ios-device … adhoc` builds the Debug code ad-hoc signed
with production push instead, and `ios-device drive pushtest adhoc` sends the
notification test with the app in the background.

**Notification texts (3375ac):** the extension `AregolandNotifications`
(iPhone/iPad only, embedded in the app) opens the sealed kind of a wake-up and
puts in the kind's line in the person's language; quiet hours and the switches
make it silent — and drop it once Apple grants the filtering entitlement
(`AregolandNotificationFiltering` in its Info.plist plus the entitlement). App
and extension share their data (texts, switches, quiet hours, wake key) in the
keychain group `<team>.eu.aregoland.shared` (`AregolandShared/NotifShared.swift`)
— not an App Group, which the App Store Connect key may not register.
While the app is in front nothing is shown, but the wake-up still goes into
the page as the plugin event `pushWakeup` (`_t`, the opened kind, `test`/`quiet`
as '1'), the same fields Android's FCM service hands over (3489).

**Calls (3375cm):** `VoipCalls.swift` — PushKit token (to the page in
`shell_info.voipToken` and the `voipTokenChanged` event), every VoIP push
reported to CallKit at once, the contact gate on the device (a ring outside it
is reported and ended in the same moment), the blinded room resolved like
Android's CallGateLogic, and the plugin events `callIncoming`/`callAccepted`/
`callRejected`/`pushWakeup` buffered 120 s for `drain_pending_call_events`.
A ring for a room the visible page already rings itself (`cancel_incoming_call_notification`
claims it for 8 s, as Android's IncomingCallNotifier) is reported and ended at
once — before, CallKit's call screen opened over the app and the page went
hidden mid-call (3489).

**Test devices stay awake (3489fw):** in the test world the shell sets
`isIdleTimerDisabled` (`ShellWorld.applyScreenStaysOn`, on every activation and every
world switch) — the page's screen wake lock does nothing inside the WebView, the
iPhone locked itself and iOS suspended the test run. While the app is in front
a 10 s timer sets it again in the test world (3624). The iPhone still stood
locked: its SpringBoard hangs (mostly under heat), watchdogd restarts it onto
the lock screen, and the app is no longer in front — the Mac's `iphone-keeper`
starts it again (devices/README.md), and the test iPhone has no code. The real world keeps the
person's own auto-lock.

**The test world's page can be inspected (3489go):** in the test world the shell
sets `isInspectable` on the WebView (`ShellWorld.applyInspectable`, iOS 16.4+,
at creation and on every switch), so a test device that falls silent can be read
from the Mac: cable, Safari > Develop > the iPhone > the dev.aregoland.eu page —
its console and the Testlauf state. The real world's page is never inspectable.
