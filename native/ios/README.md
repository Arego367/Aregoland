# iOS shell — stage 1 skeleton (cover sheet 2711)

Sources only. **Not built yet** — there is no Mac in the house; plan question Q2
(`Doku/Operations/Native-Shells.md`) asks which Mac builds it. The Xcode project
is deliberately not committed by hand: a `project.pbxproj` written without
Xcode to open it would be unverified. It is made once, on the Mac, like this:

1. Xcode → New Project → iOS App, Interface **SwiftUI**, Language **Swift**,
   product name `AregolandShell`, saved into this folder (`native/ios`).
   Bundle identifier: the one decided with the Apple account (Q3) — not a
   person's account (`Platforms.md`). Minimum iOS: 16.
2. Delete the generated `ContentView.swift` and app file; add the five Swift files of
   `AregolandShell/` to the target and set `Info.plist` as the target's
   Info.plist file.
3. Build Phases → New Run Script Phase, before „Copy Bundle Resources":
   `"${SRCROOT}/scripts/embed-web-bundle.sh"` (input: none; uncheck „Based on
   dependency analysis" so it runs every build).
4. In the repo root: `pnpm install --frozen-lockfile && pnpm exec vite build --outDir dist --emptyOutDir`.
5. Run on a device. Expected at stage 1: the app loads, an account can be
   created or paired, chats work while the app is open. No push, no calls on a
   locked phone, no over-the-air update — those are stage 3.

What it answers and why: the same closed list as the Android stage-1 shell
(`native/android`), the seam from `native/shared/ipc-shim.js`, the contract in
`0 App Module.md` 0.91. Open measurements for stage 3: whether WebKit counts
the origin `aregoland://app.localhost` as a secure context (WebCrypto), and
whether `script-src 'self'` matches a custom scheme.
