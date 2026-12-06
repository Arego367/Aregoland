#!/usr/bin/env bash
# WebKitGTK with WebRTC for the Linux AppImage — cover sheet 3425 (ceo 3425v).
#
# THE CAUSE. Ubuntu compiles WebKitGTK without WebRTC: measured on 24.04 with
# 2.52.6, `enable-webrtc` on and `RTCPeerConnection` still undefined. Its
# reason stands in Ubuntu's debian/rules: the GStreamer "bad" plugins
# (webrtcbin) are not in Ubuntu main. So the Linux app — the only platform
# without a direct peer line — got the server relay as a stopgap (3425a–d),
# which is withdrawn: the app gets WebRTC like every other platform.
#
# WHAT THIS BUILDS. Ubuntu's OWN source package of exactly the installed
# version (`apt-get source`, with Ubuntu's patches), configured like Ubuntu's
# soup3/GTK3 flavour (the one `libwebkit2gtk-4.1-0` ships, flags copied from
# its debian/rules) plus three switches: ENABLE_WEB_RTC, USE_GSTREAMER_WEBRTC
# and ENABLE_MEDIA_STREAM. Same install paths as the package (/usr, the
# multiarch lib dir, the WebKit processes in lib/<arch>/webkit2gtk-4.1), so
# the AppImage bundler treats it exactly like the system library it replaces
# (linuxdeploy-plugin-gtk patches `/usr` in every libwebkit*). Installed with
# DESTDIR into the cache, never into the system.
#
# WHERE IT IS USED. tauri.conf.json (`bundle.linux.appimage.files`) puts this
# libwebkit2gtk-4.1 and libjavascriptcoregtk-4.1 from `$CACHE/current` into
# the AppImage before linuxdeploy runs; linuxdeploy never overwrites a file
# that is already there, so Ubuntu's copies (pulled in through Ubuntu's
# WebKitWebProcess the bundler adds) are skipped. A link path on the shell
# alone was not enough — first check run 11201 bundled Ubuntu's library.
# tauri.conf.json bundles the GStreamer plugins too (bundleMediaFramework);
# release.sh refuses a Linux AppImage whose WebKit has no WebRTC.
#
# WHEN. Once per Ubuntu WebKitGTK version: a security update of
# libwebkit2gtk-4.1-0 makes this script build the new version (the cache key is
# the package version; `current` moves only after a complete, checked build).
# Run by aregoland-webkit-build.service (timer, daily) as the cache's owner;
# a run with nothing to do ends at once. Takes hours on the build server.
#
# Needs (root installed them, 3425ak): deb-src entries, `apt-get build-dep
# webkit2gtk`, cmake, ninja, gperf, ruby, unifdef, clang, the GStreamer bad
# plugin headers, libnice, libsrtp2.
#
# OUR PATCHES. Three fixes on top of Ubuntu's source, in the heredocs below.
#
# `dc-buffered` (3425bb): WebKit's GStreamer data channel kept the page's
# `bufferedAmount` by adding deltas, and two racing notifications applied one
# drop twice — the unsigned count wrapped to ~4 GB (measured 19.10 on the first
# release build: 4294967281 after four 18.7 KB messages; another run ended at
# 448800 with everything delivered). Every sender that waits for the count to
# drop — the app's file and moment loops — then waits forever. The fix lowers
# the count to what GStreamer still holds, read on the page's thread, and
# never below zero. Upstream main has the same code (checked 19.10).
#
# `pad-1.24` (5133): no call audio ever left the Linux app. WebKit links a
# track's encoder to webrtcbin by requesting a sink pad and expects webrtcbin
# to take the free transceiver whose codec preferences it just set — a
# GStreamer fix WebKit relies on (09d870a39c, „Fixes for matching pads to
# unassociated transceivers", only in 1.26+, never backported). Ubuntu 24.04
# ships GStreamer 1.24.2, where that test is inverted: webrtcbin made a SECOND
# transceiver without an m-line, and the encoded audio went there (measured
# 20.11 on kind2 with GST_DEBUG: „New transceiver" with payload 99 and „Unable
# to compute state" for it on every call; the peers saw the track but never
# one RTP packet). The patch gives the expected transceiver a placeholder
# preference that cannot intersect for the request on GStreamer < 1.25, so the
# inverted test picks it, and sets the real preferences again right after —
# on 1.26+ it does nothing. The probe below sends audio both ways.
#
# `ls-wal` (5342): the Linux app's localStorage WAL grew without bound — 1.6 GB
# after eight days on the test VM (26.11), ~200 MB a day, the database file
# itself untouched since the app's start. WebKit's SQLiteStorageArea reads a
# value above 1 KB (the size it keeps only on disk) through a cached statement
# whose reset scope ends BEFORE step(); left on its row, the statement holds a
# read transaction until the next such read, and every setItem/removeItem of
# such a value starts with that read. So one read transaction stayed open from
# the first overwrite until the app ended (shm: read mark 0, nBackfill 0), no
# checkpoint could pass it, and the WAL could never start over. The patch
# resets the statement once the value is copied. Upstream main has the same
# code (checked 26.11). The probe overwrites a 4 KB value and then needs a
# TRUNCATE checkpoint from outside to pass.
#
# USE_LIBRICE stays off: ICE runs through libnice (the GStreamer `nice`
# plugin), as in every distribution build; librice is not packaged for
# Ubuntu 24.04, and with WebRTC on its default would demand it (first run,
# 19.10: „librice-{io,proto} is needed for USE_LIBRICE“).
#
#   desktop/linux-webkit/build-webkit.sh [--force]
set -euo pipefail

