#!/usr/bin/env bash
# libwebrtc for the native Android app, built from Google's own source —
# cover sheet 6147 (N5.2h live line), step 6147z; Aras Q1538 (10.12.2026).
#
# WHY A BUILD OF OUR OWN. The native app needs WebRTC for its live line (the
# data channel of 6147g) and later for calls (4481a). Aras first chose
# Google's prebuilt package (Q699, 4076r), but Google stopped publishing it:
# org.webrtc:google-webrtc ends at 1.0.32006 (2020), years of security fixes
# behind. Aras' answer to that (Q1538): build it ourselves from Google's
# current source, so we know what ships and that it sends nothing.
#
# WHAT THIS BUILDS. The Android library of WebRTC (`org.webrtc`, the Java/JNI
# API plus libjingle_peerconnection_so.so) as ONE AAR for arm64-v8a (phones)
# and x86_64 (emulators), with Google's own AAR builder
# (tools_webrtc/android/build_aar.py), from exactly the pinned revision below.
# Release build; no tests, no examples, no tools, no protobuf (the RTC event
# log is not built). WebRTC itself has no code that uploads anything: its
# metrics and field trials are in-memory counters and switches inside the
# app, read only when the app asks. Whether that holds is checked twice:
# after the build (the strings scan below) and on a phone (a capture of all
# traffic while a data channel runs, step 6147ad).
#
# THE PIN. WebRTC branch-heads/8154 = Chrome M159, the stable line on
# 10.12.2026, at its newest commit then. A new pin is a change of the two
# lines below (and BUILD_MARK if the gn args change): take the
# `webrtc_branch` of the current stable milestone from
# https://chromiumdash.appspot.com/fetch_milestones and the commit of
# https://webrtc.googlesource.com/src/+/refs/branch-heads/<branch>. A
# security fix on the branch is a new commit on the same branch: move
# WEBRTC_COMMIT. depot_tools is pinned too and never updates itself.
#
# WHERE IT GOES. /mnt/HC_Volume_106260231/cache/libwebrtc-android/<commit>/
# with libwebrtc.aar, LICENSE.md (the notices of WebRTC and every third-party
# part it carries), BUILD.txt (revision, gn args, sizes, sha256) and READY;
# `current` moves there only after a complete, checked build. The app's
# Gradle build takes `current` (6147ac), as it takes the core's libraries.
#
# WHEN. Run by aregoland-webrtc-build.service (cc-action webrtc-build) as the
# cache's owner `build-check`, never as root. A run whose pin is already built
# ends at once; `--force` builds again. Takes hours and ~40 GB on the volume
# (the checkout with the Android SDK/NDK Google's DEPS bring); the source
# stays in the cache for the next pin (gclient sync then fetches only the
# difference).
#
# Needs from root (once): git, python3, curl, lsb-release (all on the build
# server for the WebKit build). Everything else — clang, the Android SDK and
# NDK, a JDK — comes pinned through Google's DEPS into the checkout.

set -euo pipefail

WEBRTC_BRANCH='branch-heads/8154'                          # M159 stable (10.12.2026)
WEBRTC_COMMIT='e4a7ca72d35873b589b3b5cb85bb016c60b2534d'   # its head on 01.12.2026
DEPOT_TOOLS_COMMIT='fd07034753e903c95c7ccd3419c5a85d61856f67' # depot_tools main on 10.12.2026
ARCHS=(arm64-v8a x86_64)
# Release, no tests/examples/tools/protobuf; the RTC event log goes with protobuf.
GN_ARGS='rtc_include_tests=false rtc_build_examples=false rtc_build_tools=false rtc_enable_protobuf=false treat_warnings_as_errors=false'
# Bump when the recipe changes in a way that needs a new build of the same commit.
BUILD_MARK="r1 $GN_ARGS"

CACHE="${WEBRTC_CACHE:-/mnt/HC_Volume_106260231/cache/libwebrtc-android}"
JOBS="${WEBRTC_JOBS:-6}" # 15 GB RAM: the links need ~2 GB each

