#!/usr/bin/env python3
"""The pieces of linux-media.sh: camera <device> | voice | listen <seconds> | listen-at <seconds> <node>."""
import array
import json
import os
import signal
import subprocess
import sys
import tempfile
import time
import wave

RATE = 48000


def pipeline(text: str, props: dict[str, str] | None = None) -> None:
    import gi
    gi.require_version("Gst", "1.0")
    from gi.repository import GLib, Gst
    Gst.init(None)
    pipe = Gst.parse_launch(text)
    if props:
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


def camera(device: str) -> None:
    pipeline(
        "videotestsrc is-live=true pattern=smpte horizontal-speed=12"
        f" ! video/x-raw,format=YUY2,width=640,height=360,framerate=15/1 ! v4l2sink device={device} sync=false")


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


def readings(path: str) -> str:
    with wave.open(path) as heard:
        sound = array.array("h", heard.readframes(heard.getnframes()))
    out = []
    for at in range(0, len(sound) - RATE // 2, RATE // 2):
        part = sound[at:at + RATE // 2]
        peak = max(max(part), -min(part)) / 32768
        pitch = sum(1 for a, b in zip(part, part[1:]) if a <= 0 < b) * 2
        out.append(f"{peak:.2f}/{pitch} Hz" if peak > 0.01 else "still")
    return "  ".join(out) or "no sound came at all"


def recorder(path: str, *aim: str) -> subprocess.Popen:
    return subprocess.Popen(
        ["pw-cat", "-r", "--rate", str(RATE), "--channels", "1", "--format", "s16", *aim, path])


def end(take: subprocess.Popen) -> None:
    take.send_signal(signal.SIGINT)
    take.wait(5)


def listen_at(seconds: float, node: str) -> None:
    with tempfile.TemporaryDirectory() as tmp:
        take = recorder(f"{tmp}/heard.wav", "--target", node)
        time.sleep(seconds + 0.5)
        end(take)
        print(f"heard at {node} (peak/pitch per half second):", readings(f"{tmp}/heard.wav"))


def app_of(pid: str) -> str:
    """Which AppImage a sound comes from: aregoland-test, aregoland-checkapp, aregoland-check."""
    try:
        with open(f"/proc/{int(pid)}/environ", "rb") as env:
            for entry in env.read().split(b"\0"):
                if entry.startswith(b"APPIMAGE="):
                    return os.path.basename(entry[9:].decode()).removesuffix(".AppImage")
    except (OSError, ValueError):
        pass
    return f"process-{pid}"


def playing() -> dict[str, list[int]]:
    """The output ports of every app that plays, by app."""
    text = subprocess.run(["pw-dump"], capture_output=True, text=True, check=True).stdout
    # When something changes while it prints, pw-dump adds a second list with the news.
    dump, at = [], 0
    while at < len(text.rstrip()):
        part, at = json.JSONDecoder().raw_decode(text, at + len(text[at:]) - len(text[at:].lstrip()))
        dump += part
    owner = {}
    for thing in dump:
        props = (thing.get("info") or {}).get("props") or {}
        if props.get("media.class") == "Stream/Output/Audio" and props.get("node.name") != "kz-voice":
            owner[thing["id"]] = app_of(str(props.get("application.process.id", "?")))
    ports: dict[str, list[int]] = {}
    for thing in dump:
        info = thing.get("info") or {}
        node = (info.get("props") or {}).get("node.id")
        if thing.get("type", "").endswith(":Port") and info.get("direction") == "output" and node in owner:
            ports.setdefault(owner[node], []).append(thing["id"])
    return ports


def listen(seconds: float) -> None:
    # The loudspeaker is muted on every test device, and behind the mute there is
    # nothing to hear. So each app is heard at its own streams, before the loudspeaker.
    takes: dict[str, subprocess.Popen] = {}
    joined: set[int] = set()
    until = time.monotonic() + seconds + 0.5
    with tempfile.TemporaryDirectory() as tmp:
        while time.monotonic() < until:
            for app, ports in playing().items():
                ear = f"kz-ear-{app}"
                if app not in takes:
                    takes[app] = recorder(
                        f"{tmp}/{app}.wav", "--target", "0", "-P", json.dumps({"node.name": ear}))
                    time.sleep(0.3)
                for port in ports:
                    if port in joined:
                        continue
                    into = subprocess.run(["pw-link", "-iI"], capture_output=True, text=True).stdout
                    ears = [line.split()[0] for line in into.splitlines() if f" {ear}:" in f" {line.strip()}"]
                    if ears and subprocess.run(["pw-link", str(port), ears[0]], capture_output=True).returncode == 0:
                        joined.add(port)
            time.sleep(0.3)
        for take in takes.values():
            end(take)
        if not takes:
            print("no app plays a sound now")
        for app in sorted(takes):
            print(f"{app} plays (peak/pitch per half second):", readings(f"{tmp}/{app}.wav"))


if __name__ == "__main__":
    what = sys.argv[1] if len(sys.argv) > 1 else ""
    if what == "camera":
        camera(sys.argv[2])
    elif what == "voice":
        voice()
    elif what == "listen":
        listen(float(sys.argv[2]))
    elif what == "listen-at":
        listen_at(float(sys.argv[2]), sys.argv[3])
    else:
        sys.exit(__doc__)