CACHE="${WEBKIT_CACHE:-/mnt/HC_Volume_106260231/cache/webkit-webrtc}"
JOBS="${WEBKIT_JOBS:-6}" # 15 GB RAM: the big links need ~2 GB each
ARCH_DIR="$(dpkg-architecture -qDEB_HOST_MULTIARCH)"
log() { printf '[webkit-webrtc] %s\n' "$*"; }
fail() { log "ERROR: $*" >&2; exit 1; }

# What a finished build says in READY (`mark …`). A cache with another mark is
# built again; cc-action's webkit-build button reads this line from main.
BUILD_MARK='release dc-buffered pad-1.24 ls-wal'

VERSION="$(dpkg-query -W -f='${Version}' libwebkit2gtk-4.1-0)"
[ -n "$VERSION" ] || fail "libwebkit2gtk-4.1-0 is not installed"
DEST="$CACHE/$VERSION"
LIB="$DEST/usr/lib/$ARCH_DIR"

# `release`: built with NDEBUG (3425aw); `dc-buffered`: our patch is in (3425bb);
# `pad-1.24`: the second one is in (5133); `ls-wal`: the third (5342).
if [ "${1:-}" != "--force" ] && grep -qxF "mark $BUILD_MARK" "$DEST/READY" 2>/dev/null && [ "$(readlink "$CACHE/current" 2>/dev/null)" = "$VERSION" ]; then
	log "up to date: $VERSION"
	exit 0
fi

mkdir -p "$CACHE"
exec 9>"$CACHE/.lock"
flock -n 9 || fail "another build holds $CACHE/.lock"

WORK="$CACHE/work"
rm -rf "$WORK" "$DEST.tmp"
mkdir -p "$WORK"
cd "$WORK"
log "version $VERSION, $(df -BG --output=avail "$CACHE" | tail -1 | tr -d ' ') free, $JOBS jobs"

# Ubuntu's source of exactly this version, its patches applied.
apt-get source --only-source "webkit2gtk=$VERSION" >"$WORK/source.log" 2>&1 || { tail -n 30 "$WORK/source.log"; fail "apt-get source"; }
SRC="$(find "$WORK" -maxdepth 1 -type d -name 'webkit2gtk-*' | sed -n 1p)"
[ -d "$SRC" ] || fail "no unpacked source in $WORK"

