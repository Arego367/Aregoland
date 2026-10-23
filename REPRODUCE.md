# Rebuilding Aregoland's web bundle yourself

Aregoland is open source, and what we ship has to be reproducible from it byte for byte.
This file tells you how to check that for the web bundle — the app at
`app.aregoland.eu`, which is also the bundle the native shells download as their update.

## What you compare against

```
curl -s https://app.aregoland.eu/version.json
```

* `buildCommit` — the commit that is live.
* `hash` — SHA-256 of a reproducible archive of the built folder (recipe below).
* `bundleUrl` — that very archive, for download. Its SHA-256 is `hash`, and you can unpack
  it to compare file by file.

Every build also ships `SHA256SUMS` — one SHA-256 per delivered file, in `sha256sum` format —
and `SHA256SUMS.minisig`, a minisign signature made on our build server. The public key is
`plugins.updater.pubkey` in `desktop/src-tauri/tauri.conf.json` (base64 of the key file):

```
curl -sO https://app.aregoland.eu/SHA256SUMS -O https://app.aregoland.eu/SHA256SUMS.minisig
minisign -Vm SHA256SUMS -p aregoland.pub
```

The list is not part of `hash`, and a rebuild has no signing key, so your rebuild writes an
unsigned `SHA256SUMS` of its own. Compared line by line, it differs from ours only at
`version.json` (it carries the build time) and under `bundles/` (app only). Unlike `hash`,
the per-file values do not depend on file modes or on which gzip you have.

## Tools

| Tool | Version | Where it is pinned |
| --- | --- | --- |
| Node.js | 22.x — we build with 22.23.2 | `toolchain.lock` (`AREGOLAND_TOOLCHAIN_NODE`), `.nvmrc` |
| pnpm | 10.33.2 | `packageManager` in `package.json` (Corepack picks it up) |
| git, python3 | any | — |
| GNU tar | ≥ 1.28 (needs `--sort=name`) | — |
| GNU gzip | any 1.x | not pigz or busybox: their output bytes differ |

All npm packages come from `pnpm-lock.yaml` (`pnpm install --frozen-lockfile`).

The build writes files with the permissions your umask gives them, and the archive records
them. Build with `umask 022`; the script below sets that itself.

## Commands

As any user, ideally in a throwaway container or VM (`restart-frontend.sh --build-only`
runs without root since 2981; it builds unsigned and publishes nothing):

```
git clone https://forgejo.aregoland.de/aregoland/aregoland.git
cd aregoland
C=$(curl -s https://app.aregoland.eu/version.json | python3 -c 'import json,sys;print(json.load(sys.stdin)["buildCommit"])')
scripts/nachbau.sh "$C" /var/tmp/aregoland-rebuild --ziel app
```

Run the script from `main`, not from the commit you are checking: it clones that commit on its
own, and older commits do not contain the script yet.

The last line of the output is `nachbau-hash=<value>`. It has to equal `hash` from
`version.json`. `/var/tmp/aregoland-rebuild/dateien.sha256` has one SHA-256 per file, in case
you need to find the file that differs.

`scripts/nachbau.sh` clones the commit fresh and then calls the same command our deploy
calls (`./restart-frontend.sh dev --build-only`). There is no second copy of the recipe.
`--ziel app` builds the bundle of `app.aregoland.eu` — the one every store app embeds — and
`--ziel dev` (the default) the one of `dev.aregoland.eu`, our test server: only that one carries
the test mode of our test devices (`AREGOLAND_TEST_APP=1`), so the two fingerprints differ.
If you would rather not run our script, this is all it does for `app`, in a checkout of `$C`:

```
pnpm install --frozen-lockfile
pnpm exec vite build --outDir dist-dev --emptyOutDir
git rev-parse HEAD > dist-dev/build-commit.txt
tar --sort=name --mtime='UTC 2020-01-01' --owner=0 --group=0 --numeric-owner \
    --exclude='./bundles' --exclude='./version.json' -C dist-dev -cf - . | gzip -n | sha256sum
```

The build date shown inside the app comes from the commit timestamp, not from your clock
(`vite.config.ts`, `buildEpochMs`). You can override it with `SOURCE_DATE_EPOCH`, but you do
not need to.

## The WebAssembly core

The 1:1 encryption runs in a WebAssembly module built from our Rust crate `core/` (on
Matrix's `vodozemac`). The build above does not compile it: the module and its JavaScript
glue are committed under `src/app/lib/core/wasm/` and go into the bundle as files, because
our build machines for the web bundle have no Rust. To check that the committed module is
what `core/` builds, byte for byte:

```
# Rust 1.96.0 with the wasm32 target (core/rust-toolchain.toml installs it via rustup)
cargo install wasm-bindgen-cli --version 0.2.129 --locked
scripts/core-wasm.sh --check
```

It rebuilds into a scratch folder from `core/Cargo.lock` (`--locked`) and compares every
file, including `MANIFEST.json` (the SHA-256 of each), `THIRD-PARTY.md` (the crates in it
with their licences) and `THIRD-PARTY.json` (the same crates with their licence files, which
the web app's third-party list `licences.json` is built from). The checkout path and the cargo cache do not matter: both are mapped
out of the module (`--remap-path-prefix`); a build from another path was compared and was
identical. `pnpm build` checks the files against `MANIFEST.json` on every build; our build
server reruns the full check on request (seat build kind `wasm`).

## What has been checked

* **Another machine.** On 25.09.2026 commit `91e36cd2` was cloned anonymously and built on a
  machine other than our build server: a different Node minor version (22.22.1 instead of
  22.23.2), a different checkout path and an empty pnpm store. It produced exactly the live
  `hash` `ca2c148a…`.
* **Every day.** `.forgejo/workflows/nachbau-waechter.yml` rebuilds the live commit on the
  build server with `--variieren`: the JavaScript clock set 400 days ahead, the time zone
  UTC+14, the POSIX locale and a different path. It opens a ticket if the result differs from
  what is shipped. A clock or time-zone leak into the bundle was tried out deliberately, and
  each one made the result differ.

## What this does not cover

* **The Play Store version.** Google builds and signs the device packages from our upload
  itself, so you have nothing of ours to compare them with. What we can prove reproducible is
  the APK we distribute directly. Its recipe is `desktop/android-release.sh`, and its tool
  versions are all in `toolchain.lock`.
