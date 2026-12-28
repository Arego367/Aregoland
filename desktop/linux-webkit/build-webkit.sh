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
# OUR PATCHES. Ten fixes on top of Ubuntu's source, in the heredocs below.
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
# `screencast` (6842): „Bildschirm teilen" in the Linux app failed, by what
# the app file carries on every computer, not only on the test VM. Five faults of
# WebKit 2.52.6; the first four measured 26.12 with the app's own library and one
# real getDisplayMedia, the „Cancel" and the last one read in the source:
#   - every call to the desktop's portal had 10 ms; a portal just started or a
#     busy computer needs hundreds (149 ms measured): no picker. Now 15 s.
#   - the answer was listened for only after the call returned; an answer that
#     came first was lost and the page waited for good, spinning. Now the
#     answers are collected from the start.
#   - only DMABuf pictures were asked for, which pipewiresrc 1.0 (Ubuntu 24.04)
#     cannot offer: „no more input formats", a live track, never a picture. Now
#     plain memory (1024x768 arrived).
#   - each failure, a „Cancel" too, reached the page as „Invalid constraint".
#     Now a cancel is NotAllowedError, anything else NotReadableError with its reason.
#   - a capture the desktop ended left the last picture standing. Now the track ends.
# The sixth was ours: the build server has no `pipewiresrc`, so the AppImage had
# none. The plugin is fetched below and lies beside the library. It links the
# computer's own libpipewire (AppImages never bundle that one). The shell takes
# its device provider's rank away (linux_webrtc.rs), so camera and microphone
# keep their way.
#
# `live-no-wait` (7068): closing a line could freeze the page for good. Where the
# page is drawn without the compositor (no usable OpenGL, or switched off), the
# video thread waits in triggerRepaint, without a limit, until the page's thread
# has drawn the frame; meanwhile it holds the locks of its stream. The page's
# thread takes just these locks when a line ends: RTCPeerConnection::close() ends
# the tracks, and „no more streams" is handled by decodebin3 on the spot (it shuts a
# pad); prepareForClose() stops the line's own pipeline, one of whose threads may be
# handing an event into that player. Each then waits for the other. Measured 27.12
# with the app's own library, four lines per page, backtraces of all threads: every
# page froze after 0 to 5 lines; with the wait taken out none in 167. A live picture
# (camera, line, shared screen) needs no wait: the next draw takes the newest frame.
# A video file keeps it. Never seen with the compositor on (about 250 lines).
#
# `one-clock` (7127): a call recorded in the Linux app had sound only. Every kind of
# track carries times of its own: the sound of an AudioContext counts from 0, a canvas and
# a received picture from the computer's start (44 hours on the test machine). The
# recorder's muxer writes the earliest first, so the picture never came. Now the recorder
# moves each track onto the time since its first sample. The second fault was at its stop:
# a flush cut the last fragment behind its header, the header then stood in the file twice
# (31 of 31 files), and a file with a picture alone failed at its end („Failed to
# decode"). Without the flush none in 142. Both tried 27.12 with the app's own
# library and a preloaded stand-in. The length in the header stays wrong (the first
# second): it is handed over before the end is known, the app puts it right
# (src/app/lib/mp4-length.ts).
#
# `whole-recording` (7131): now and then a recording was empty or lacked its end. Two faults,
# both measured 28.12 with the app's own library and a preloaded stand-in. One: upstream
# never sets the recorder's `m_eos`, so in used memory it often starts as true; the stop then
# does not wait for the muxer. Of 104 takes of about 1 s 37 held the header only, all with
# the byte set; set to false none of 120. Voice messages lost their last 0.4 s that way (30 of
# 48). Two: GStreamer's uritranscodebin (still so on its main branch) asks whether its input
# is free and links to it without a lock. Sound and picture started in the same moment, both
# took the same input, one stayed unlinked and the muxer waited for it: nothing written, the
# stop takes 2.2 s (7 of 477 takes; 78 of 78 with that gap widened by 20 ms). Now the sound
# starts once the first picture has gone through (0 of 224 widened, 0 of 236 as it is).
# Upstream rewrote the first in 2.54; look at both when the version moves on.
#
# `main-dispose` (7131): now and then the whole page froze for good when a recording ended (its
# AudioContext is closed). RealtimeMediaSource::audioSamplesAvailable holds the lock of its
# observers while the stream source's observer holds the source itself; if the main thread lets
# go of the source just then, the sound thread takes it apart and waits for the lock it holds,
# and AudioContext::close() waits for that thread. Measured 28.12 with backtraces, with the
# app's own library alone too: 6 of 26 pages with up to 20 recordings each. With a preloaded
# stand-in for the cure none in 14; it was needed three times there. Upstream (2.54, main)
# waits for the main thread instead, with the lock still held: the same standstill.
#
# `window-view` (6842): whoever shared ONE window did not see it in their own big view; the
# others did. Three causes, all measured 28.12 with the app's own library, a real
# getDisplayMedia and GNOME's mutter 46.2. One: a window that stands still sends one picture
# only, and the app's view comes after it: empty until the window changes. Now PipeWire's
# source sends the last picture again twice a second (`keepalive-time`). Two: a window comes
# as BGRA with everything around it transparent (a whole screen as BGRx), so the page's own
# colour stood there; the encoder drops the transparency, the others saw black. Now a shared
# picture goes on under the format without it, in the caps and in the buffer's own note: with
# the caps alone (`window-view`, never built) the encoder sent black. Three: GNOME also sends
# notes without a picture for a window (size 0, the pointer moved); a view that got one first
# broke on it and stayed empty for good. Now the last picture goes on in its place. All tried
# with a preloaded stand-in, on the test VM too: 5 of 5 showed the window, 0 of 3 without.
#
# `safe-stats` (7156): reading a call's figures (getStats) now and then ended the web process,
# and with it the call. Two causes, both caught 28.12 in the app's own library.
# One: GStreamer's threads add an incoming stream to `m_trackProcessors` while the page's thread
# walks that table for the figures, without a lock; the key goes in first, so the reader met an
# entry without its object (segfault at 0x48, as on the test machine). With that gap widened by
# 5 ms 5 of 5 pages ended within 3 lines; with a lock around both none in 121 lines, the two
# threads met on every page. `m_inputBuffers` beside it is shared the same way (read in the
# source) and gets a lock too. Two: a line closed while its figures were being gathered; its
# senders have no inner object any more. With the lock alone 10 of 10 pages still ended
# (five backtraces, all there), with both none of 13 in 176 lines.
# Upstream has the second in 2.54, never the first; its main branch has given up this whole WebRTC part for LibWebRTC.
#
# USE_LIBRICE stays off: ICE runs through libnice (the GStreamer `nice`
# plugin), as in every distribution build; librice is not packaged for
# Ubuntu 24.04, and with WebRTC on its default would demand it (first run,
# 19.10: „librice-{io,proto} is needed for USE_LIBRICE“).
#
#   desktop/linux-webkit/build-webkit.sh [--force]
set -euo pipefail

CACHE="${WEBKIT_CACHE:-/mnt/HC_Volume_106260231/cache/webkit-webrtc}"
# 15 GB RAM: the big links need ~2 GB each. Six at once took 12 GB; with an app build beside
# them the computer ran out and the whole build was killed (28.12.2026, after 1 h 45 min).
JOBS="${WEBKIT_JOBS:-5}"
ARCH_DIR="$(dpkg-architecture -qDEB_HOST_MULTIARCH)"
log() { printf '[webkit-webrtc] %s\n' "$*"; }
fail() { log "ERROR: $*" >&2; exit 1; }

