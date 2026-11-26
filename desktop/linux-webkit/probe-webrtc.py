# 3425: does the WebKitGTK this process loads give a page a working direct line?
# Prints one JSON line: {"pc": typeof RTCPeerConnection, "dc": ..., "gum": ...,
# "flow": "ok" | what stalled}.
# Used by build-webkit.sh on the freshly built library (headless, xvfb-run).
#
# "flow" (3425bb): two peers in the page, 8 MB over one data channel in the
# app's chunk size, paced by the app's own wait (bufferedAmount above 64 000 →
# wait until below 16 000, p2p-manager streamFileChunks). WebKit's unpatched
# GStreamer channel wrapped bufferedAmount to ~4 GB and this wait never ended;
# a build where it does not end within 60 s is no build for the app.
#
# "audio" (5133): a line between two peers, each with a microphone track (the
# mock device) added before the offer, as the app's group call does. With
# GStreamer 1.24 the unpatched WebKit fed the encoded audio into a second
# transceiver without an m-line and not one RTP packet left: "ok" only when
# each side has received audio bytes from the other within 20 s.
#
# "ls" (5342): a 4 KB localStorage value overwritten a few times, as the app
# does with its sealed entries, then a TRUNCATE checkpoint from outside the
# page. Unpatched WebKit keeps a read transaction open after reading a value
# above 1 KB, the checkpoint answers busy and the WAL grows without bound
# (1.6 GB in eight days on the test VM): "ok" only when it passes.
import glob
import json
import os
import sqlite3
import tempfile

import gi
gi.require_version("Gtk", "3.0")
gi.require_version("WebKit2", "4.1")
from gi.repository import Gtk, WebKit2, GLib

FLOW = """
const TOTAL = 8 * 1024 * 1024, CHUNK = 18700;
const out = {pc: typeof RTCPeerConnection, dc: typeof RTCDataChannel,
  gum: typeof (navigator.mediaDevices && navigator.mediaDevices.getUserMedia)};
// 5342 first: it needs no WebRTC, so a library without it still answers.
out.ls = await (async () => {
  try {
    const big = 'y'.repeat(4096);
    for (let i = 0; i < 4; i++) {
      localStorage.setItem('probe-5342', big + i);
      await new Promise(r => setTimeout(r, 700)); // past WebKit's 500 ms commit
    }
    return 'written';
  } catch (e) { return 'localStorage: ' + e.name; }
})();
if (out.pc !== 'function') { out.flow = 'no RTCPeerConnection'; return JSON.stringify(out); }
const a = new RTCPeerConnection(), b = new RTCPeerConnection();
a.onicecandidate = e => e.candidate && b.addIceCandidate(e.candidate);
b.onicecandidate = e => e.candidate && a.addIceCandidate(e.candidate);
const ch = a.createDataChannel('mux', {ordered: true});
let got = 0, maxBuffered = 0;
b.ondatachannel = e => { e.channel.onmessage = m => { got += m.data.length; }; };
await a.setLocalDescription(await a.createOffer());
await b.setRemoteDescription(a.localDescription);
await b.setLocalDescription(await b.createAnswer());
await a.setRemoteDescription(b.localDescription);
await new Promise(r => { ch.onopen = r; });
const n = Math.ceil(TOTAL / CHUNK), str = 'x'.repeat(CHUNK), t0 = Date.now();
const late = () => Date.now() - t0 > 60000;
for (let i = 0; i < n && !late(); i++) {
  ch.send(str);
  maxBuffered = Math.max(maxBuffered, ch.bufferedAmount);
  if (ch.bufferedAmount > 64000) {
    await new Promise(resolve => {
      const check = () => { if (late() || ch.readyState !== 'open' || ch.bufferedAmount < 16000) resolve(); else setTimeout(check, 10); };
      check();
    });
  }
}
while (got < n * CHUNK && !late()) await new Promise(r => setTimeout(r, 50));
while (ch.bufferedAmount > 0 && !late()) await new Promise(r => setTimeout(r, 50));
out.flow = got === n * CHUNK && ch.bufferedAmount === 0 && maxBuffered < 2 ** 31
  ? 'ok' : `stalled: got ${got} of ${n * CHUNK}, bufferedAmount ${ch.bufferedAmount}, max ${maxBuffered}`;
out.ms = Date.now() - t0;
a.close(); b.close();
out.audio = await (async () => {
  let s;
  try { s = await navigator.mediaDevices.getUserMedia({audio: true}); } catch (e) { return 'getUserMedia: ' + e.name; }
  const p = new RTCPeerConnection(), q = new RTCPeerConnection();
  p.onicecandidate = e => e.candidate && q.addIceCandidate(e.candidate);
  q.onicecandidate = e => e.candidate && p.addIceCandidate(e.candidate);
  const s2 = s.clone();
  s.getTracks().forEach(t => p.addTrack(t, s));
  s2.getTracks().forEach(t => q.addTrack(t, s2));
  await p.setLocalDescription(await p.createOffer());
  await q.setRemoteDescription(p.localDescription);
  await q.setLocalDescription(await q.createAnswer());
  await p.setRemoteDescription(q.localDescription);
  const bytes = async pc => {
    let n = 0;
    (await pc.getStats()).forEach(r => { if (r.type === 'inbound-rtp' && r.kind === 'audio') n += r.bytesReceived || 0; });
    return n;
  };
  const t1 = Date.now();
  let there = 0, back = 0;
  while (Date.now() - t1 < 20000) {
    await new Promise(r => setTimeout(r, 500));
    there = await bytes(q); back = await bytes(p);
    if (there > 1000 && back > 1000) break;
  }
  p.close(); q.close();
  [...s.getTracks(), ...s2.getTracks()].forEach(t => t.stop());
  return there > 1000 && back > 1000 ? 'ok' : `there ${there} B, back ${back} B`;
})();
return JSON.stringify(out);
"""

