#!/usr/bin/env python3
"""The pieces of linux-media.sh: camera | voice | listen <seconds> [node]."""
import array
import signal
import subprocess
import sys
import tempfile
import time
import wave

RATE = 48000


def pipeline(text: str, props: dict[str, str]) -> None:
    import gi
    gi.require_version("Gst", "1.0")
    from gi.repository import GLib, Gst
    Gst.init(None)
    pipe = Gst.parse_launch(text)
    named = Gst.Structure.new_empty("props")
    for key, value in props.items():
        named.set_value(key, value)
    pipe.get_by_name("out").set_property("stream-properties", named)
    loop = GLib.MainLoop()
    bus = pipe.get_bus()
    bus.add_signal_watch()
    failed = []
    bus.connect("message::error", lambda _, m: (failed.append(m.parse_error()), loop.quit()))
    signal.signal(signal.SIGTERM, lambda *_: loop.quit())
    pipe.set_state(Gst.State.PLAYING)
    GLib.timeout_add(500, lambda: True)  # lets Python see the signal
    loop.run()
    pipe.set_state(Gst.State.NULL)
    if failed:
        sys.exit(str(failed[0]))


def camera() -> None:
    pipeline(
        "videotestsrc is-live=true pattern=smpte horizontal-speed=12"
        " ! video/x-raw,format=YUY2,width=640,height=360,framerate=15/1 ! pipewiresink name=out mode=provide",
        {"media.class": "Video/Source", "media.role": "Camera", "node.name": "kz-cam", "node.description": "KZ Testkamera"},
    )


def voice() -> None:
    # PipeWire joins a player to a loudspeaker only, never to a microphone: joined here.
    link = subprocess.Popen(
        ["bash", "-c", "for c in FL FR; do for _ in $(seq 40); do"
         " pw-link kz-voice:output_$c kz-mic:input_$c 2>/dev/null && break; sleep 0.25; done; done; pw-link -l"])
    pipeline(
        "audiotestsrc is-live=true wave=ticks freq=660 volume=0.3 tick-interval=1000000000 sine-periods-per-tick=330"
        " ! audio/x-raw,format=S16LE,rate=48000,channels=2 ! pipewiresink name=out",
        {"media.class": "Stream/Output/Audio", "node.name": "kz-voice", "node.autoconnect": "false"},
    )
    link.wait()


def listen(seconds: float, node: str | None) -> None:
    aim = ["--target", node] if node else ["-P", "{ stream.capture.sink=true }"]
    with tempfile.TemporaryDirectory() as tmp:
        take = subprocess.Popen(
            ["pw-cat", "-r", "--rate", str(RATE), "--channels", "1", "--format", "s16", *aim, f"{tmp}/heard.wav"])
        time.sleep(seconds + 0.5)
        take.send_signal(signal.SIGINT)
        take.wait(5)
        with wave.open(f"{tmp}/heard.wav") as heard:
            sound = array.array("h", heard.readframes(heard.getnframes()))
    out = []
    for at in range(0, len(sound) - RATE // 2, RATE // 2):
        part = sound[at:at + RATE // 2]
        peak = max(max(part), -min(part)) / 32768
        pitch = sum(1 for a, b in zip(part, part[1:]) if a <= 0 < b) * 2
        out.append(f"{peak:.2f}/{pitch} Hz" if peak > 0.01 else "still")
    print(f"heard at {node or 'the loudspeaker'} (peak/pitch per half second):", "  ".join(out) or "no sound came at all")


if __name__ == "__main__":
    what = sys.argv[1] if len(sys.argv) > 1 else ""
    if what == "camera":
        camera()
    elif what == "voice":
        voice()
    elif what == "listen":
        listen(float(sys.argv[2]), sys.argv[3] if len(sys.argv) > 3 else None)
    else:
        sys.exit(__doc__)