# What a finished build says in READY (`mark …`). A cache with another mark is
# built again; cc-action's webkit-build button reads this line from main.
BUILD_MARK='release dc-buffered pad-1.24 ls-wal screencast live-no-wait one-clock whole-recording main-dispose window-view-2 safe-stats'

VERSION="$(dpkg-query -W -f='${Version}' libwebkit2gtk-4.1-0)"
[ -n "$VERSION" ] || fail "libwebkit2gtk-4.1-0 is not installed"
DEST="$CACHE/$VERSION"
LIB="$DEST/usr/lib/$ARCH_DIR"

# `release`: built with NDEBUG (3425aw); `dc-buffered`: our patch is in (3425bb);
# `pad-1.24`: the second one is in (5133); `ls-wal`: the third (5342);
# `screencast`: the fourth, and the PipeWire plugin lies beside the library (6842);
# `live-no-wait`: the fifth (7068); `one-clock`: the sixth (7127);
# `whole-recording`: the seventh, `main-dispose`: the eighth (both 7131);
# `window-view`: the ninth (6842); `safe-stats`: the tenth (7156).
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

patch -d "$SRC" -p1 --forward --no-backup-if-mismatch >"$WORK/patch-sc.log" 2>&1 <<'PATCH' || { cat "$WORK/patch-sc.log"; fail "our screencast patch does not apply"; }
--- a/Source/WebCore/platform/mediastream/gstreamer/DesktopPortal.cpp
+++ b/Source/WebCore/platform/mediastream/gstreamer/DesktopPortal.cpp
@@ -40,6 +40,10 @@
 namespace WebCore {
 
 static const Seconds s_dbusCallTimeout = 10_ms;
+// Aregoland 6842: a portal that has just been started, or a busy computer, answers
+// after hundreds of milliseconds; with 10 ms the picker never came.
+static const Seconds s_screenCastCallTimeout = 15_s;
+static const Seconds s_propertyTimeout = 1_s;
 
 static GRefPtr<GDBusProxy> createDBusProxy(ASCIILiteral interfaceName)
 {
@@ -80,6 +84,7 @@
 DesktopPortalScreenCast::DesktopPortalScreenCast(ASCIILiteral interfaceName, GRefPtr<GDBusProxy>&& proxy)
     : DesktopPortal(interfaceName, WTF::move(proxy))
 {
+    listenForResponses();
 }
 
 DesktopPortal::DesktopPortal(ASCIILiteral interfaceName, GRefPtr<GDBusProxy>&& proxy)
@@ -92,7 +97,7 @@
 {
     auto propertiesResult = adoptGRef(g_dbus_proxy_call_sync(m_proxy.get(), "org.freedesktop.DBus.Properties.Get",
         g_variant_new("(ss)", m_interfaceName.characters(), name.characters()), G_DBUS_CALL_FLAGS_NONE,
-        s_dbusCallTimeout.millisecondsAs<int>(), nullptr, nullptr));
+        s_propertyTimeout.millisecondsAs<int>(), nullptr, nullptr));
     if (propertiesResult) {
         GRefPtr<GVariant> property;
         g_variant_get(propertiesResult.get(), "(v)", &property.outPtr());
@@ -101,21 +106,52 @@
     return nullptr;
 }
 
-void DesktopPortal::waitResponseSignal(CStringView objectPath, ResponseCallback&& callback)
+DesktopPortal::~DesktopPortal()
 {
-    RELEASE_ASSERT(!m_currentResponseCallback);
-    m_currentResponseCallback = WTF::move(callback);
-    auto* connection = g_dbus_proxy_get_connection(m_proxy.get());
-    auto signalId = g_dbus_connection_signal_subscribe(connection, "org.freedesktop.portal.Desktop", "org.freedesktop.portal.Request",
-        "Response", objectPath.utf8(), nullptr, G_DBUS_SIGNAL_FLAGS_NO_MATCH_RULE, reinterpret_cast<GDBusSignalCallback>(+[](GDBusConnection*, const char* /* senderName */, const char* /* objectPath */, const char* /* interfaceName */, const char* /* signalName */, GVariant* parameters, gpointer userData) {
+    if (m_responseSignalId)
+        g_dbus_connection_signal_unsubscribe(g_dbus_proxy_get_connection(m_proxy.get()), m_responseSignalId);
+}
+
+// Aregoland 6842: the portal may answer a request before the call that made it
+// returns. Subscribing only then lost that answer and the page waited for good,
+// so the answers are collected from the start and looked up by their path.
+void DesktopPortal::listenForResponses()
+{
+    m_responses = adoptGRef(g_hash_table_new_full(g_str_hash, g_str_equal, g_free, reinterpret_cast<GDestroyNotify>(g_variant_unref)));
+    m_responseSignalId = g_dbus_connection_signal_subscribe(g_dbus_proxy_get_connection(m_proxy.get()), "org.freedesktop.portal.Desktop", "org.freedesktop.portal.Request",
+        "Response", nullptr, nullptr, G_DBUS_SIGNAL_FLAGS_NO_MATCH_RULE, reinterpret_cast<GDBusSignalCallback>(+[](GDBusConnection*, const char* /* senderName */, const char* objectPath, const char* /* interfaceName */, const char* /* signalName */, GVariant* parameters, gpointer userData) {
             auto& self = *reinterpret_cast<DesktopPortal*>(userData);
-            self.notifyResponse(parameters);
+            g_hash_table_replace(self.m_responses.get(), g_strdup(objectPath), g_variant_ref(parameters));
         }), this, nullptr);
+}
 
-    while (m_currentResponseCallback)
-        g_main_context_iteration(nullptr, false);
-
-    g_dbus_connection_signal_unsubscribe(connection, signalId);
+std::optional<uint32_t> DesktopPortal::waitResponseSignal(CStringView objectPath, ResponseCallback&& callback)
+{
+    RELEASE_ASSERT(!m_isWaitingForResponse);
+    m_isWaitingForResponse = true;
+    GRefPtr<GVariant> parameters;
+    bool portalWasThere = false;
+    while (true) {
+        parameters = static_cast<GVariant*>(g_hash_table_lookup(m_responses.get(), objectPath.utf8()));
+        if (parameters)
+            break;
+        GUniquePtr<char> owner(g_dbus_proxy_get_name_owner(m_proxy.get()));
+        if (owner)
+            portalWasThere = true;
+        else if (portalWasThere)
+            break;
+        g_main_context_iteration(nullptr, TRUE);
+    }
+    m_isWaitingForResponse = false;
+    if (!parameters) {
+        callback(nullptr);
+        return std::nullopt;
+    }
+    g_hash_table_remove(m_responses.get(), objectPath.utf8());
+    uint32_t response = 2;
+    g_variant_get(parameters.get(), "(u@a{sv})", &response, nullptr);
+    callback(parameters.get());
+    return response;
 }
 
 bool DesktopPortalCamera::isCameraPresent()
@@ -205,7 +241,7 @@
 
     GUniqueOutPtr<GError> error;
     auto result = adoptGRef(g_dbus_proxy_call_sync(m_proxy.get(), "CreateSession", g_variant_new("(a{sv})", &options),
-        G_DBUS_CALL_FLAGS_NONE, s_dbusCallTimeout.millisecondsAs<int>(), nullptr, &error.outPtr()));
+        G_DBUS_CALL_FLAGS_NONE, s_screenCastCallTimeout.millisecondsAs<int>(), nullptr, &error.outPtr()));
     if (error) {
         gst_printerrln("Unable to create a Deskop portal session: %s", error->message);
         return { };
@@ -214,7 +250,11 @@
     GUniqueOutPtr<char> objectPathChars;
     g_variant_get(result.get(), "(o)", &objectPathChars.outPtr());
     auto objectPath = GMallocString::unsafeAdoptFromUTF8(WTF::move(objectPathChars));
-    waitResponseSignal(toCStringView(objectPath));
+    auto response = waitResponseSignal(toCStringView(objectPath));
+    if (!response || *response) {
+        gst_printerrln("The Desktop portal opened no session");
+        return { };
+    }
 
     auto sessionPath = makeStringByReplacingAll(objectPath.span(), "/request/"_s, "/session/"_s);
     sessionPath = makeStringByReplacingAll(sessionPath, token, sessionToken);
@@ -245,7 +285,7 @@
 
     GUniqueOutPtr<GError> error;
     auto result = adoptGRef(g_dbus_proxy_call_sync(m_proxy.get(), "SelectSources",
-        g_variant_new("(oa{sv})", m_path.ascii().data(), &options), G_DBUS_CALL_FLAGS_NONE, s_dbusCallTimeout.millisecondsAs<int>(), nullptr, &error.outPtr()));
+        g_variant_new("(oa{sv})", m_path.ascii().data(), &options), G_DBUS_CALL_FLAGS_NONE, s_screenCastCallTimeout.millisecondsAs<int>(), nullptr, &error.outPtr()));
     if (error) {
         gst_printerrln("SelectSources error: %s", error->message);
         return nullptr;
@@ -263,7 +303,7 @@
 
     GUniqueOutPtr<GError> error;
     auto result = adoptGRef(g_dbus_proxy_call_sync(m_proxy.get(), "Start",
-        g_variant_new("(osa{sv})", m_path.ascii().data(), "", &options), G_DBUS_CALL_FLAGS_NONE, s_dbusCallTimeout.millisecondsAs<int>(), nullptr, &error.outPtr()));
+        g_variant_new("(osa{sv})", m_path.ascii().data(), "", &options), G_DBUS_CALL_FLAGS_NONE, s_screenCastCallTimeout.millisecondsAs<int>(), nullptr, &error.outPtr()));
     if (error) {
         gst_printerrln("Start error: %s", error->message);
         return nullptr;
@@ -278,7 +318,7 @@
     g_variant_builder_init(&options, G_VARIANT_TYPE_VARDICT);
     GUniqueOutPtr<GError> error;
     auto result = adoptGRef(g_dbus_proxy_call_with_unix_fd_list_sync(m_proxy.get(), "OpenPipeWireRemote",
-        g_variant_new("(oa{sv})", m_path.ascii().data(), &options), G_DBUS_CALL_FLAGS_NONE, s_dbusCallTimeout.millisecondsAs<int>(), nullptr, &fdList.outPtr(), nullptr, &error.outPtr()));
+        g_variant_new("(oa{sv})", m_path.ascii().data(), &options), G_DBUS_CALL_FLAGS_NONE, s_screenCastCallTimeout.millisecondsAs<int>(), nullptr, &fdList.outPtr(), nullptr, &error.outPtr()));
     if (error) {
         gst_printerrln("Unable to open pipewire remote. Error: %s", error->message);
         return { };
@@ -296,13 +336,9 @@
     nodeData.fd = fd;
     nodeData.path = path();
     nodeData.caps = adoptGRef(gst_caps_new_empty_simple("video/x-raw"));
-    gst_caps_set_features_simple(nodeData.caps.get(), gst_caps_features_new("memory:DMABuf", nullptr));
-
-#if GST_CHECK_VERSION(1, 24, 0)
-    auto fourcc = gst_video_dma_drm_fourcc_from_format(GST_VIDEO_FORMAT_BGRA);
-    auto drmFormat = GMallocString::unsafeAdoptFromUTF8(gst_video_dma_drm_fourcc_to_string(fourcc, 0));
-    gst_caps_set_simple(nodeData.caps.get(), "format", G_TYPE_STRING, "DMA_DRM", "drm-format", G_TYPE_STRING, drmFormat.utf8(), nullptr);
-#endif
+    // Aregoland 6842: upstream asks for DMABuf only. pipewiresrc 1.0 cannot offer that
+    // format (nor can a desktop without DRI3): „no more input formats", a live track and
+    // never a picture. Plain memory is what every compositor offers.
     return nodeData;
 }
 
