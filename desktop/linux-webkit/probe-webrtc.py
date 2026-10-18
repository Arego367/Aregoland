# 3425: does the WebKitGTK this process loads give a page RTCPeerConnection?
# Prints one JSON line: {"pc": typeof RTCPeerConnection, "dc": ..., "gum": ...}.
# Used by build-webkit.sh on the freshly built library (headless, xvfb-run).
import gi
gi.require_version("Gtk", "3.0")
gi.require_version("WebKit2", "4.1")
from gi.repository import Gtk, WebKit2, GLib

settings = WebKit2.Settings()
settings.set_property("enable-webrtc", True)
settings.set_property("enable-media-stream", True)
view = WebKit2.WebView(settings=settings)
window = Gtk.OffscreenWindow()
window.add(view)
window.show_all()

def done(webview, result, _data):
    try:
        print(webview.evaluate_javascript_finish(result).to_string())
    except Exception as err:  # noqa: BLE001 — the probe says what failed
        print('{"error": "%s"}' % err)
    Gtk.main_quit()

def loaded(webview, event):
    if event == WebKit2.LoadEvent.FINISHED:
        webview.evaluate_javascript(
            'JSON.stringify({pc: typeof RTCPeerConnection, dc: typeof RTCDataChannel,'
            ' gum: typeof (navigator.mediaDevices && navigator.mediaDevices.getUserMedia)})',
            -1, None, None, None, done, None)

view.connect("load-changed", loaded)
view.load_html("<html><body>probe</body></html>", "https://probe.local/")
GLib.timeout_add_seconds(60, lambda: (print('{"error": "timeout"}'), Gtk.main_quit()))
Gtk.main()
