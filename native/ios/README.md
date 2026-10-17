# Apple shell — one app for iPhone, iPad and Mac (cover sheets 2711, 3375)

The same embedded web bundle as every shell, in a `WKWebView`; the seam from
`native/shared/ipc-shim.js`, the contract in `0 App Module.md` 0.91. Everything
Apple, no Tauri (Aras, 3375f). Updates only through the App Store.

Built only on the Mac at Aras' through the device jobs (`devices/`, run with
`kz-device mac start <work folder> <job>`), never by hand and never on a
simulator:

| Job | What it does |
| --- | --- |
| `ios-device` | builds, signs for development, installs on the iPhone at the Mac, launch check + screenshot |
| `mac-build` | the same for the Mac itself |
| `ios-upload` / `mac-upload` | archive, store signing, upload to App Store Connect |
| `mac-direct` | Developer ID signed, notarized `.dmg` for our own download |
| `asc-builds` | what App Store Connect made of the uploads |
| `mac-devid-csr` | once: the certificate request for the Developer ID certificate |

The Xcode project is generated in the job from `project.yml` (XcodeGen); the
icon set from `desktop/src-tauri/icons/icon.png`; the web bundle, the shim and
the CSP are put into the app by `scripts/embed-web-bundle.sh`. Signing goes
only through the App Store Connect API key named in the Mac's `$KZ_CONFIG`.
Minimum: iOS 16, macOS 13.