--- a/Source/WebCore/platform/mediastream/gstreamer/DesktopPortal.h
+++ b/Source/WebCore/platform/mediastream/gstreamer/DesktopPortal.h
@@ -38,19 +38,27 @@
     WTF_DEPRECATED_MAKE_FAST_ALLOCATED(DesktopPortal);
 public:
     DesktopPortal(ASCIILiteral, GRefPtr<GDBusProxy>&&);
-    virtual ~DesktopPortal() = default;
+    virtual ~DesktopPortal();
 
     GRefPtr<GVariant> getProperty(ASCIILiteral name);
 
     using ResponseCallback = CompletionHandler<void(GVariant*)>;
-    void waitResponseSignal(CStringView objectPath, ResponseCallback&& = [](auto*) { });
+    // Aregoland 6842: the portal's response code (0 = done, 1 = the person said no),
+    // std::nullopt when the portal went away.
+    std::optional<uint32_t> waitResponseSignal(CStringView objectPath, ResponseCallback&& = [](auto*) { });
+    bool isWaitingForResponse() const { return m_isWaitingForResponse; }
 
     void notifyResponse(GVariant* parameters) { m_currentResponseCallback(parameters); }
 
 protected:
+    void listenForResponses();
+
     ASCIILiteral m_interfaceName;
     GRefPtr<GDBusProxy> m_proxy;
     ResponseCallback m_currentResponseCallback;
+    GRefPtr<GHashTable> m_responses;
+    unsigned m_responseSignalId { 0 };
+    bool m_isWaitingForResponse { false };
 };
 
 class DesktopPortalCamera : public DesktopPortal {
--- a/Source/WebCore/platform/mediastream/gstreamer/GStreamerCaptureDeviceManager.h
+++ b/Source/WebCore/platform/mediastream/gstreamer/GStreamerCaptureDeviceManager.h
@@ -32,6 +32,7 @@
 #include "GUniquePtrGStreamer.h"
 #include "PipeWireCaptureDevice.h"
 #include "PipeWireCaptureDeviceManager.h"
+#include "RealtimeMediaSource.h"
 #include "RealtimeMediaSourceCenter.h"
 #include "RealtimeMediaSourceFactory.h"
 #include <wtf/Forward.h>
@@ -149,6 +150,8 @@
     Vector<CaptureDevice> m_devices;
 
     HashMap<String, std::unique_ptr<PipeWireNodeData>> m_sessions;
+    // Aregoland 6842: why a capture was not opened, kept for the request that follows its validation.
+    HashMap<String, CaptureSourceError> m_failures;
     RefPtr<DesktopPortalScreenCast> m_portal;
 };
 
--- a/Source/WebCore/platform/mediastream/gstreamer/GStreamerCapturer.cpp
+++ b/Source/WebCore/platform/mediastream/gstreamer/GStreamerCapturer.cpp
@@ -238,7 +238,19 @@
     gst_element_set_start_time(m_pipeline.get(), GST_CLOCK_TIME_NONE);
 
     registerActivePipeline(m_pipeline);
-    connectSimpleBusMessageCallback(pipeline());
+    // Aregoland 6842: a screen that stops coming (the desktop's own „stop sharing", a closed
+    // window) ends the capture; upstream only logged the error and the last picture stood.
+    connectSimpleBusMessageCallback(pipeline(), [weakThis = ThreadSafeWeakPtr { *this }, isScreen = !!m_pipewireDevice](GstMessage* message) {
+        if (!isScreen || (GST_MESSAGE_TYPE(message) != GST_MESSAGE_ERROR && GST_MESSAGE_TYPE(message) != GST_MESSAGE_EOS))
+            return;
+        callOnMainThread([weakThis] {
+            if (RefPtr protectedThis = weakThis.get()) {
+                protectedThis->forEachObserver([](auto& observer) {
+                    observer.captureEnded();
+                });
+            }
+        });
+    });
 
     auto source = createSource();
     auto converter = createConverter();
