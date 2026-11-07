# The core's native bindings (generated)

Written by `scripts/core-bindings.sh --write` from `core/src/ffi.rs` (UniFFI
0.31.0; C# by uniffi-bindgen-cs v0.11.1) with the names of `core/uniffi.toml`.
`scripts/core-bindings.sh --check` (seat build kind `bindings`) is red when a
file here differs from what the core generates. Do not edit by hand.

| Folder | For | Links |
| --- | --- | --- |
| `kotlin/` | Android (Kotlin, JNA) | `libaregoland_core.so` per ABI, `net.java.dev.jna:jna` (`@aar` on Android) |
| `swift/` | iPhone, Mac (Swift) | the core as a static library, `AregolandCoreFFI.h` + `.modulemap` as the C module |
| `cs/` | Windows (C#) | `aregoland_core.dll` beside the app (`DllImport`) |

How a native app links the core, what it calls and what it must never do
around it: card `0 App Module.md` 0.133. The smoke every language runs
(`native/bindings-smoke/`) replays `native/shared/bindings/smoke.tsv`.
