#!/usr/bin/env python3
"""3642m (card 0.133, devices/dtls-probe.sh): GStreamer webrtcbin (the engine of WebKitGTK's WebRTC) as one side
of a data-channel connection; the SDP goes through files in a directory.

  gst_side.py offer  <dir>   writes <dir>/offer.sdp, reads <dir>/answer.sdp
  gst_side.py answer <dir>   reads <dir>/offer.sdp, writes <dir>/answer.sdp
Prints its states with times and one line RESULT <state>."""
import os, sys, time
import gi
gi.require_version('Gst', '1.0'); gi.require_version('GstWebRTC', '1.0'); gi.require_version('GstSdp', '1.0')
from gi.repository import Gst, GstWebRTC, GstSdp, GLib

Gst.init(None)
mode, d = sys.argv[1], sys.argv[2]
t0 = time.time()
def log(*a): print('[%6d ms]' % ((time.time() - t0) * 1000), *a, flush=True)

pipe = Gst.Pipeline.new('p')
w = Gst.ElementFactory.make('webrtcbin', 'w')
w.set_property('bundle-policy', GstWebRTC.WebRTCBundlePolicy.MAX_BUNDLE)
pipe.add(w)
loop = GLib.MainLoop()
done = {'r': None}

def finish(r):
    if done['r'] is None:
        done['r'] = r
        print('RESULT', r, 'after %d ms' % ((time.time() - t0) * 1000), flush=True)
        GLib.timeout_add(300, loop.quit)

def on_state(el, pspec):
    v = el.get_property(pspec.name)
    log(pspec.name, getattr(v, 'value_nick', v))
    if pspec.name == 'connection-state' and getattr(v, 'value_nick', '') == 'failed':
        finish('failed (no channel)')
for p in ('ice-connection-state', 'connection-state', 'ice-gathering-state', 'signaling-state'):
    w.connect('notify::' + p, on_state)

def wire(ch):
    ch.connect('on-open', lambda c: (log('channel open', c.props.label), finish('channel-open')))
    ch.connect('on-error', lambda c, e: log('channel error', e))
w.connect('on-data-channel', lambda el, ch: (log('peer channel', ch.props.label), wire(ch)))

def local_sdp():
    desc = w.get_property('local-description')
    return desc.sdp.as_text()

def when_gathered(then):
    def check():
        st = w.get_property('ice-gathering-state')
        if st == GstWebRTC.WebRTCICEGatheringState.COMPLETE:
            then(); return False
        return True
    GLib.timeout_add(100, check)

def write(name, text):
    with open(os.path.join(d, name + '.tmp'), 'w') as f: f.write(text)
    os.rename(os.path.join(d, name + '.tmp'), os.path.join(d, name))

def wait_for(name, then):
    p = os.path.join(d, name)
    def check():
        if os.path.exists(p):
            text = open(p).read()
            if 'a=fingerprint' in text:
                then(text); return False
        if time.time() - t0 > 60: finish('no-sdp'); return False
        return True
    GLib.timeout_add(200, check)

def parse(text):
    ok, msg = GstSdp.SDPMessage.new_from_text(text)
    return msg

pipe.set_state(Gst.State.PLAYING)

if mode == 'offer':
    ch = w.emit('create-data-channel', 'chat', None)
    wire(ch)
    def on_offer(promise, _):
        reply = promise.get_reply()
        offer = reply.get_value('offer')
        w.emit('set-local-description', offer, Gst.Promise.new())
        def written():
            sdp = local_sdp(); write('offer.sdp', sdp); log('offer written\n' + sdp)
            def got(text):
                log('answer read\n' + text)
                ans = GstWebRTC.WebRTCSessionDescription.new(GstWebRTC.WebRTCSDPType.ANSWER, parse(text))
                w.emit('set-remote-description', ans, Gst.Promise.new())
            wait_for('answer.sdp', got)
        when_gathered(written)
    w.emit('create-offer', None, Gst.Promise.new_with_change_func(on_offer, None))
else:
    def got(text):
        log('offer read\n' + text)
        off = GstWebRTC.WebRTCSessionDescription.new(GstWebRTC.WebRTCSDPType.OFFER, parse(text))
        p1 = Gst.Promise.new(); w.emit('set-remote-description', off, p1); p1.wait()
        log('remote set', p1.get_reply())
        p2 = Gst.Promise.new(); w.emit('create-answer', None, p2); p2.wait()
        reply = p2.get_reply()
        ans = reply.get_value('answer') if reply else None
        if ans is None:
            log('no answer, reply:', reply.to_string() if reply else None); finish('no-answer'); return
        p3 = Gst.Promise.new(); w.emit('set-local-description', ans, p3); p3.wait()
        def written():
            sdp = local_sdp(); write('answer.sdp', sdp); log('answer written\n' + sdp)
        when_gathered(written)
    wait_for('offer.sdp', got)

GLib.timeout_add(35000, lambda: (finish('timeout (no channel)'), False)[1])
loop.run()
pipe.set_state(Gst.State.NULL)