--- a/Source/WebCore/platform/mediastream/gstreamer/GStreamerDisplayCaptureDeviceManager.cpp
+++ b/Source/WebCore/platform/mediastream/gstreamer/GStreamerDisplayCaptureDeviceManager.cpp
@@ -24,6 +24,7 @@
 #if ENABLE(MEDIA_STREAM) && USE(GSTREAMER)
 #include "GStreamerCaptureDeviceManager.h"
 
+#include "GStreamerCommon.h"
 #include "GStreamerVideoCaptureSource.h"
 #include "PipeWireCaptureDevice.h"
 #include <wtf/UUID.h>
@@ -68,14 +69,33 @@
         return GStreamerVideoCaptureSource::createPipewireSource(WTF::move(pipewireCaptureDevice), WTF::move(hashSalts), constraints);
     }
 
+    // Aregoland 6842: this runs twice per request, first to validate it, then to open it.
+    // What ended the first run is told to the second, so the page learns the reason (and a
+    // „Cancel" stays a cancel) and the picker does not come twice.
+    if (auto failure = m_failures.takeOptional(device.persistentId()))
+        return CaptureSourceOrError(WTF::move(*failure));
+    auto refuse = [&](ASCIILiteral message, MediaAccessDenialReason reason) {
+        CaptureSourceError error { String { message }, reason };
+        m_failures.set(device.persistentId(), error);
+        return CaptureSourceOrError(WTF::move(error));
+    };
+
+    if (m_portal && m_portal->isWaitingForResponse())
+        return refuse("The picker is open already"_s, MediaAccessDenialReason::PermissionDenied);
+
+    ensureGStreamerInitialized();
+    auto factory = adoptGRef(gst_element_factory_find("pipewiresrc"));
+    if (!factory)
+        return refuse("No pipewiresrc: the PipeWire plugin of GStreamer is missing"_s, MediaAccessDenialReason::HardwareError);
+
     if (!m_portal)
         m_portal = DesktopPortalScreenCast::create();
     if (!m_portal)
-        return CaptureSourceOrError({ { }, MediaAccessDenialReason::PermissionDenied });
+        return refuse("The desktop has no screen-cast portal"_s, MediaAccessDenialReason::HardwareError);
 
     auto session = m_portal->createScreencastSession();
     if (!session)
-        return CaptureSourceOrError({ { }, MediaAccessDenialReason::PermissionDenied });
+        return refuse("The desktop portal opened no screen-cast session"_s, MediaAccessDenialReason::HardwareError);
 
     // FIXME: Maybe check this depending on device.type().
     auto outputType = GStreamerDisplayCaptureDeviceManager::PipeWireOutputType::Monitor | GStreamerDisplayCaptureDeviceManager::PipeWireOutputType::Window;
@@ -94,21 +114,26 @@
 
     auto result = session->selectSources(options);
     if (!result)
-        return CaptureSourceOrError({ { }, MediaAccessDenialReason::PermissionDenied });
+        return refuse("The desktop portal took no sources"_s, MediaAccessDenialReason::HardwareError);
 
     GUniqueOutPtr<char> objectPathChars;
     g_variant_get(result.get(), "(o)", &objectPathChars.outPtr());
     auto objectPath = GMallocString::unsafeAdoptFromUTF8(WTF::move(objectPathChars));
-    m_portal->waitResponseSignal(toCStringView(objectPath));
+    auto sourcesResponse = m_portal->waitResponseSignal(toCStringView(objectPath));
+    if (!sourcesResponse || *sourcesResponse)
+        return refuse("The desktop portal refused the sources"_s, MediaAccessDenialReason::HardwareError);
 
     result = session->start();
     if (!result)
-        return CaptureSourceOrError({ { }, MediaAccessDenialReason::PermissionDenied });
+        return refuse("The desktop portal did not start the picker"_s, MediaAccessDenialReason::HardwareError);
 
     std::optional<uint32_t> nodeId;
     g_variant_get(result.get(), "(o)", &objectPathChars.outPtr());
     objectPath = GMallocString::unsafeAdoptFromUTF8(WTF::move(objectPathChars));
