#!/usr/bin/env bash
# GStreamer's PulseAudio plugin for the Linux AppImage, with upstream's fix (7125).
#
# THE CAUSE. All sound outputs of a process share one PulseAudio main loop; the last
# one switched off frees it. `pulsesink` in GStreamer 1.24.2 (Ubuntu 24.04) uses that
# loop without holding it: while a new sound is still starting, another thread asks the
# output for its formats, and if the page lets go of the sound at that moment, the loop
# is gone. PulseAudio then aborts („Assertion 'm' failed at thread-mainloop.c:176") and
# takes the whole page with it, a running call too. MEASURED 28.12.2026 with the app's
# own WebKit, one sound at a time per page: 2 aborts in 146 lines with sounds of 0.25 s,
# 1 in 54 with sounds of 4 s; with this plugin none in 513. A program that does nothing
# but switch the output and ask it ends within 20 s without the fix, and never with it.
#
# THE CURE is upstream's own commit ca8c28a20537 („pulse: improve resilience in races",
# 27.10.2026), beside this file. It fits 1.24.2 unchanged. Ubuntu does not patch this
# plugin, so upstream's source of the same version is Ubuntu's source.
#
#   build-pulse.sh <dir>     makes <dir> anew: links to the system's plugins, and this
#                            one built (takes seconds)
#
# The caller hands <dir> to the bundler as GSTREAMER_PLUGINS_DIR (release.sh,
# scripts/seat-build.sh). `appimage.files` in tauri.conf.json would not do: the bundler
# copies every plugin of its folder over whatever lies in the AppImage already.
#
# Downloads (pinned source, PulseAudio's headers) stay in ~/.cache/aregoland-pulse.
set -euo pipefail

OUT="${1:?usage: build-pulse.sh <dir>}"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
GST_VERSION=1.24.2
SHA256=6e347c72d4b8b2886d890ffe9f6767a9edb02f201588e8c3a572dcd08d9852bd
CACHE="${XDG_CACHE_HOME:-${HOME}/.cache}/aregoland-pulse"
LIBDIR="/usr/lib/$(dpkg-architecture -qDEB_HOST_MULTIARCH)"
log() { printf '[pulse] %s\n' "$*"; }
fail() { log "ERROR: $*" >&2; exit 1; }

have="$(pkg-config --modversion gstreamer-1.0)" || fail "no GStreamer headers"
# A newer Ubuntu may carry the fix already: look before moving the number.
[[ "${have}" == "${GST_VERSION}" ]] || fail "GStreamer is ${have} here, this plugin is ${GST_VERSION}: does ${have} have commit ca8c28a20537? Then drop desktop/linux-pulse, else set the new version and hash"

WORK="$(mktemp -d)"
trap 'rm -rf "${WORK}"' EXIT
mkdir -p "${CACHE}"

name="gst-plugins-good-${GST_VERSION}"
tarball="${CACHE}/${name}.tar.xz"
if ! sha256sum --status -c - <<<"${SHA256}  ${tarball}" 2>/dev/null; then
  curl -fsSL --retry 5 --retry-all-errors --max-time 300 -o "${WORK}/src.tar.xz" \
    "https://gstreamer.freedesktop.org/src/gst-plugins-good/${name}.tar.xz" || fail "source not reachable"
  sha256sum --status -c - <<<"${SHA256}  ${WORK}/src.tar.xz" || fail "the source has another checksum"
  mv "${WORK}/src.tar.xz" "${tarball}"
fi
tar -C "${WORK}" -xJf "${tarball}" "${name}/ext/pulse" "${name}/gst-libs/gst/glib-compat-private.h"
SRC="${WORK}/${name}"
patch -d "${SRC}" -p3 --forward --no-backup-if-mismatch <"${HERE}/pulse-races.patch" >"${WORK}/patch.log" 2>&1 \
  || { cat "${WORK}/patch.log"; fail "the patch does not apply"; }

# Only PulseAudio's headers are missing on the build server; the library is there.
if ! compgen -G "${CACHE}/libpulse-dev_*.deb" >/dev/null; then
  ( cd "${WORK}" && apt-get download libpulse-dev ) >"${WORK}/apt.log" 2>&1 || { cat "${WORK}/apt.log"; fail "libpulse-dev"; }
  mv "${WORK}"/libpulse-dev_*.deb "${CACHE}/"
fi
dpkg-deb -x "$(compgen -G "${CACHE}/libpulse-dev_*.deb" | tail -n 1)" "${WORK}/pulse"

mkdir -p "${WORK}/conf"
# The package name is the mark release.sh looks for in the AppImage.
cat >"${WORK}/conf/config.h" <<CONF
#define PACKAGE "gst-plugins-good"
#define VERSION "${GST_VERSION}"
#define PACKAGE_VERSION "${GST_VERSION}"
#define GST_LICENSE "LGPL"
#define GST_PACKAGE_NAME "GStreamer Good Plugins, AREGOLAND-PULSE-RACES"
#define GST_PACKAGE_ORIGIN "https://gstreamer.freedesktop.org"
#define GETTEXT_PACKAGE "gst-plugins-good-1.0"
#define LOCALEDIR "/usr/share/locale"
#define ENABLE_NLS 1
#define HAVE_UNISTD_H 1
CONF
mods="gstreamer-pbutils-1.0 gstreamer-audio-1.0 gstreamer-base-1.0 gstreamer-1.0"
# shellcheck disable=SC2046,SC2086
gcc -shared -fPIC -O2 -fvisibility=hidden -fstack-protector-strong -D_FORTIFY_SOURCE=2 \
  -DHAVE_CONFIG_H -I"${WORK}/conf" -I"${SRC}/gst-libs" -I"${SRC}/ext/pulse" -I"${WORK}/pulse/usr/include" $(pkg-config --cflags ${mods}) \
  -o "${WORK}/libgstpulseaudio.so" "${SRC}"/ext/pulse/*.c \
  -Wl,-z,relro,-z,now,-z,defs,--as-needed "${LIBDIR}/libpulse.so.0" -Wl,-rpath-link,"${LIBDIR}/pulseaudio" $(pkg-config --libs ${mods}) \
  || fail "compile"
rm -rf "${OUT}"
mkdir -p "${OUT}"
ln -s "${LIBDIR}"/gstreamer-1.0/*.so "${OUT}/"
rm -f "${OUT}/libgstpulseaudio.so"
install -m 0644 "${WORK}/libgstpulseaudio.so" "${OUT}/libgstpulseaudio.so"
log "built ${OUT}/libgstpulseaudio.so (${GST_VERSION} with ca8c28a20537)"
