#!/bin/bash
# 3642m (card 0.133): does webrtc-rs 0.12 (the CLI's WebRTC library) finish DTLS
# with the Linux app's GStreamer webrtcbin? Both engines on this host (the Linux
# VM), SDP via files, every role:
#   0 control: webrtc-rs <-> webrtc-rs (offer actpass; an offer with active is
#     answered „active" by webrtc-rs 0.12 while it runs as DTLS server)
#   A webrtcbin offers (actpass), webrtc-rs answers as DTLS client — the CLI as answerer
#   B webrtc-rs offers with a=setup:active, webrtcbin answers — the CLI as offerer
#   C webrtcbin offers, webrtc-rs answers as DTLS server (its SettingEngine switch)
#   D control: webrtcbin <-> webrtcbin
# GStreamer's plugins are the ones of the installed Linux test app's AppImage
# (card 4.126), its typelibs are fetched without root. Traces:
# RUST_LOG=webrtc_dtls=trace, GST_DEBUG dtls*:6, webrtcbin:4 — in $KZ_RESULT/<case>/.
#
# The sent folder holds this job, devices/dtls/gst_side.py and the probe binary
# at probe/dtls-probe, built static on a seat (the VM has no Rust):
#   cd core/cli && RUSTFLAGS="-C target-feature=+crt-static" cargo build --release \
#     --example dtls_probe --target x86_64-unknown-linux-gnu
#   kz-device linux start <small folder> dtls-probe
# Measured 24.10.2026 (WebKitGTK 2.52.6 AppImage plugins, GStreamer 1.24.2):
# A, B, C and D open the channel in 0.8–1.7 s; A negotiates
# TLS_ECDHE_RSA_WITH_AES_128_GCM_SHA256 with SRTP_AES128_CM_SHA1_80.
set +e
chmod +x "$KZ_SRC/probe/dtls-probe"
R="$KZ_RESULT"; mkdir -p "$R"
# The VM lacks the GstWebRTC/GstSdp typelibs (gir1.2-gst-plugins-bad/-base): fetched as
# packages without root and unpacked here; only GI_TYPELIB_PATH points at them.
T="$KZ_SRC/typelib"; mkdir -p "$T"; ( cd "$T" && apt-get download gir1.2-gst-plugins-bad-1.0 gir1.2-gst-plugins-base-1.0 >/dev/null 2>&1; for d in *.deb; do dpkg -x "$d" .; done )
export GI_TYPELIB_PATH="$(dirname "$(find "$T" -name 'GstWebRTC-1.0.typelib' | sed -n 1p)"):/usr/lib/x86_64-linux-gnu/girepository-1.0"
echo "typelibs: $GI_TYPELIB_PATH"; ls "$T"/*.deb 2>&1
python3 -c 'import gi; gi.require_version("GstWebRTC","1.0"); gi.require_version("GstSdp","1.0"); from gi.repository import GstWebRTC, GstSdp' 2>&1 && echo "gi webrtc ok" || echo "NO python gi GstWebRTC"
gst-inspect-1.0 --version 2>/dev/null | sed -n 1,2p
# The Linux app's own GStreamer plugins (nice, dtls, srtp, sctp, webrtc) come from its
# AppImage (card 4.126) — extracted here, the installed app is not touched.
AI=$(ls ~/Applications/aregoland-test.AppImage ~/Applications/aregoland-check.AppImage 2>/dev/null | sed -n 1p)
echo "AppImage: $AI"
X="$KZ_SRC/appimage"; mkdir -p "$X"; ( cd "$X" && "$AI" --appimage-extract >/dev/null 2>&1 )
PL=$(dirname "$(find "$X/squashfs-root" -name 'libgstnice.so' | sed -n 1p)")
echo "plugins: $PL"; ls "$PL" | grep -E "nice|dtls|srtp|sctp|webrtc" | tr '\n' ' '; echo
export GST_PLUGIN_PATH="$PL"
gst-inspect-1.0 nicesrc >/dev/null 2>&1 && echo "nicesrc ok" || echo "nicesrc MISSING"
gst-inspect-1.0 dtls 2>/dev/null | grep -E "Filename|Version" | sed -n 1,2p
export GST_DEBUG='dtlsconnection:6,dtlsagent:6,dtlstransport:6,dtlsdec:5,dtlsenc:5,webrtcbin:4,webrtcice:4'
export GST_DEBUG_NO_COLOR=1
export RUST_LOG='webrtc_dtls=trace,webrtc=info,webrtc_ice=info'
run() { # name, cmd1 (writes first), cmd2
  local n=$1; local x="$R/$n"; rm -rf "$x"; mkdir -p "$x"
  ( cd "$x" && eval "$3" > "$x/second.log" 2>&1 ) &
  local pid=$!
  sleep 0.5
  ( cd "$x" && eval "$2" > "$x/first.log" 2>&1 )
  wait $pid
  echo "== $n"; grep -h RESULT "$x"/*.log
}
P="$KZ_SRC/probe/dtls-probe"; G="python3 $KZ_SRC/devices/dtls/gst_side.py"
run 0-rs-rs      "$P offer . keep"    "$P answer . keep"
run A-gst-off    "$G offer ."         "$P answer . keep"
run B-rs-off     "$P offer . active"  "$G answer ."
run C-rs-server  "$G offer ."         "PROBE_DTLS_SERVER=1 $P answer . keep"
run D-gst-gst    "$G offer ."         "$G answer ."
echo "== DTLS lines (A)"; grep -hiE "ssl|alert|handshake|cipher|ClientHello|ServerHello|flight|srtp|error" "$R/A-gst-off/"*.log | sed -n 1,60p
echo "== DTLS lines (B)"; grep -hiE "ssl|alert|handshake|cipher|ClientHello|ServerHello|flight|srtp|error" "$R/B-rs-off/"*.log | sed -n 1,60p