-    m_portal->waitResponseSignal(toCStringView(objectPath), [&nodeId](GVariant* parameters) mutable {
+    auto startResponse = m_portal->waitResponseSignal(toCStringView(objectPath), [&nodeId](GVariant* parameters) mutable {
+        if (!parameters)
+            return;
+
         uint32_t portalResponse;
         GRefPtr<GVariant> responseData;
         g_variant_get(parameters, "(u@a{sv})", &portalResponse, &responseData.outPtr());
@@ -134,14 +159,17 @@
         }
     });
 
+    if (startResponse && *startResponse == 1)
+        return refuse("The person closed the picker"_s, MediaAccessDenialReason::PermissionDenied);
+
     if (!nodeId) {
         WTFLogAlways("Unable to retrieve display capture session data");
-        return CaptureSourceOrError({ { } , MediaAccessDenialReason::PermissionDenied });
+        return refuse("The desktop portal named no stream"_s, MediaAccessDenialReason::HardwareError);
     }
 
     auto nodeData = session->openPipewireRemote();
     if (!nodeData)
-        return CaptureSourceOrError({ { }, MediaAccessDenialReason::PermissionDenied });
+        return refuse("The desktop portal opened no PipeWire remote"_s, MediaAccessDenialReason::HardwareError);
 
     nodeData->objectId = *nodeId;
     PipeWireCaptureDevice pipewireCaptureDevice { *nodeData, device.persistentId(), device.type(), device.label(), device.groupId() };
--- a/Source/WebCore/platform/mediastream/gstreamer/GStreamerVideoCaptureSource.cpp
+++ b/Source/WebCore/platform/mediastream/gstreamer/GStreamerVideoCaptureSource.cpp
@@ -203,6 +203,9 @@
 void GStreamerVideoCaptureSource::captureEnded()
 {
     m_capturer->stop();
+    // Aregoland 6842: the page's track ends too.
+    if (m_capturer->isCapturingDisplay())
+        captureFailed();
 }
 
 void GStreamerVideoCaptureSource::captureDeviceUpdated(const GStreamerCaptureDevice& device)
--- a/Source/WebCore/platform/mediastream/gstreamer/PipeWireCaptureDeviceManager.cpp
+++ b/Source/WebCore/platform/mediastream/gstreamer/PipeWireCaptureDeviceManager.cpp
@@ -58,6 +58,13 @@
     callback();
     return;
 #endif
+    // Aregoland 6842: the shell takes the provider's rank away. The app brings the PipeWire
+    // plugin for the screen only; camera and microphone keep their own way.
+    if (m_pipewireDeviceProvider && gst_plugin_feature_get_rank(GST_PLUGIN_FEATURE_CAST(gst_device_provider_get_factory(m_pipewireDeviceProvider.get()))) == GST_RANK_NONE) {
+        callback();
+        return;
+    }
+
     if (!m_pipewireDeviceProvider || !gstObjectHasProperty(GST_OBJECT_CAST(m_pipewireDeviceProvider.get()), "fd"_s)) {
         GST_WARNING("PipeWire Device Provider is missing or too old. Please install PipeWire >= 0.3.64.");
         callback();
--- a/Source/WebCore/platform/mediastream/RealtimeMediaSourceCenter.cpp
+++ b/Source/WebCore/platform/mediastream/RealtimeMediaSourceCenter.cpp
@@ -226,8 +226,14 @@
             continue;
 
         auto sourceOrError = displayCaptureFactory().createDisplayCaptureSource(device, MediaDeviceHashSalts { hashSalts }, &request.videoConstraints, request.pageIdentifier);
-        if (!sourceOrError)
+        if (!sourceOrError) {
+#if USE(GSTREAMER)
+            // Aregoland 6842: opened again when the request is allowed, the device then
+            // says why it failed. Dropped here, every reason became „Invalid constraint".
+            displayDeviceInfo.append({ 0, device });
+#endif
             continue;
+        }
 
         if (auto invalidConstraint = RefPtr { sourceOrError.captureSource }->hasAnyInvalidConstraint(request.videoConstraints)) {
             if (firstInvalidConstraint == MediaConstraintType::Unknown)
PATCH
log "patched (screencast)"

patch -d "$SRC" -p1 --forward --no-backup-if-mismatch >"$WORK/patch-live.log" 2>&1 <<'PATCH' || { cat "$WORK/patch-live.log"; fail "our live-no-wait patch does not apply"; }
--- a/Source/WebCore/platform/graphics/gstreamer/MediaPlayerPrivateGStreamer.cpp
+++ b/Source/WebCore/platform/graphics/gstreamer/MediaPlayerPrivateGStreamer.cpp
@@ -4050,6 +4050,15 @@
         if (m_isBeingDestroyed)
             return;
         m_drawTimer.startOneShot(0_s);
+#if ENABLE(MEDIA_STREAM)
+        // Aregoland 7068: this thread holds the locks of its stream, and the main thread
+        // takes them when a line ends: waiting for it here froze the page. A live
+        // picture needs no wait, the next draw takes the newest frame.
+        if (m_streamPrivate) {
+            GST_TRACE_OBJECT(pipeline(), "AREGOLAND-LIVE-NO-WAIT");
+            return;
+        }
+#endif
         m_drawCondition.wait(m_drawLock);
         return;
     }
PATCH
log "patched (live-no-wait)"

patch -d "$SRC" -p1 --forward --no-backup-if-mismatch >"$WORK/patch-clock.log" 2>&1 <<'PATCH' || { cat "$WORK/patch-clock.log"; fail "our one-clock patch does not apply"; }
--- a/Source/WebCore/platform/mediarecorder/MediaRecorderPrivateGStreamer.cpp
+++ b/Source/WebCore/platform/mediarecorder/MediaRecorderPrivateGStreamer.cpp
@@ -218,10 +218,8 @@
         return;
     }
 
-    GST_DEBUG_OBJECT(m_pipeline.get(), "Flushing");
-    gst_element_send_event(m_pipeline.get(), gst_event_new_flush_start());
-    gst_element_send_event(m_pipeline.get(), gst_event_new_flush_stop(FALSE));
-
+    // Aregoland 7127: upstream flushes here. That cut the muxer's last fragment behind its
+    // header, which then stood in the file twice, and a player failed on it.
     GST_DEBUG_OBJECT(m_pipeline.get(), "Emitting EOS event(s)");
     if (!gst_element_send_event(m_pipeline.get(), gst_event_new_eos())) {
         GST_WARNING_OBJECT(m_pipeline.get(), "EOS event wasn't handled");
@@ -423,6 +421,7 @@
 {
     auto selectedTracks = MediaRecorderPrivate::selectTracks(stream());
     auto* src = WEBKIT_MEDIA_STREAM_SRC(element);
+    webkitMediaStreamSrcStampByArrival(src);
     if (RefPtr audioTrack = selectedTracks.audioTrack.get())
         webkitMediaStreamSrcAddTrack(src, audioTrack.get());
     if (RefPtr videoTrack = selectedTracks.videoTrack.get())
--- a/Source/WebCore/platform/mediastream/gstreamer/GStreamerMediaStreamSource.cpp
+++ b/Source/WebCore/platform/mediastream/gstreamer/GStreamerMediaStreamSource.cpp
@@ -390,7 +390,8 @@
         }
 
         m_hasPushedInitialSample = true;
-        gst_app_src_push_sample(GST_APP_SRC(m_src.get()), sample.get());
+        auto stamped = stampedByArrival(sample);
+        gst_app_src_push_sample(GST_APP_SRC(m_src.get()), stamped.get());
 
         updateStats(sample.get());
     }
@@ -571,6 +572,7 @@
 
     void updateFirstVideoSampleSeenFlag();
     bool receivedAudioSampleBeforeVideo();
+    GRefPtr<GstSample> stampedByArrival(const GRefPtr<GstSample>&);
 
     const GstStructure* stats() const { return m_stats.get(); }
 
@@ -882,6 +884,8 @@
     double m_totalAudioEnergy { 0 };
     unsigned m_audioSamplesCountSinceLastTotalEnergyCalculation { 0 };
     GUniquePtr<GstStructure> m_stats;
+    std::optional<GstClockTimeDiff> m_arrivalOffset;
+    GstClockTime m_stampedEnd { 0 };
 };
 
 struct _WebKitMediaStreamSrcPrivate {
@@ -895,6 +899,9 @@
     Atomic<unsigned> videoPadCounter;
     unsigned groupId;
     bool firstVideoSampleSeen { false };
+    bool stampByArrival { false };
+    Lock firstArrivalLock;
+    std::optional<GstClockTime> firstArrival WTF_GUARDED_BY_LOCK(firstArrivalLock);
 };
 
 enum {
@@ -931,6 +938,51 @@
     return false;
 }
 
