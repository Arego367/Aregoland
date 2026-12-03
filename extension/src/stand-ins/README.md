# Stand-ins (3724)

The extension runs a few app modules as they are (`device-sync-mesh.ts`,
`signaling-mux.ts`, `ownership-proof.ts`, `crypto.ts`)
so it speaks exactly the protocol the own devices speak. Ten modules those
import are hubs of the whole app — each one leads, import by import, into
nearly all of it (identities, profiles, guardian outboxes, every locale, the
core's WebAssembly). The extension has its own, much smaller truth for each,
and the extension build (`vite.extension.config.ts`) puts the file here in
their place:

| App module | Stand-in | The extension's truth |
| --- | --- | --- |
| `src/app/lib/arego-code.ts` | `arego-code.ts` | stamps only the extension's own QR code (its vault pairing offer, `AG1v:`) — `background.ts` stamps it, and the app's module asks the core since 4458b; the rule of `core/src/cards/people/wire.rs` `stamp` in plain TS, held against the core's vectors (`tests/extension-arego-code.smoke.mjs`) |
| `src/app/lib/core/app-core.ts` | `app-core.ts` | only card 2's `sync` pieces (`pieces`, `piece`, `dropPieces`) that `device-sync-mesh.ts` asks since 4092a — the rules of `core/src/transport/sync/mesh.rs` in plain TS; held against the core's vectors (`tests/extension-mesh-pieces.smoke.mjs`) |
| `src/app/lib/core/ice-hold-core.ts` | `ice-hold-core.ts` | the bound on a link's early ICE candidates `device-sync-mesh.ts` holds through since 5410 — the 64 of `ICE_HOLD_MAX` in `core/src/cards/app/id_frame.rs`, oldest out, in plain TS; held against the core's vectors (`tests/extension-ice-hold.smoke.mjs`) |
| `src/app/lib/core/line-core.ts` | `line-core.ts` | the line's `mux*` answers `signaling-mux.ts` asks since 4454c — the rules of `core/src/cards/app/line_mux.rs` in plain TS; held against the core's vectors (`tests/extension-line-mux.smoke.mjs`) |
| `src/app/lib/cross-owner-crypto.ts` | `cross-owner-crypto.ts` | opens the names its devices seal for it, in WebCrypto — the app's module asks the core since 3835an; held against the core's vectors |
| `src/app/lib/diagnostics.ts` | `diagnostics.ts` | no diagnostic log — nobody could read it |
| `src/app/lib/identities/haus-identity.ts` | `haus-identity.ts` | one identity: the extension's own device |
| `src/app/lib/learned-identity-keys.ts` | `learned-identity-keys.ts` | learns no keys — a parcel is sealed to the key it names |
| `src/app/lib/passwords/domain-match.ts` | `domain-match.ts` | which vault entries belong to the page asking (`entryMatches`, and `registrableDomain` for the passkey rpId rule of `webauthn.ts`) — the app's module asks the core since 4460f; the rule of `core/src/cards/passwords/domain.rs` in plain TS with the vendored public suffix list, held against the core's vectors (`tests/extension-domain-match.smoke.mjs`) |
| `src/app/lib/native/bridge.ts` | `native-bridge.ts` | no native shell — no hardware key, `isNativeShell` false |

A stand-in exports only what the bundled modules import; a new import of
something it lacks fails the extension build (Rollup: "is not exported"). The
build also refuses a bundle holding a WebAssembly file, the app core, a locale,
or a module listed above (`scripts/extension-bundle-guard.ts`).