# Our patch (see OUR PATCH above). A source it does not fit stops the build —
# a WebKit without it stalls every file transfer.
patch -d "$SRC" -p1 --forward --no-backup-if-mismatch >"$WORK/patch.log" 2>&1 <<'PATCH' || { cat "$WORK/patch.log"; fail "our dc-buffered patch does not apply"; }
--- a/Source/WebCore/Modules/mediastream/gstreamer/GStreamerDataChannelHandler.cpp
+++ b/Source/WebCore/Modules/mediastream/gstreamer/GStreamerDataChannelHandler.cpp
@@ -357,13 +357,20 @@
             return;
         }
 
-        postTask([client = m_client, amount = *m_cachedBufferedAmount - bufferedAmount] {
-            if (!client)
+        // Aregoland 3425: bring the page's count down to what GStreamer still
+        // holds, read on the page's own thread. A delta computed here against a
+        // count read later in the task (upstream) is applied twice when two
+        // notifications race, and the unsigned count wraps to ~4 GB — every
+        // sender that waits for bufferedAmount to drop then waits forever.
+        postTask([client = m_client, channel = m_channel] {
+            if (!client || !client.value())
                 return;
 
+            uint64_t current = 0;
+            g_object_get(channel.get(), "buffered-amount", &current, nullptr);
             size_t clientAmount = client.value()->bufferedAmount();
-            size_t clampedAmount = amount > clientAmount ? clientAmount : amount;
-            client.value()->bufferedAmountIsDecreasing(clampedAmount);
+            if (clientAmount > current)
+                client.value()->bufferedAmountIsDecreasing(clientAmount - static_cast<size_t>(current));
         });
     }
 
--- a/Source/WebCore/Modules/mediastream/RTCDataChannel.cpp
+++ b/Source/WebCore/Modules/mediastream/RTCDataChannel.cpp
@@ -236,7 +236,7 @@
 {
     queueTaskKeepingObjectAlive(*this, TaskSource::Networking, [amount](auto& channel) {
         auto previousBufferedAmount = channel.m_bufferedAmount;
-        channel.m_bufferedAmount -= amount;
+        channel.m_bufferedAmount -= std::min(amount, channel.m_bufferedAmount); // Aregoland 3425: never wrap below zero
         if (previousBufferedAmount > channel.m_bufferedAmountLowThreshold && channel.m_bufferedAmount <= channel.m_bufferedAmountLowThreshold)
             channel.dispatchEvent(Event::create(eventNames().bufferedamountlowEvent, Event::CanBubble::No, Event::IsCancelable::No));
     });
PATCH
log "patched (dc-buffered)"

patch -d "$SRC" -p1 --forward --no-backup-if-mismatch >"$WORK/patch-pad.log" 2>&1 <<'PATCH' || { cat "$WORK/patch-pad.log"; fail "our pad-1.24 patch does not apply"; }
--- a/Source/WebCore/Modules/mediastream/gstreamer/GStreamerMediaEndpoint.cpp
+++ b/Source/WebCore/Modules/mediastream/gstreamer/GStreamerMediaEndpoint.cpp
@@ -1222,6 +1222,7 @@
     // https://gitlab.freedesktop.org/gstreamer/gstreamer/-/commit/09d870a39c28428dc1c8ed77006bf8ad6d3f005e
     // which is included in our SDKs.
     auto kind = webrtcKindFromCaps(caps);
+    GRefPtr<GstWebRTCRTPTransceiver> expectedTransceiver;
     forEachTransceiver(m_webrtcBin, [&](auto&& transceiver) -> bool {
         GstWebRTCKind transceiverKind;
         g_object_get(transceiver.get(), "kind", &transceiverKind, nullptr);
@@ -1242,9 +1243,35 @@
 
         g_object_set(transceiver.get(), "codec-preferences", caps.get(), nullptr);
         GST_DEBUG_OBJECT(m_pipeline.get(), "Expecting transceiver %" GST_PTR_FORMAT " to associate to new webrtc sink pad", transceiver.get());
+        expectedTransceiver = transceiver;
         return true;
     });
 
+    // Aregoland 5133: GStreamer before 1.25.1 has the caps test in webrtcbin's
+    // request_new_pad inverted (fixed upstream by 09d870a39c, "Fixes for
+    // matching pads to unassociated transceivers", 1.26 only): it reuses a free
+    // transceiver only when its codec preferences do NOT intersect the pad's
+    // caps. With the matching preferences set above it created a second
+    // transceiver without an m-line, the outgoing audio went into that one, and
+    // no RTP ever left the device (Linux app: nobody heard it). So on such a
+    // GStreamer the expected transceiver gets a placeholder that cannot
+    // intersect for the request; the real preferences are set again below.
+    guint gstMajor = 0, gstMinor = 0, gstMicro = 0, gstNano = 0;
+    gst_version(&gstMajor, &gstMinor, &gstMicro, &gstNano);
+    bool invertedPadMatch = gstMajor == 1 && gstMinor < 25;
+    if (invertedPadMatch && expectedTransceiver) {
+        GstWebRTCRTPTransceiverDirection direction;
+        g_object_get(expectedTransceiver.get(), "direction", &direction, nullptr);
+        if (direction == GST_WEBRTC_RTP_TRANSCEIVER_DIRECTION_SENDRECV || direction == GST_WEBRTC_RTP_TRANSCEIVER_DIRECTION_SENDONLY) {
+            auto placeholder = adoptGRef(gst_caps_new_simple("application/x-rtp", "media", G_TYPE_STRING, kind == GST_WEBRTC_KIND_VIDEO ? "video" : "audio",
+                "encoding-name", G_TYPE_STRING, "X-AREGOLAND-NO-MATCH", nullptr));
+            g_object_set(expectedTransceiver.get(), "codec-preferences", placeholder.get(), nullptr);
+            GST_DEBUG_OBJECT(m_pipeline.get(), "GStreamer %u.%u: placeholder preferences on %" GST_PTR_FORMAT " for the pad request", gstMajor, gstMinor, expectedTransceiver.get());
+        } else
+            invertedPadMatch = false;
+    } else
+        invertedPadMatch = false;
+
     auto padTemplate = gst_element_get_pad_template(m_webrtcBin.get(), "sink_%u");
     auto sinkPad = adoptGRef(gst_element_request_pad(m_webrtcBin.get(), padTemplate, nullptr, caps.get()));
 
@@ -1257,6 +1284,11 @@
     GRefPtr<GstWebRTCRTPTransceiver> transceiver;
     g_object_get(sinkPad.get(), "transceiver", &transceiver.outPtr(), nullptr);
     g_object_set(transceiver.get(), "codec-preferences", caps.get(), nullptr);
+    // Aregoland 5133: a placeholder never stays behind, wherever the pad went.
+    if (invertedPadMatch && transceiver.get() != expectedTransceiver.get()) {
+        GST_WARNING_OBJECT(m_pipeline.get(), "Sink pad went to %" GST_PTR_FORMAT " instead of %" GST_PTR_FORMAT, transceiver.get(), expectedTransceiver.get());
+        g_object_set(expectedTransceiver.get(), "codec-preferences", caps.get(), nullptr);
+    }
     return sinkPad;
 }
 
PATCH
log "patched (pad-1.24)"

patch -d "$SRC" -p1 --forward --no-backup-if-mismatch >"$WORK/patch-ls.log" 2>&1 <<'PATCH' || { cat "$WORK/patch-ls.log"; fail "our ls-wal patch does not apply"; }
--- a/Source/WebKit/NetworkProcess/storage/SQLiteStorageArea.cpp
+++ b/Source/WebKit/NetworkProcess/storage/SQLiteStorageArea.cpp
@@ -125,7 +125,10 @@
         return true;
     }
 