+// Aregoland 7127: every kind of track is stamped by a clock of its own (Web Audio from 0, a
+// canvas and a received picture by the system clock). A recorder that puts two of them into
+// one file wrote the earlier one only. So each track is moved onto the time since the
+// recording's first sample, and keeps its own spacing unless it falls out of step.
+GRefPtr<GstSample> InternalSource::stampedByArrival(const GRefPtr<GstSample>& sample)
+{
+    auto parent = m_parent.get();
+    auto buffer = gst_sample_get_buffer(sample.get());
+    if (!parent || !buffer || !GST_BUFFER_PTS_IS_VALID(buffer))
+        return sample;
+
+    auto priv = WEBKIT_MEDIA_STREAM_SRC_CAST(parent.get())->priv;
+    if (!priv->stampByArrival)
+        return sample;
+
+    auto clock = adoptGRef(gst_system_clock_obtain());
+    auto arrival = gst_clock_get_time(clock.get());
+    {
+        Locker locker { priv->firstArrivalLock };
+        if (!priv->firstArrival) {
+            GST_DEBUG_OBJECT(parent.get(), "AREGOLAND-ONE-CLOCK");
+            priv->firstArrival = arrival;
+        }
+        arrival -= *priv->firstArrival;
+    }
+
+    static constexpr GstClockTimeDiff s_outOfStep = 200 * GST_MSECOND;
+    auto presentationTime = static_cast<GstClockTimeDiff>(GST_BUFFER_PTS(buffer));
+    if (!m_arrivalOffset || std::abs(presentationTime + *m_arrivalOffset - static_cast<GstClockTimeDiff>(arrival)) > s_outOfStep)
+        m_arrivalOffset = static_cast<GstClockTimeDiff>(std::max(arrival, m_stampedEnd)) - presentationTime;
+
+    // The same buffer may be on its way to a player or a line, so only a copy is changed.
+    auto stamped = adoptGRef(gst_buffer_copy(buffer));
+    GST_BUFFER_PTS(stamped.get()) = presentationTime + *m_arrivalOffset;
+    if (GST_BUFFER_DTS_IS_VALID(buffer))
+        GST_BUFFER_DTS(stamped.get()) = GST_BUFFER_DTS(buffer) + *m_arrivalOffset;
+    m_stampedEnd = GST_BUFFER_PTS(stamped.get()) + (GST_BUFFER_DURATION_IS_VALID(buffer) ? GST_BUFFER_DURATION(buffer) : 0);
+    return adoptGRef(gst_sample_new(stamped.get(), gst_sample_get_caps(sample.get()), nullptr, nullptr));
+}
+
+void webkitMediaStreamSrcStampByArrival(WebKitMediaStreamSrc* self)
+{
+    self->priv->stampByArrival = true;
+}
+
 void WebKitMediaStreamObserver::activeStatusChanged()
 {
     auto src = m_src.get();
--- a/Source/WebCore/platform/mediastream/gstreamer/GStreamerMediaStreamSource.h
+++ b/Source/WebCore/platform/mediastream/gstreamer/GStreamerMediaStreamSource.h
@@ -54,6 +54,7 @@
 GstElement* webkitMediaStreamSrcNew();
 void webkitMediaStreamSrcSetStream(WebKitMediaStreamSrc*, WebCore::MediaStreamPrivate*, bool isVideoPlayer);
 void webkitMediaStreamSrcAddTrack(WebKitMediaStreamSrc*, WebCore::MediaStreamTrackPrivate*, bool consumerIsVideoPlayer = false);
+void webkitMediaStreamSrcStampByArrival(WebKitMediaStreamSrc*);
 void webkitMediaStreamSrcReplaceTrack(WebKitMediaStreamSrc*, WTF::RefPtr<WebCore::MediaStreamTrackPrivate>&&);
 void webkitMediaStreamSrcConfigureAudioTracks(WebKitMediaStreamSrc*, float volume, bool isMuted, bool isPlaying);
 bool webkitMediaStreamSrcSignalEndOfStream(WebKitMediaStreamSrc*);
PATCH
log "patched (one-clock)"

patch -d "$SRC" -p1 --forward --no-backup-if-mismatch >"$WORK/patch-whole.log" 2>&1 <<'PATCH' || { cat "$WORK/patch-whole.log"; fail "our whole-recording patch does not apply"; }
--- a/Source/WebCore/platform/mediarecorder/MediaRecorderPrivateGStreamer.cpp
+++ b/Source/WebCore/platform/mediarecorder/MediaRecorderPrivateGStreamer.cpp
@@ -422,6 +422,8 @@
     auto selectedTracks = MediaRecorderPrivate::selectTracks(stream());
     auto* src = WEBKIT_MEDIA_STREAM_SRC(element);
     webkitMediaStreamSrcStampByArrival(src);
+    if (selectedTracks.videoTrack)
+        webkitMediaStreamSrcHoldAudioForVideo(src);
     if (RefPtr audioTrack = selectedTracks.audioTrack.get())
         webkitMediaStreamSrcAddTrack(src, audioTrack.get());
     if (RefPtr videoTrack = selectedTracks.videoTrack.get())
--- a/Source/WebCore/platform/mediarecorder/MediaRecorderPrivateGStreamer.h
+++ b/Source/WebCore/platform/mediarecorder/MediaRecorderPrivateGStreamer.h
@@ -84,7 +84,7 @@
     GRefPtr<GstElement> m_sink;
     Condition m_eosCondition;
     Lock m_eosLock;
-    bool m_eos WTF_GUARDED_BY_LOCK(m_eosLock);
+    bool m_eos WTF_GUARDED_BY_LOCK(m_eosLock) { false }; // Aregoland 7131: upstream leaves it unset.
 
     Lock m_dataLock;
     SharedBufferBuilder m_data WTF_GUARDED_BY_LOCK(m_dataLock);
--- a/Source/WebCore/platform/mediastream/gstreamer/GStreamerMediaStreamSource.cpp
+++ b/Source/WebCore/platform/mediastream/gstreamer/GStreamerMediaStreamSource.cpp
@@ -900,6 +900,8 @@
     unsigned groupId;
     bool firstVideoSampleSeen { false };
     bool stampByArrival { false };
+    bool holdAudioForVideo { false };
+    std::atomic<bool> firstVideoSamplePassed { false };
     Lock firstArrivalLock;
     std::optional<GstClockTime> firstArrival WTF_GUARDED_BY_LOCK(firstArrivalLock);
 };
@@ -927,6 +929,9 @@
         return false;
 
     auto src = WEBKIT_MEDIA_STREAM_SRC_CAST(parent.get());
+    if (src->priv->holdAudioForVideo)
+        return !src->priv->firstVideoSamplePassed;
+
     if (src->priv->firstVideoSampleSeen)
         return false;
 
@@ -983,6 +988,15 @@
     self->priv->stampByArrival = true;
 }
 
+// Aregoland 7131: uritranscodebin asks whether its input is free and then links to it, without a
+// lock. Two tracks that start in the same moment both take the same input, one of them is never
+// linked, and the muxer waits for it to the end: an empty file. So a recorder's sound starts only
+// when the first picture has gone through, which is after its link was made.
+void webkitMediaStreamSrcHoldAudioForVideo(WebKitMediaStreamSrc* self)
+{
+    self->priv->holdAudioForVideo = true;
+}
+
 void WebKitMediaStreamObserver::activeStatusChanged()
 {
     auto src = m_src.get();
@@ -1291,6 +1305,9 @@
         return GST_FLOW_EOS;
     }
 
+    if (self->priv->holdAudioForVideo && (gst_stream_get_stream_type(data->stream.get()) & GST_STREAM_TYPE_VIDEO) && !self->priv->firstVideoSamplePassed.exchange(true))
+        GST_DEBUG_OBJECT(self, "AREGOLAND-WHOLE-RECORDING");
+
     GstFlowReturn chainResult = gst_proxy_pad_chain_default(pad, GST_OBJECT_CAST(element), buffer);
     GstFlowReturn result = gst_flow_combiner_update_pad_flow(self->priv->flowCombiner.get(), pad, chainResult);
 
--- a/Source/WebCore/platform/mediastream/gstreamer/GStreamerMediaStreamSource.h
+++ b/Source/WebCore/platform/mediastream/gstreamer/GStreamerMediaStreamSource.h
@@ -55,6 +55,7 @@
 void webkitMediaStreamSrcSetStream(WebKitMediaStreamSrc*, WebCore::MediaStreamPrivate*, bool isVideoPlayer);
 void webkitMediaStreamSrcAddTrack(WebKitMediaStreamSrc*, WebCore::MediaStreamTrackPrivate*, bool consumerIsVideoPlayer = false);
 void webkitMediaStreamSrcStampByArrival(WebKitMediaStreamSrc*);
+void webkitMediaStreamSrcHoldAudioForVideo(WebKitMediaStreamSrc*);
 void webkitMediaStreamSrcReplaceTrack(WebKitMediaStreamSrc*, WTF::RefPtr<WebCore::MediaStreamTrackPrivate>&&);
 void webkitMediaStreamSrcConfigureAudioTracks(WebKitMediaStreamSrc*, float volume, bool isMuted, bool isPlaying);
 bool webkitMediaStreamSrcSignalEndOfStream(WebKitMediaStreamSrc*);
PATCH
log "patched (whole-recording)"