log() { printf '[libwebrtc] %s\n' "$*"; }
fail() { log "ERROR: $*" >&2; exit 1; }

DEST="$CACHE/$WEBRTC_COMMIT"
if [ "${1:-}" != "--force" ] && grep -qxF "mark $BUILD_MARK" "$DEST/READY" 2>/dev/null && [ "$(readlink "$CACHE/current" 2>/dev/null)" = "$WEBRTC_COMMIT" ]; then
	log "up to date: $WEBRTC_BRANCH @ $WEBRTC_COMMIT"
	exit 0
fi

mkdir -p "$CACHE"
exec 9>"$CACHE/.lock"
flock -n 9 || fail "another build holds $CACHE/.lock"

log "$WEBRTC_BRANCH @ $WEBRTC_COMMIT, $(df -BG --output=avail "$CACHE" | tail -1 | tr -d ' ') free, $JOBS jobs"

# ── depot_tools, pinned, never updating itself ────────────────────────────
TOOLS="$CACHE/depot_tools"
if [ ! -d "$TOOLS/.git" ]; then
	git clone -q https://chromium.googlesource.com/chromium/tools/depot_tools.git "$TOOLS"
fi
git -C "$TOOLS" fetch -q origin
git -C "$TOOLS" checkout -q --detach "$DEPOT_TOOLS_COMMIT"
export PATH="$TOOLS:$PATH"
export DEPOT_TOOLS_UPDATE=0
export DEPOT_TOOLS_METRICS=0          # depot_tools' own usage report: off
export GCLIENT_SUPPRESS_GIT_VERSION_WARNING=1
export VPYTHON_BYPASS='manually managed python not supported by chrome operations'
# No reporting by the build tools themselves (ninja/siso telemetry).
export SISO_METRICS=0 NINJA_SUMMARIZE_BUILD=0

# ── the source at the pin ─────────────────────────────────────────────────
SRCROOT="$CACHE/source"
mkdir -p "$SRCROOT"
cd "$SRCROOT"
if [ ! -f .gclient ]; then
	cat >.gclient <<'EOF'
solutions = [
  {
    "name": "src",
    "url": "https://webrtc.googlesource.com/src.git",
    "deps_file": "DEPS",
    "managed": False,
    "custom_deps": {},
  },
]
target_os = ["android"]
EOF
fi
if [ ! -d src/.git ]; then
	git clone -q https://webrtc.googlesource.com/src.git src
fi
git -C src fetch -q origin "+refs/$WEBRTC_BRANCH:refs/remotes/origin/$WEBRTC_BRANCH"
[ "$(git -C src rev-parse "origin/$WEBRTC_BRANCH")" = "$WEBRTC_COMMIT" ] \
	|| git -C src merge-base --is-ancestor "$WEBRTC_COMMIT" "origin/$WEBRTC_BRANCH" \
	|| fail "$WEBRTC_COMMIT is not on $WEBRTC_BRANCH"
git -C src checkout -q --detach "$WEBRTC_COMMIT"
log "gclient sync (the first one fetches tens of GB)"
gclient sync -D --force --reset --no-history --revision "src@$WEBRTC_COMMIT" --jobs "$JOBS" >"$CACHE/sync.log" 2>&1 \
	|| { tail -n 40 "$CACHE/sync.log"; fail "gclient sync"; }

# ── the AAR ───────────────────────────────────────────────────────────────
cd "$SRCROOT/src"
# build_aar.py takes a build dir inside the source tree only; one dir per arch
# below it. It writes LICENSE.md (WebRTC and every third-party part linked in)
# next to the AAR itself.
OUT="$SRCROOT/src/out_aregoland"
rm -rf "$DEST.tmp" "$OUT"
mkdir -p "$DEST.tmp"
log "build_aar.py ${ARCHS[*]}"
python3 tools_webrtc/android/build_aar.py \
	--build-dir "$OUT" \
	--output "$DEST.tmp/libwebrtc.aar" \
	--arch "${ARCHS[@]}" \
	--extra-gn-args $GN_ARGS \
	>"$CACHE/build.log" 2>&1 || { tail -n 60 "$CACHE/build.log"; fail "build_aar.py"; }