# 5342: a profile of its own, so the localStorage file is known and fresh.
DATA = tempfile.mkdtemp(prefix="probe-webkit-")


def wal_check():
    files = glob.glob(os.path.join(DATA, "**", "*.localstorage"), recursive=True)
    if not files:
        return "no localStorage file under " + DATA
    try:
        db = sqlite3.connect(files[0], timeout=0)
        busy, log, done = db.execute("PRAGMA wal_checkpoint(TRUNCATE)").fetchone()
        db.close()
    except sqlite3.Error as err:
        return "sqlite: %s" % err
    wal = files[0] + "-wal"
    size = os.path.getsize(wal) if os.path.exists(wal) else 0
    return "ok" if not busy and size == 0 else "busy %d, %d of %d frames, wal %d B" % (busy, done, log, size)

settings = WebKit2.Settings()
settings.set_property("enable-webrtc", True)
settings.set_property("enable-media-stream", True)
settings.set_property("enable-mock-capture-devices", True)  # 5133: a microphone without a sound card
manager = WebKit2.WebsiteDataManager(base_data_directory=DATA, base_cache_directory=DATA)
context = WebKit2.WebContext.new_with_website_data_manager(manager)
view = WebKit2.WebView(web_context=context, settings=settings)
# A real window (on xvfb's screen): in an offscreen one WebKit never asked
# for the microphone and getUserMedia hung (5133, measured on the build server).
window = Gtk.Window()
window.add(view)
window.show_all()

def done(webview, result, _data):
    try:
        out = json.loads(webview.call_async_javascript_function_finish(result).to_string())
    except Exception as err:  # noqa: BLE001 — the probe says what failed
        print('{"error": "%s"}' % err)
        Gtk.main_quit()
        return
    if out.get("ls") != "written":
        print(json.dumps(out, separators=(",", ":")))
        Gtk.main_quit()
        return

    def check():
        out["ls"] = wal_check()
        print(json.dumps(out, separators=(",", ":")))
        Gtk.main_quit()
        return False

    GLib.timeout_add(1500, check)  # the last write committed, the page idle

def loaded(webview, event):
    if event == WebKit2.LoadEvent.FINISHED:
        webview.call_async_javascript_function(FLOW, -1, None, None, None, None, done, None)

def allow(_webview, request):
    request.allow()  # the mock microphone (5133)
    return True

view.connect("permission-request", allow)
view.connect("load-changed", loaded)
view.load_html("<html><body>probe</body></html>", "https://probe.local/")
GLib.timeout_add_seconds(130, lambda: (print('{"error": "timeout"}'), Gtk.main_quit()))
Gtk.main()