patch -d "$SRC" -p1 --forward --no-backup-if-mismatch >"$WORK/patch-dispose.log" 2>&1 <<'PATCH' || { cat "$WORK/patch-dispose.log"; fail "our main-dispose patch does not apply"; }
--- a/Source/WebCore/platform/mediastream/gstreamer/GStreamerMediaStreamSource.cpp
+++ b/Source/WebCore/platform/mediastream/gstreamer/GStreamerMediaStreamSource.cpp
@@ -1172,6 +1172,20 @@
 
 static void webkitMediaStreamSrcDispose(GObject* object)
 {
+    // Aregoland 7131: a sound thread that hands out its samples holds this element for a moment and,
+    // meanwhile, the lock of its track's observers. When the last other reference goes in that moment,
+    // the element ended here, on that thread, and taking off the observer waited for the same lock:
+    // for good, and the page waited for the thread. So the main thread takes it apart, unawaited.
+    if (!isMainThread()) {
+        DisableMallocRestrictionsForCurrentThreadScope disableMallocRestrictions;
+        GST_DEBUG_OBJECT(object, "AREGOLAND-MAIN-DISPOSE");
+        g_object_ref(object);
+        callOnMainThread([object] {
+            g_object_unref(object);
+        });
+        return;
+    }
+
     auto self = WEBKIT_MEDIA_STREAM_SRC_CAST(object);
     auto priv = self->priv;
 
PATCH
log "patched (main-dispose)"

patch -d "$SRC" -p1 --forward --no-backup-if-mismatch >"$WORK/patch-window.log" 2>&1 <<'PATCH' || { cat "$WORK/patch-window.log"; fail "our window-view patch does not apply"; }
--- a/Source/WebCore/platform/mediastream/gstreamer/GStreamerCapturer.cpp
+++ b/Source/WebCore/platform/mediastream/gstreamer/GStreamerCapturer.cpp
@@ -159,6 +159,10 @@
         auto path = AtomString::number(m_pipewireDevice->objectId());
         // FIXME: The path property is deprecated in favor of target-object but the portal doesn't expose this object.
         g_object_set(m_src.get(), "path", path.string().ascii().data(), "fd", m_pipewireDevice->fd(), nullptr);
+        // Aregoland 6842: a window that stands still sends one picture only, and a view that
+        // comes after it stayed empty. The last picture is sent again twice a second.
+        if (gstObjectHasProperty(GST_OBJECT_CAST(m_src.get()), "keepalive-time"_s))
+            g_object_set(m_src.get(), "keepalive-time", 500, nullptr);
     } else {
         ASSERT(m_device);
         ASSERT(gst_device_has_classes(m_device->device(), GST_ELEMENT_FACTORY_KLASS_SRC));
--- a/Source/WebCore/platform/mediastream/gstreamer/GStreamerVideoCapturer.cpp
+++ b/Source/WebCore/platform/mediastream/gstreamer/GStreamerVideoCapturer.cpp
@@ -55,8 +55,69 @@
     initializeVideoCapturerDebugCategory();
 }
 
+// Aregoland 6842: a desktop hands on a single window with everything around it transparent.
+// The own view was see-through there, while the encoder drops the transparency. A shared
+// screen is never see-through: the same picture under the name of the format without it.
+static GRefPtr<GstSample> withoutTransparency(GRefPtr<GstSample>&& sample)
+{
+    auto* caps = gst_sample_get_caps(sample.get());
+    GstVideoInfo info;
+    if (!caps || !gst_video_info_from_caps(&info, caps))
+        return WTF::move(sample);
+
+    GstVideoFormat opaqueFormat = GST_VIDEO_FORMAT_UNKNOWN;
+    switch (GST_VIDEO_INFO_FORMAT(&info)) {
+    case GST_VIDEO_FORMAT_BGRA:
+        opaqueFormat = GST_VIDEO_FORMAT_BGRx;
+        break;
+    case GST_VIDEO_FORMAT_RGBA:
+        opaqueFormat = GST_VIDEO_FORMAT_RGBx;
+        break;
+    case GST_VIDEO_FORMAT_ARGB:
+        opaqueFormat = GST_VIDEO_FORMAT_xRGB;
+        break;
+    case GST_VIDEO_FORMAT_ABGR:
+        opaqueFormat = GST_VIDEO_FORMAT_xBGR;
+        break;
+    default:
+        return WTF::move(sample);
+    }
+
+    GST_TRACE("AREGOLAND-WINDOW-VIEW: transparency dropped, now %s", gst_video_format_to_string(opaqueFormat));
+    auto opaqueCaps = adoptGRef(gst_caps_copy(caps));
+    gst_caps_set_simple(opaqueCaps.get(), "format", G_TYPE_STRING, gst_video_format_to_string(opaqueFormat), nullptr);
+    // The buffer names its format a second time. Left as it was, no one could open the picture
+    // any more and the encoder sent black. The copy shares the memory and holds the original.
+    auto* original = gst_sample_get_buffer(sample.get());
+    auto buffer = adoptGRef(gst_buffer_copy(original));
+    gst_buffer_add_parent_buffer_meta(buffer.get(), original);
+    if (auto* videoMeta = gst_buffer_get_video_meta(buffer.get()))
+        videoMeta->format = opaqueFormat;
+    return adoptGRef(gst_sample_new(buffer.get(), opaqueCaps.get(), gst_sample_get_segment(sample.get()), nullptr));
+}
+
 void GStreamerVideoCapturer::handleSample(GRefPtr<GstSample>&& sample)
 {
+    if (isCapturingDisplay()) {
+        // Aregoland 6842: a desktop also sends notes without a picture (GNOME for a window, when
+        // only the pointer moves). A view that got one first broke on it and stayed empty for
+        // good. Nothing changed then: the last picture goes on in its place.
+        auto* incoming = gst_sample_get_buffer(sample.get());
+        if (incoming && gst_buffer_get_size(incoming)) {
+            sample = withoutTransparency(WTF::move(sample));
+            m_lastPicture = sample;
+        } else {
+            if (!m_lastPicture)
+                return;
+            auto* lastBuffer = gst_sample_get_buffer(m_lastPicture.get());
+            auto again = adoptGRef(gst_buffer_copy(lastBuffer));
+            gst_buffer_add_parent_buffer_meta(again.get(), lastBuffer);
+            GST_BUFFER_PTS(again.get()) = incoming ? GST_BUFFER_PTS(incoming) : GST_CLOCK_TIME_NONE;
+            GST_BUFFER_DTS(again.get()) = incoming ? GST_BUFFER_DTS(incoming) : GST_CLOCK_TIME_NONE;
+            sample = adoptGRef(gst_sample_new(again.get(), gst_sample_get_caps(m_lastPicture.get()), gst_sample_get_segment(sample.get()), nullptr));
+        }
+    }
+
     VideoFrameTimeMetadata metadata;
     metadata.captureTime = MonotonicTime::now().secondsSinceEpoch();
 
@@ -104,6 +165,7 @@
 void GStreamerVideoCapturer::tearDown(bool disconnectSignals)
 {
     GStreamerCapturer::tearDown(disconnectSignals);
+    m_lastPicture = nullptr; // holds one of the desktop's own buffers
     if (disconnectSignals)
         m_videoSrcMIMETypeFilter = nullptr;
 }
--- a/Source/WebCore/platform/mediastream/gstreamer/GStreamerVideoCapturer.h
+++ b/Source/WebCore/platform/mediastream/gstreamer/GStreamerVideoCapturer.h
@@ -58,6 +58,7 @@
     bool isCapturingDisplay() const;
 
     GRefPtr<GstElement> m_videoSrcMIMETypeFilter;
+    GRefPtr<GstSample> m_lastPicture; // Aregoland 6842, only of a shared screen or window
 
     std::pair<GStreamerCapturer::SinkSignalsHolder, SinkVideoFrameCallback> m_sinkVideoFrameCallback;
     IntSize m_size;
PATCH
log "patched (window-view)"

patch -d "$SRC" -p1 --forward --no-backup-if-mismatch >"$WORK/patch-stats.log" 2>&1 <<'PATCH' || { cat "$WORK/patch-stats.log"; fail "our safe-stats patch does not apply"; }
--- a/Source/WebCore/Modules/mediastream/gstreamer/GStreamerMediaEndpoint.cpp
+++ b/Source/WebCore/Modules/mediastream/gstreamer/GStreamerMediaEndpoint.cpp
@@ -236,6 +236,7 @@
                 return GST_PAD_PROBE_OK;
 
             uint32_t ssrc = gst_rtp_buffer_get_ssrc(rtpBuffer.mappedData());
+            Locker locker { self->m_inputBuffersLock };
             self->m_inputBuffers.add(ssrc, GRefPtr<GstBuffer>(buffer));
             return GST_PAD_PROBE_REMOVE;
         }, self, nullptr);