# ── checks before `current` moves ─────────────────────────────────────────
AAR="$DEST.tmp/libwebrtc.aar"
python3 - "$AAR" "${ARCHS[@]}" <<'PY' || fail "the AAR is incomplete"
import sys, zipfile
aar, archs = sys.argv[1], sys.argv[2:]
names = set(zipfile.ZipFile(aar).namelist())
need = ["classes.jar", "AndroidManifest.xml"] + [f"jni/{a}/libjingle_peerconnection_so.so" for a in archs]
missing = [n for n in need if n not in names]
if missing:
    print("missing:", ", ".join(missing)); sys.exit(1)
PY
# Nothing in the library may name a reporting service (Aras' condition). A
# hit stops the build; Google's public STUN host is only reported — the app
# never hands it in (its ICE servers are ours alone), and the capture on the
# phone (6147ad) shows what really leaves.
SCAN="$CACHE/scan"
rm -rf "$SCAN"; mkdir -p "$SCAN"
python3 -c 'import sys, zipfile; zipfile.ZipFile(sys.argv[1]).extractall(sys.argv[2])' "$AAR" "$SCAN"
# classes.jar is compressed: its classes are scanned unpacked, not the jar.
python3 -c 'import sys, zipfile; zipfile.ZipFile(sys.argv[1]).extractall(sys.argv[2])' "$SCAN/classes.jar" "$SCAN/classes"
FORBIDDEN='google-analytics|googletagmanager|crashlytics|firebaseio|app-measurement|clients[0-9]*\.google\.com|crash-reports|clientreports|doubleclick'
find "$SCAN" -type f \( -name '*.so' -o -name '*.jar' -o -name '*.class' \) -print0 | xargs -0 strings -a >"$CACHE/scan-strings.txt"
grep -Ei "$FORBIDDEN" "$CACHE/scan-strings.txt" | sort -u >"$CACHE/scan-hits.txt" || true
if [ -s "$CACHE/scan-hits.txt" ]; then
	head -20 "$CACHE/scan-hits.txt"
	fail "the library names a reporting service (see $CACHE/scan-hits.txt)"
fi
STUN_NOTE="$(grep -Eio 'stun[0-9]*\.l\.google\.com' "$CACHE/scan-strings.txt" | sort -u | tr '\n' ' ' || true)"
rm -f "$CACHE/scan-strings.txt"

[ -s "$DEST.tmp/LICENSE.md" ] || fail "build_aar.py wrote no LICENSE.md"

{
	echo "libwebrtc for Android (cover sheet 6147, Aras Q1538)"
	echo "branch: $WEBRTC_BRANCH"
	echo "commit: $WEBRTC_COMMIT"
	echo "depot_tools: $DEPOT_TOOLS_COMMIT"
	echo "archs: ${ARCHS[*]}"
	echo "gn args (beside build_aar.py's own release defaults): $GN_ARGS"
	echo "built: $(date -u +%Y-%m-%dT%H:%M:%SZ)"
	echo "aar sha256: $(sha256sum "$AAR" | cut -d' ' -f1)"
	echo "aar bytes: $(stat -c %s "$AAR")"
	for a in "${ARCHS[@]}"; do echo "so $a bytes: $(stat -c %s "$SCAN/jni/$a/libjingle_peerconnection_so.so")"; done
	echo "reporting services named: none"
	echo "google stun hosts named in the library (never used by the app): ${STUN_NOTE:-none}"
} >"$DEST.tmp/BUILD.txt"
echo "mark $BUILD_MARK" >"$DEST.tmp/READY"

rm -rf "$DEST" "$SCAN"
mv "$DEST.tmp" "$DEST"
ln -sfn "$WEBRTC_COMMIT" "$CACHE/current.tmp"
mv -T "$CACHE/current.tmp" "$CACHE/current"
log "ready: $DEST (current)"
cat "$DEST/BUILD.txt"
