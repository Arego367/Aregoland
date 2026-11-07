#!/usr/bin/env bash
# ────────────────────────────────────────────────────────────────────
# THE BINDINGS SMOKES — Kotlin and C# (N2 bindings, cover sheet 3997;
# card 0.133).
#
#   scripts/bindings-smoke.sh [kotlin] [cs]      both when none is named
#
# 1. scripts/core-bindings.sh --check: the committed bindings are what the
#    core generates (it builds the core's library on the way).
# 2. kotlin: native/bindings-smoke/kotlin/Smoke.kt compiled with the
#    generated Kotlin by kotlinc, run on the JVM with JNA against that
#    library — the calls the Android app makes, on the build server's JVM.
# 3. cs: native/bindings-smoke/cs (Smoke.cs + the generated C#) built and run
#    by the .NET SDK against the same library — the Windows app's calls.
# Each smoke replays native/shared/bindings/smoke.tsv on a fresh profile
# file, then reopens it (the smokes' heads say what they check). Swift runs
# on the Mac: devices/bindings-swift.sh.
#
# Run by scripts/seat-build.sh (kind `bindings`) as `build-check` on the
# build server, and by hand anywhere with cargo, python3 and a JDK ≥ 11 on
# PATH (or JAVA_HOME). The compilers are build tools (3273c): fetched once
# into the tool cache at the versions below, each checked against its pinned
# hash — nothing of them ships. JNA's jar is the one the Android app links
# (as an aar there, same version).
#
# Env: AREGOLAND_BINDINGS_TOOLS  tool cache (default ~/.cache/aregoland-bindings)
#      CARGO_TARGET_DIR          honoured
# Exit 0 = green; 1 = red; 2 = could not run.
# ────────────────────────────────────────────────────────────────────
set -uo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SMOKE="$REPO_ROOT/native/bindings-smoke"
TABLE="$REPO_ROOT/native/shared/bindings/smoke.tsv"
GEN="$REPO_ROOT/native/shared/generated/bindings"
TOOLS="${AREGOLAND_BINDINGS_TOOLS:-$HOME/.cache/aregoland-bindings}"
log() { printf '[bindings-smoke] %s\n' "$*"; }

KOTLIN_VERSION=2.1.21
KOTLIN_SHA256=1ba08a8b45da99339a0601134cc037b54cf85e9bc0edbe76dcbd27c2d684a977
JNA_VERSION=5.19.1
JNA_SHA256=4fb141dd8ef6b0585ffceea4bc49602fbc6312fa977e2c488794ea3e6aafecae
DOTNET_SDK=10.0.403
DOTNET_SHA512=b7b3d8461cf98b07d2552ce9199702fa3ad010ac2671a5f8cd5136f7534e50f6855ba7bbb02b11494563f1d04156276a31cda1103b900e5eecd0d9473dc7b9c5

want_kotlin=; want_cs=
[ $# -eq 0 ] && { want_kotlin=1; want_cs=1; }
for a in "$@"; do
	case "$a" in
		kotlin) want_kotlin=1 ;;
		cs) want_cs=1 ;;
		*) echo "usage: scripts/bindings-smoke.sh [kotlin] [cs]" >&2; exit 2 ;;
	esac
done

fetch() { # url file algo hash → the file in the tool cache, checked
	local url=$1 file="$TOOLS/$2" algo=$3 hash=$4
	if [ ! -f "$file" ]; then
		mkdir -p "$TOOLS" || return 1
		log "fetching $2…"
		curl -fsSL --retry 3 -o "$file.part" "$url" || { rm -f "$file.part"; log "could not fetch $url"; return 1; }
		mv "$file.part" "$file" || return 1
	fi
	if ! printf '%s  %s\n' "$hash" "$file" | "${algo}sum" -c --quiet - >/dev/null 2>&1; then
		rm -f "$file"
		log "$2 does not match its pinned $algo — removed, nothing run"
		return 1
	fi
}

bash "$REPO_ROOT/scripts/core-bindings.sh" --check
rc=$?
[ "$rc" -eq 0 ] || exit "$rc"

LIB_DIR="$( (cd "$REPO_ROOT/core" && cargo metadata --format-version 1 --no-deps --locked) | python3 -c 'import json,sys; print(json.load(sys.stdin)["target_directory"])')/debug"
[ -f "$LIB_DIR/libaregoland_core.so" ] || { log "no libaregoland_core.so in $LIB_DIR"; exit 2; }

scratch="$(mktemp -d)"
trap 'rm -rf "$scratch" "$SMOKE/cs/bin" "$SMOKE/cs/obj"' EXIT
result=0