@@ -262,7 +263,8 @@
         // Workaround for https://gitlab.freedesktop.org/gstreamer/gst-plugins-good/-/issues/914
         g_object_set(element, "rtx-next-seqnum", FALSE, nullptr);
 
-        GST_DEBUG_OBJECT(endPoint->pipeline(), "Creating incoming track processor for SSRC %u", ssrc);
+        GST_DEBUG_OBJECT(endPoint->pipeline(), "Creating incoming track processor for SSRC %u (AREGOLAND-SAFE-STATS)", ssrc);
+        Locker locker { endPoint->m_trackProcessorsLock };
         endPoint->m_trackProcessors.ensure(ssrc, [] {
             return GStreamerIncomingTrackProcessor::create();
         });
@@ -359,7 +361,13 @@
         peerConnectionBackend->tearDown();
     gst_element_set_state(m_pipeline.get(), GST_STATE_NULL);
 
-    m_trackProcessors.clear();
+    // Aregoland 7156: they end after the lock is let go.
+    HashMap<SSRC, RefPtr<GStreamerIncomingTrackProcessor>> endedTrackProcessors;
+    {
+        Locker locker { m_trackProcessorsLock };
+        endedTrackProcessors = std::exchange(m_trackProcessors, { });
+    }
+    endedTrackProcessors.clear();
     m_incomingDataChannels.clear();
     m_remoteStreamsById.clear();
     m_webrtcBin = nullptr;
@@ -1499,11 +1507,14 @@
         // The incoming source bin is not linked yet, so look for a matching upstream track processor.
         GRefPtr<GstPad> pad;
         const auto& trackId = receiver.track().id();
-        for (auto& processor : m_trackProcessors.values()) {
-            if (processor->trackId() != trackId)
-                continue;
-            pad = processor->pad();
-            break;
+        {
+            Locker locker { m_trackProcessorsLock };
+            for (auto& processor : m_trackProcessors.values()) {
+                if (processor->trackId() != trackId)
+                    continue;
+                pad = processor->pad();
+                break;
+            }
         }
         getStats(pad, WTF::move(promise));
         return;
@@ -1650,7 +1661,11 @@
         return;
     }
 
-    auto trackProcessor = m_trackProcessors.get(*ssrc);
+    RefPtr<GStreamerIncomingTrackProcessor> trackProcessor;
+    {
+        Locker locker { m_trackProcessorsLock };
+        trackProcessor = m_trackProcessors.get(*ssrc);
+    }
     trackProcessor->configure(ThreadSafeWeakPtr { *this }, GRefPtr<GstPad>(pad));
 
     auto bin = trackProcessor->bin();
@@ -2525,6 +2540,10 @@
             return nullptr;
 
         for (auto& sender : peerConnectionBackend->connection().getSenders()) {
+            // Aregoland 7156: the line was closed while its figures were being gathered (as upstream in 2.54).
+            if (sender.get().isStopped())
+                continue;
+
             auto& backend = peerConnectionBackend->backendFromRTPSender(sender);
             GUniquePtr<GstStructure> stats, captureStats;
             ASCIILiteral captureStatsName;
@@ -2560,15 +2579,18 @@
         }
     }
 
-    for (auto& processor : m_trackProcessors.values()) {
-        if (pad && pad != processor->pad())
-            continue;
+    {
+        Locker locker { m_trackProcessorsLock };
+        for (auto& processor : m_trackProcessors.values()) {
+            if (pad && pad != processor->pad())
+                continue;
 
-        const auto stats = processor->stats();
-        if (!stats)
-            continue;
+            const auto stats = processor->stats();
+            if (!stats)
+                continue;
 
-        mergeStructureInAdditionalStats(stats);
+            mergeStructureInAdditionalStats(stats);
+        }
     }
 
     bool hasInboundAudioStats = false;
@@ -2903,7 +2925,11 @@
     if (!ssrc)
         return;
 
-    auto buffer = m_inputBuffers.take(*ssrc);
+    GRefPtr<GstBuffer> buffer;
+    {
+        Locker locker { m_inputBuffersLock };
+        buffer = m_inputBuffers.take(*ssrc);
+    }
     if (!buffer)
         return;
 
--- a/Source/WebCore/Modules/mediastream/gstreamer/GStreamerMediaEndpoint.h
+++ b/Source/WebCore/Modules/mediastream/gstreamer/GStreamerMediaEndpoint.h
@@ -34,6 +34,7 @@
 #include <gst/webrtc/webrtc.h>
 #undef GST_USE_UNSTABLE_API
 
+#include <wtf/Lock.h>
 #include <wtf/LoggerHelper.h>
 #include <wtf/ThreadSafeRefCounted.h>
 #include <wtf/glib/GUniquePtr.h>
@@ -219,7 +220,11 @@
     RefPtr<UniqueSSRCGenerator> m_ssrcGenerator;
 
     using SSRC = unsigned;
-    HashMap<SSRC, RefPtr<GStreamerIncomingTrackProcessor>> m_trackProcessors;
+    // Aregoland 7156: GStreamer's threads add to this table while the page's thread walks it for
+    // getStats(). Never call into GStreamer's streaming with the lock held: a new stream takes it
+    // with the locks of rtpbin held.
+    Lock m_trackProcessorsLock;
+    HashMap<SSRC, RefPtr<GStreamerIncomingTrackProcessor>> m_trackProcessors WTF_GUARDED_BY_LOCK(m_trackProcessorsLock);
 
     Vector<String> m_pendingIncomingMediaStreamIDs;
 
@@ -243,7 +248,9 @@
     void updatePtDemuxSrcPadCaps(GstElement*, GstPad*);
 
     // This stores only the first received buffer for each SSRC.
-    HashMap<uint32_t, GRefPtr<GstBuffer>> m_inputBuffers;
+    // Aregoland 7156: every incoming stream has a thread of its own.
+    Lock m_inputBuffersLock;
+    HashMap<uint32_t, GRefPtr<GstBuffer>> m_inputBuffers WTF_GUARDED_BY_LOCK(m_inputBuffersLock);
 
     RTPHeaderExtensionMapping m_rtpHeaderExtensions;
 };
PATCH
log "patched (safe-stats)"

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

# 6842: GStreamer's PipeWire plugin, Ubuntu's own package, unpacked beside the library.
mkdir -p "$WORK/pipewire"
( cd "$WORK/pipewire" && apt-get download gstreamer1.0-pipewire && dpkg-deb -x gstreamer1.0-pipewire_*.deb x ) >"$WORK/pipewire.log" 2>&1 || { cat "$WORK/pipewire.log"; fail "gstreamer1.0-pipewire"; }
install -D -m 0644 "$WORK/pipewire/x/usr/lib/$ARCH_DIR/gstreamer-1.0/libgstpipewire.so" "$TMP_LIB/gstreamer-1.0/libgstpipewire.so" || fail "no libgstpipewire.so in gstreamer1.0-pipewire"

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