-    return !statement->columnInt(0);
+    // Aregoland 5342: no read transaction stays open behind this count.
+    bool empty = !statement->columnInt(0);
+    statement->reset();
+    return empty;
 }
 
 void SQLiteStorageArea::clear()
@@ -291,8 +294,17 @@
         }
 
         result = statement->step();
-        if (result == SQLITE_ROW)
-            return statement->columnBlobAsString(0);
+        if (result == SQLITE_ROW) {
+            // Aregoland 5342: the scope that resets this cached statement ends
+            // before step(), so a statement left on a row kept its read
+            // transaction open until the next read of a large value - in an
+            // app that overwrites one, for the connection's whole life. No
+            // checkpoint could pass that reader and the WAL grew without
+            // bound (1.6 GB after eight days). Reset once the value is copied.
+            String value = statement->columnBlobAsString(0);
+            statement->reset();
+            return value;
+        }
     }
 
     if (result != SQLITE_DONE) {
PATCH
log "patched (ls-wal)"

# Ubuntu's compiler flags (hardening, no LTO), without debug info — the
# shipped library is stripped anyway, and the info would take ~10 GB here.
export DEB_BUILD_MAINT_OPTIONS="hardening=+all optimize=-lto"
eval "$(dpkg-buildflags --export=sh)"
CFLAGS="$CFLAGS -g0"
CXXFLAGS="$CXXFLAGS -g0"
# CMake does not read CPPFLAGS — Debian's dh_auto_configure folds them into
# CFLAGS/CXXFLAGS, and so must we. Without -DNDEBUG WebKit compiles its
# assertions in (ASSERT_ENABLED = !NDEBUG; CMAKE_*_FLAGS_RELEASE is emptied
# above like Ubuntu does, so CMake adds no -DNDEBUG of its own): the first
# build (19.10) aborted its web process on „ASSERTION FAILED:
# !descendantDependentFlagsAreDirty()“ right after the first frame (3425aw).
CPPFLAGS="$CPPFLAGS -DNDEBUG -DG_DISABLE_CAST_CHECKS"
CFLAGS="$CPPFLAGS $CFLAGS"
CXXFLAGS="$CPPFLAGS $CXXFLAGS"
export CFLAGS CXXFLAGS CPPFLAGS LDFLAGS

cmake -S "$SRC" -B "$WORK/build" -G Ninja \
	-DCMAKE_BUILD_TYPE=Release \
	-DCMAKE_C_COMPILER=clang -DCMAKE_CXX_COMPILER=clang++ \
	-DCMAKE_C_FLAGS_RELEASE="" -DCMAKE_CXX_FLAGS_RELEASE="" \
	-DCMAKE_INSTALL_PREFIX=/usr \
	-DCMAKE_INSTALL_LIBDIR="lib/$ARCH_DIR" \
	-DCMAKE_INSTALL_LIBEXECDIR="lib/$ARCH_DIR" \
	-DCMAKE_INSTALL_SYSCONFDIR=/etc \
	-DCMAKE_INSTALL_LOCALSTATEDIR=/var \
	-DCMAKE_BUILD_WITH_INSTALL_RPATH=ON \
	-DPORT=GTK \
	-DUSE_GTK4=OFF -DUSE_SOUP2=OFF \
	-DUSE_LIBBACKTRACE=OFF \
	-DUSE_SYSPROF_CAPTURE=ON \
	-DDEBUG_FISSION=OFF \
	-DENABLE_MINIBROWSER=OFF \
	-DENABLE_WEBDRIVER=OFF \
	-DENABLE_DOCUMENTATION=OFF \
	-DENABLE_INTROSPECTION=OFF \
	-DENABLE_BUBBLEWRAP_SANDBOX=ON \
	-DENABLE_SPEECH_SYNTHESIS=OFF \
	-DUSE_AVIF=OFF -DUSE_JPEGXL=OFF \
	-DUSE_GSTREAMER_TRANSCODER=OFF \
	-DENABLE_MEDIA_STREAM=ON \
	-DENABLE_WEB_RTC=ON \
	-DUSE_GSTREAMER_WEBRTC=ON \
	-DUSE_LIBRICE=OFF \
	>"$WORK/configure.log" 2>&1 || { tail -n 60 "$WORK/configure.log"; fail "cmake configure"; }
log "configured"

SECONDS=0
ninja -C "$WORK/build" -j "$JOBS" >"$WORK/build.log" 2>&1 || { tail -n 80 "$WORK/build.log"; fail "ninja build"; }
log "built in $((SECONDS / 60)) min"

DESTDIR="$DEST.tmp" ninja -C "$WORK/build" install >"$WORK/install.log" 2>&1 || { tail -n 40 "$WORK/install.log"; fail "install"; }
TMP_LIB="$DEST.tmp/usr/lib/$ARCH_DIR"
[ -f "$TMP_LIB/libwebkit2gtk-4.1.so.0" ] || fail "no libwebkit2gtk-4.1.so.0 in the install"
[ -f "$TMP_LIB/libjavascriptcoregtk-4.1.so.0" ] || fail "no libjavascriptcoregtk-4.1.so.0 in the install"
[ -x "$TMP_LIB/webkit2gtk-4.1/WebKitWebProcess" ] || fail "no WebKitWebProcess in the install"
# Ubuntu's library has no `webrtcbin` in it (measured: 0); ours must.
grep -q webrtcbin <<<"$(strings -n 6 "$TMP_LIB/libwebkit2gtk-4.1.so.0")" || fail "the built library has no GStreamer WebRTC in it"
# A release build: debug assertions compiled out (3425aw). The report function
# („ASSERTION FAILED") is in every build; an ASSERT's own text is only in one
# with NDEBUG missing — Ubuntu's library has none of this one, the first build
# had two.
if grep -q 'descendantDependentFlagsAreDirty' <<<"$(strings -n 6 "$TMP_LIB/libwebkit2gtk-4.1.so.0")"; then fail "the built library has debug assertions compiled in (NDEBUG missing)"; fi

# The page check: our library in a headless WebKit says RTCPeerConnection,
# a data channel carries 8 MB without its sender waiting forever, and audio
# goes out both ways (5133).
if command -v xvfb-run >/dev/null && python3 -c 'import gi' 2>/dev/null; then
	# (No sandbox for this one probe: it would not bind the cache folder, and
	# the helper process must load our library through LD_LIBRARY_PATH.)
	got="$(LD_LIBRARY_PATH="$TMP_LIB" WEBKIT_DISABLE_SANDBOX_THIS_IS_DANGEROUS=1 timeout 180 xvfb-run -a python3 "$(dirname "$0")/probe-webrtc.py" 2>/dev/null | tail -n 1 || true)"
	log "probe: $got"
	case "$got" in *'"pc":"function"'*) ;; *) fail "probe: RTCPeerConnection missing with our library" ;; esac
	# 8 MB over a data channel with the app's own wait (3425bb, probe-webrtc.py).
	case "$got" in *'"flow":"ok"'*) ;; *) fail "probe: the data channel stalls with our library" ;; esac
	# Audio out of both ends of a line, the track added before the offer (5133).
	case "$got" in *'"audio":"ok"'*) ;; *) fail "probe: no audio leaves a peer with our library" ;; esac
	# A localStorage WAL that a checkpoint can empty again (5342, probe-webrtc.py).
	case "$got" in *'"ls":"ok"'*) ;; *) fail "probe: the localStorage WAL cannot be checkpointed with our library" ;; esac
else
	log "probe skipped (no xvfb-run or python3-gi)"
fi

printf 'version %s\nbuilt %s\nflags WEB_RTC GSTREAMER_WEBRTC MEDIA_STREAM\nmark %s\n' "$VERSION" "$(date -u +%FT%TZ)" "$BUILD_MARK" >"$DEST.tmp/READY"
rm -rf "$DEST"
mv "$DEST.tmp" "$DEST"
ln -sfn "$VERSION" "$CACHE/current.new"
mv -T "$CACHE/current.new" "$CACHE/current"
log "current -> $VERSION"

# Room: the work tree is ~15 GB; keep the current version and the one before.
rm -rf "$WORK"
# Only finished version folders count (they carry READY) — never bin/ (root's
# copy of these scripts) or work/ (first run, 19.10: the old loop tried bin/).
# An `if`, not `&&`: a false test as the loop's last command fails the whole
# pipeline under pipefail (second run, 19.10: built fine, unit ended red).
ls -1dt "$CACHE"/*/ 2>/dev/null | while read -r dir; do
	if [ -f "${dir}READY" ]; then printf '%s\n' "$dir"; fi
done | tail -n +3 | while read -r old; do
	log "removing old $old"
	rm -rf "$old"
done
log "done"