if [ -n "$want_kotlin" ]; then
	if [ -n "${JAVA_HOME:-}" ]; then export PATH="$JAVA_HOME/bin:$PATH"; fi
	command -v java >/dev/null || { log "kotlin: no java on PATH"; exit 2; }
	fetch "https://github.com/JetBrains/kotlin/releases/download/v$KOTLIN_VERSION/kotlin-compiler-$KOTLIN_VERSION.zip" \
		"kotlin-compiler-$KOTLIN_VERSION.zip" sha256 "$KOTLIN_SHA256" || exit 2
	fetch "https://repo1.maven.org/maven2/net/java/dev/jna/jna/$JNA_VERSION/jna-$JNA_VERSION.jar" \
		"jna-$JNA_VERSION.jar" sha256 "$JNA_SHA256" || exit 2
	# Unpacked by python3's zipfile (no unzip on every host) and run as a jar,
	# so the launcher script's mode bits do not matter.
	KLIB="$TOOLS/kotlinc-$KOTLIN_VERSION/lib"
	if [ ! -f "$KLIB/kotlin-compiler.jar" ]; then
		rm -rf "$TOOLS/kotlinc-$KOTLIN_VERSION" "$TOOLS/.kotlinc"
		python3 -m zipfile -e "$TOOLS/kotlin-compiler-$KOTLIN_VERSION.zip" "$TOOLS/.kotlinc" \
			&& mv "$TOOLS/.kotlinc/kotlinc" "$TOOLS/kotlinc-$KOTLIN_VERSION" && rmdir "$TOOLS/.kotlinc" || { log "kotlin: unpacking failed"; exit 2; }
	fi
	JNA="$TOOLS/jna-$JNA_VERSION.jar"
	log "kotlin: compiling…"
	if java -cp "$KLIB/kotlin-compiler.jar" org.jetbrains.kotlin.cli.jvm.K2JVMCompiler \
		-no-reflect -nowarn -kotlin-home "$TOOLS/kotlinc-$KOTLIN_VERSION" -cp "$JNA" -d "$scratch/smoke.jar" \
		"$GEN/kotlin/eu/aregoland/core/aregoland_core.kt" "$SMOKE/kotlin/Smoke.kt" >"$scratch/kotlinc.log" 2>&1; then
		java -Djna.library.path="$LIB_DIR" -cp "$scratch/smoke.jar:$JNA:$KLIB/kotlin-stdlib.jar" \
			eu.aregoland.bindingssmoke.SmokeKt "$TABLE" "$scratch/kotlin-profile.db" || result=1
	else
		cat "$scratch/kotlinc.log"
		log "kotlin: RED — does not compile"
		result=1
	fi
fi

if [ -n "$want_cs" ]; then
	fetch "https://builds.dotnet.microsoft.com/dotnet/Sdk/$DOTNET_SDK/dotnet-sdk-$DOTNET_SDK-linux-x64.tar.gz" \
		"dotnet-sdk-$DOTNET_SDK-linux-x64.tar.gz" sha512 "$DOTNET_SHA512" || exit 2
	DOTNET_ROOT="$TOOLS/dotnet-$DOTNET_SDK"
	if [ ! -x "$DOTNET_ROOT/dotnet" ]; then
		rm -rf "$DOTNET_ROOT" "$TOOLS/.dotnet"
		mkdir -p "$TOOLS/.dotnet" && tar -xzf "$TOOLS/dotnet-sdk-$DOTNET_SDK-linux-x64.tar.gz" -C "$TOOLS/.dotnet" \
			&& mv "$TOOLS/.dotnet" "$DOTNET_ROOT" || { log "cs: unpacking failed"; exit 2; }
	fi
	export DOTNET_ROOT DOTNET_CLI_HOME="$TOOLS/dotnet-home" NUGET_PACKAGES="$TOOLS/nuget" \
		DOTNET_CLI_TELEMETRY_OPTOUT=1 DOTNET_NOLOGO=1 DOTNET_SKIP_FIRST_TIME_EXPERIENCE=1 DOTNET_GENERATE_ASPNET_CERTIFICATE=0
	log "cs: building…"
	if "$DOTNET_ROOT/dotnet" build "$SMOKE/cs/Smoke.csproj" -c Release -o "$scratch/cs" -nologo -v quiet >"$scratch/dotnet.log" 2>&1; then
		LD_LIBRARY_PATH="$LIB_DIR" "$DOTNET_ROOT/dotnet" "$scratch/cs/Smoke.dll" "$TABLE" "$scratch/cs-profile.db" || result=1
	else
		cat "$scratch/dotnet.log"
		log "cs: RED — does not build"
		result=1
	fi
fi

[ "$result" -eq 0 ] && log "green" || log "red"
exit "$result"
