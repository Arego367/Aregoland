"""The Linux hand (cover sheet 5929): the Ubuntu VM's desktop (the session's DISPLAY).

Loaded by kz-hand for the device `linux`, on the VM itself (laid in ~/kz/hand by
`kz-device linux start <folder> hand install`, or `kz-device linux job hand install`).
No server: every command runs at once in the door's call.

  the window   the app in front, or the one --app names: `aregoland` (the REAL
               app, ~/Applications/aregoland-check.AppImage, found by its
               process) or `aregoland-test` (the test app, window „Aregoland
               Test“, role kind2) or `aregoland-checkapp` (5375j: the second,
               free dev app for checks, ~/Applications/aregoland-checkapp.AppImage,
               window „Aregoland Check“, found by its process; started by
               devices/start-check-app.sh, never kind2's). Pictures, frames and points are in pixels
               of that window, its top left corner 0,0.
  the elements the window's accessibility tree over AT-SPI (gir1.2-atspi-2.0):
               WebKitGTK hands the page's buttons, fields and texts there.
  the hand     xdotool: a tap is a left click, `swipe up|down` the wheel
               (up = to what lies below, as on the Mac), `swipe x1 y1 x2 y2` a
               drag, `type` types into the focus — a text over 40 characters
               goes by the clipboard and Ctrl+V (5665d: a typed 205-character
               code arrived changed).
  covered      6612: a tap by label first asks AT-SPI's hit test what lies
               at the element's centre. WebKitGTK hands the frames of elements
               under an overlay (the test app's run screen over the start page)
               or clipped by a scroll area as if they showed, so the click went
               to what lay over them („Testlauf ansehen“). Covered: scrolled
               (3 tries), then refused, naming the cover; the answer's `hit`
               line names what the hit test found.
  launch       `launch aregoland` = linux-clip.sh front start (`--fresh`:
               front restart): the real app in front, the test app below it,
               never minimised (6140: kind2's calls went red); `launch
               aregoland-test` = linux-clip.sh back. `close aregoland` ends the
               real app and gives the test app back; the test app is never
               ended by a hand — it is a test device's app (kind2).
  pause-test   6315: the one bounded exception — `pause-test <minutes>` (1–15)
               ends the test app for a check that needs kind2's app gone (card
               4 P318: the sender ended while its own Nest carries) and brings
               it back by itself: a timer on the VM (systemd --user, else a
               detached sleeper) runs `kz-hand linux resume-test` when the time
               is up, so a job or seat that dies leaves no test app ended.
               `resume-test` brings it back early. The pause stands in
               ~/kz/hand/test-pause.json; `ping` names it, and every hand
               command resumes a pause that is overdue (a VM restart lost the
               timer). The hand's device hold on `linux` (kz-device) holds
               kind2's partners' reds back meanwhile, as for a held device.

A test tool, never shipped (3273c).
"""
import base64
import json
import os
import subprocess
import time

HAND = os.path.expanduser("~/kz/hand")
REAL = os.path.expanduser("~/Applications/aregoland-check.AppImage")
TEST_APP = os.path.expanduser("~/Applications/aregoland-test.AppImage")
TEST_LOG = os.path.expanduser("~/Applications/aregoland-test.log")
CHECK_APP = os.path.expanduser("~/Applications/aregoland-checkapp.AppImage")
PAUSE_FILE = os.path.join(HAND, "test-pause.json")
PAUSE_MAX_MIN = 15
# a pause this long past its end is resumed by the next hand command (lost timer)
PAUSE_OVERDUE_S = 60
TEST_TITLE = "Aregoland Test"
LONG_TEXT = 40
NODE_CAP = 4000
TREE_SECS = 30.0

XKEYS = {"enter": "Return", "return": "Return", "escape": "Escape", "tab": "Tab",
         "delete": "BackSpace", "backspace": "BackSpace", "space": "space",
         "up": "Up", "down": "Down", "left": "Left", "right": "Right",
         "home": "Home", "end": "End", "pageup": "Prior", "pagedown": "Next"}

# AT-SPI role names → the hands' element types
TYPES = {"push button": "button", "toggle button": "switch", "check box": "check",
         "radio button": "radio", "entry": "field", "password text": "secure",
         "text": "field", "link": "link", "heading": "heading", "label": "text",
         "static": "text", "paragraph": "text", "image": "image", "menu item": "menuitem",
         "list item": "cell", "table cell": "cell", "combo box": "combo",
         "page tab": "tab", "slider": "slider", "dialog": "dialog", "alert": "alert"}
TEXTISH = ("heading", "label", "static", "paragraph", "text", "entry", "password text",
           "section", "list item", "table cell")


class HandError(Exception):
    pass


def env():
    uid = os.getuid()
    run = f"/run/user/{uid}"
    os.environ.setdefault("XDG_RUNTIME_DIR", run)
    if os.path.exists(f"{run}/bus"):
        os.environ.setdefault("DBUS_SESSION_BUS_ADDRESS", f"unix:path={run}/bus")
    if not os.environ.get("DISPLAY"):
        # 7207: the session names its display - :0 after a boot, :1 after a new login
        try:
            out = subprocess.run(["systemctl", "--user", "show-environment"], capture_output=True, text=True, timeout=10).stdout
        except (OSError, subprocess.TimeoutExpired):
            out = ""
        os.environ["DISPLAY"] = next((l[8:] for l in out.splitlines() if l.startswith("DISPLAY=")), "") or ":0"


def log(line):
    try:
        os.makedirs(HAND, exist_ok=True)
        path = os.path.join(HAND, "linux.log")
        if os.path.exists(path) and os.path.getsize(path) > 400_000:
            with open(path, errors="replace") as f:
                keep = f.readlines()[-2000:]
            with open(path, "w") as f:
                f.writelines(keep)
        with open(path, "a") as f:
            f.write(time.strftime("%Y-%m-%d %H:%M:%S ") + line + "\n")
    except OSError:
        pass


def sh(args, timeout=30, check=True):
    try:
        r = subprocess.run(args, capture_output=True, text=True, timeout=timeout)
    except FileNotFoundError:
        raise HandError(f"no {args[0]} on the VM")
    except subprocess.TimeoutExpired:
        raise HandError(f"{args[0]} did not answer in {timeout} s")
    if check and r.returncode != 0:
        raise HandError(f"{' '.join(args[:3])}: {(r.stderr or r.stdout).strip()[:300]}")
    return r.stdout


def xdo(*args, check=True):
    return sh(["xdotool", *[str(a) for a in args]], check=check)


# ── the test app's pause (6315) ─────────────────────────────────────────

def pause_state():
    try:
        with open(PAUSE_FILE) as f:
            st = json.load(f)
        return st if isinstance(st, dict) and isinstance(st.get("until"), (int, float)) else None
    except (OSError, ValueError):
        return None


def hhmm(t):
    return time.strftime("%H:%M:%S", time.localtime(t))


def start_args(pids):
    """The test app's own start words (`--einrichten <role>`, start-test-app),
    read from its processes; only that form is taken over."""
    for p in pids:
        try:
            with open(f"/proc/{p}/cmdline", "rb") as f:
                argv = [a.decode(errors="replace") for a in f.read().split(b"\0") if a]
        except OSError:
            continue
        for i, a in enumerate(argv[1:], 1):
            if a == "--einrichten" and i + 1 < len(argv) and argv[i + 1].replace("-", "").isalnum():
                return ["--einrichten", argv[i + 1]]
            if a.startswith("--einrichten=") and a.split("=", 1)[1].replace("-", "").isalnum():
                return [a]
    return []


def test_log(line):
    try:
        with open(TEST_LOG, "a") as f:
            f.write(f"--- kz-hand {time.strftime('%Y-%m-%d %H:%M:%S %Z')}: {line}\n")
    except OSError:
        pass


def arm_timer(secs):
    """Run `kz-hand linux resume-test` on the VM after secs — systemd --user's
    timer (outlives the hand's call and the job), else a detached sleeper."""
    tool = os.path.join(os.path.dirname(os.path.realpath(__file__)), "kz-hand")
    unit = f"kz-test-pause-{int(time.time())}"
    keep = ["--setenv=KZ_TEST_PAUSE_TIMER=1"] + [f"--setenv={k}={os.environ[k]}" for k in ("DISPLAY", "XDG_RUNTIME_DIR", "DBUS_SESSION_BUS_ADDRESS", "XAUTHORITY", "PATH")
            if os.environ.get(k)]
    # KillMode=process: the app the timer starts stays when its service ends
    r = subprocess.run(["systemd-run", "--user", "--unit", unit, f"--on-active={int(secs)}s", "--collect",
                        "-p", "KillMode=process", *keep, "python3", tool, "linux", "resume-test"],
                       capture_output=True, text=True, timeout=20) if subprocess.run(
        ["which", "systemd-run"], capture_output=True).returncode == 0 else None
    if r is not None and r.returncode == 0:
        return {"unit": unit}
    why = (r.stderr or r.stdout).strip()[:200] if r is not None else "no systemd-run"
    p = subprocess.Popen(["sh", "-c", f'sleep {int(secs)}; KZ_TEST_PAUSE_TIMER=1 exec python3 "$0" linux resume-test', tool],
                         stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                         start_new_session=True)
    return {"sleeper": p.pid, "why": why}


def disarm_timer(st):
    if st.get("unit"):
        sh(["systemctl", "--user", "stop", f"{st['unit']}.timer"], timeout=15, check=False)
    if st.get("sleeper"):
        try:
            os.killpg(st["sleeper"], 15)
        except OSError:
            pass


def pause_test(minutes):
    if not os.path.exists(TEST_APP):
        raise HandError(f"no {TEST_APP} on the VM")
    st = pause_state()
    if st:
        raise HandError(f"the test app is paused already until {hhmm(st['until'])} — resume-test first")
    pids = app_pids(TEST_APP)
    if not pids:
        raise HandError("the test app does not run — nothing to pause (start-test-app kind2 brings it)")
    args = start_args(pids)
    secs = minutes * 60
    # the timer first: a hand that dies after the end below still brings it back
    timer = arm_timer(secs)
    until = time.time() + secs
    os.makedirs(HAND, exist_ok=True)
    with open(PAUSE_FILE, "w") as f:
        json.dump({"since": time.time(), "until": until, "args": args, **timer}, f)
    test_log(f"pause-test: the test app (kind2) ended for {minutes} min, back by itself at {hhmm(until)}")
    for p in pids:
        try:
            os.kill(p, 15)
        except OSError:
            pass
    for _ in range(10):
        if not app_pids(TEST_APP):
            break
        time.sleep(1)
    left = app_pids(TEST_APP)
    for p in left:
        try:
            os.kill(p, 9)
        except OSError:
            pass
    how = f"timer {timer['unit']}" if timer.get("unit") else f"detached sleeper {timer['sleeper']} (systemd-run: {timer['why']})"
    return {"ok": True, "app": "aregoland-test",
            "state": f"test app PAUSED until {hhmm(until)} ({minutes} min) — back by itself ({how}); resume-test brings it earlier",
            "note": f"ended {len(pids)} processes{f' ({len(left)} with KILL)' if left else ''}; start words kept: {' '.join(args) or 'none'}; "
                    "kind2's partners' reds are held back while the hand's hold on linux stands"}


def resume_test(why="resume-test"):
    st = pause_state()
    if not st:
        runs = bool(app_pids(TEST_APP))
        return {"ok": True, "app": "aregoland-test", "note": f"no pause stands; the test app {'runs' if runs else 'does NOT run (start-test-app kind2)'}"}
    # the timer's own call never disarms it (the sleeper's group is its own)
    if why == "resume-test" and not os.environ.get("KZ_TEST_PAUSE_TIMER"):
        disarm_timer(st)
    note = []
    if app_pids(TEST_APP):
        note.append("the test app runs already")
    else:
        args = [a for a in st.get("args") or [] if isinstance(a, str)]
        with open(TEST_LOG, "a") as out:
            subprocess.Popen(["bash", "-c", 'ulimit -n "$(ulimit -Hn)" 2>/dev/null; run=$HOME/kz/app-run.sh; [ -x "$run" ] || run=env; exec "$run" "$0" "$@"', TEST_APP, *args],
                             stdin=subprocess.DEVNULL, stdout=out, stderr=subprocess.STDOUT, start_new_session=True)
        for _ in range(10):
            time.sleep(1)
            if app_pids(TEST_APP):
                break
        if not app_pids(TEST_APP):
            test_log(f"{why}: the test app did NOT start")
            return {"ok": False, "app": "aregoland-test",
                    "error": "the test app did not start again — see ~/Applications/aregoland-test.log; the pause stays noted"}
        note.append(f"the test app started again ({' '.join(args) or 'no start words'})")
    try:
        os.remove(PAUSE_FILE)
    except OSError:
        pass
    test_log(f"{why}: the pause ended ({'; '.join(note)})")
    return {"ok": True, "app": "aregoland-test", "state": "test app running — the pause ended", "note": "; ".join(note)}


# ── windows ─────────────────────────────────────────────────────────────

def app_pids(appimage):
    """Every process whose APPIMAGE is that file — the app itself runs from the
    AppImage's mount, not under its path (3653bj)."""
    pids = []
    for p in os.listdir("/proc"):
        if not p.isdigit():
            continue
        try:
            with open(f"/proc/{p}/environ", "rb") as f:
                if f"APPIMAGE={appimage}".encode() in f.read().split(b"\0"):
                    pids.append(int(p))
        except OSError:
            continue
    return pids


def real_pids():
    return app_pids(REAL)


def check_pids():
    return app_pids(CHECK_APP)


def geometry(win):
    """The client area on the screen. xwininfo, not xdotool: on the VM (mutter's
    frames) `xdotool getwindowgeometry` put the window 37 px too low — the
    title bar's height (measured 5929)."""
    out = sh(["xwininfo", "-id", str(win)], check=False)
    g = {}
    for line in out.splitlines():
        k, _, v = line.strip().partition(":")
        g[k] = v.strip()
    try:
        return [int(g["Absolute upper-left X"]), int(g["Absolute upper-left Y"]), int(g["Width"]), int(g["Height"])]
    except (KeyError, ValueError):
        return None


def viewable(win):
    return "IsViewable" in sh(["xwininfo", "-id", str(win)], check=False)


def biggest(wins):
    best, best_area = None, 0
    for w in wins:
        g = geometry(w)
        if g and g[2] * g[3] > best_area and viewable(w):
            best, best_area = w, g[2] * g[3]
    return best


def app_window(app):
    """The window of `aregoland` / `aregoland-test` (None when it shows none)."""
    if app == "aregoland":
        wins = []
        for p in real_pids():
            wins += xdo("search", "--pid", p, check=False).split()
        return biggest(wins)
    if app == "aregoland-checkapp":
        wins = []
        for p in check_pids():
            wins += xdo("search", "--pid", p, check=False).split()
        return biggest(wins)
    if app == "aregoland-test":
        pids = set(check_pids())
        return biggest([w for w in xdo("search", "--name", TEST_TITLE, check=False).split()
                        if int(xdo("getwindowpid", w, check=False).strip() or 0) not in pids])
    raise HandError(f"app '{app}' on linux: aregoland (the real app), aregoland-test or aregoland-checkapp")


def active():
    w = xdo("getactivewindow", check=False).strip()
    return w or None


def name_of(win):
    return xdo("getwindowname", win, check=False).strip()


def app_of(win):
    """Which of the two apps a window belongs to, else its title."""
    if not win:
        return "desktop"
    pid = xdo("getwindowpid", win, check=False).strip()
    if pid.isdigit() and int(pid) in real_pids():
        return "aregoland"
    if pid.isdigit() and int(pid) in check_pids():
        return "aregoland-checkapp"
    title = name_of(win)
    return "aregoland-test" if TEST_TITLE in title else title or f"window {win}"


def target(command, touch):
    """The window a command acts in: --app's or the one in front. A touch needs it in front."""
    front = active()
    app = command.get("app")
    if not app:
        return front, app_of(front)
    # 6179e: the test app has more than one window titled „Aregoland Test“; the
    # biggest is not always the one in front, and a window-id compare then said
    # „aregoland-test is not in front (aregoland-test is)“. The app's window in
    # front is the one a touch goes to.
    win = front if front and app_of(front) == app else app_window(app)
    if not win:
        raise HandError(f"{app} shows no window — kz-hand linux launch {app}")
    if touch and win != front:
        raise HandError(f"{app} is not in front ({app_of(front)} is) — kz-hand linux launch {app} first")
    return win, app


# ── the picture ─────────────────────────────────────────────────────────

def shot(rect):
    """PNG (base64) of that part of the screen."""
    x, y, w, h = rect
    try:
        import gi
        gi.require_version("Gdk", "3.0")
        from gi.repository import Gdk
        root = Gdk.get_default_root_window()
        pb = Gdk.pixbuf_get_from_window(root, x, y, w, h)
        if pb is not None:
            ok, data = pb.save_to_bufferv("png", [], [])
            if ok:
                return base64.b64encode(data).decode()
    except Exception:  # noqa: BLE001 — the tools below are the fallback
        pass
    path = os.path.join(HAND, "shot.png")
    for args in (["import", "-window", "root", "-crop", f"{w}x{h}+{x}+{y}", path],
                 ["scrot", "-o", "-a", f"{x},{y},{w},{h}", path]):
        try:
            if subprocess.run(args, capture_output=True, timeout=20).returncode == 0:
                with open(path, "rb") as f:
                    return base64.b64encode(f.read()).decode()
        except (OSError, subprocess.TimeoutExpired):
            continue
    return None


# ── the elements (AT-SPI) ───────────────────────────────────────────────

def atspi():
    try:
        import gi
        gi.require_version("Atspi", "2.0")
        from gi.repository import Atspi
        return Atspi
    except (ImportError, ValueError):
        return None


def acc_text(Atspi, acc):
    try:
        t = acc.get_text_iface()
        if t is None:
            return ""
        n = Atspi.Text.get_character_count(t)
        return Atspi.Text.get_text(t, 0, min(n, 400)) if n > 0 else ""
    except Exception:  # noqa: BLE001
        return ""


def frame_of(Atspi, acc, origin):
    try:
        comp = acc.get_component_iface()
        if comp is None:
            return None
        r = Atspi.Component.get_extents(comp, Atspi.CoordType.SCREEN)
        return [r.x - origin[0], r.y - origin[1], r.width, r.height]
    except Exception:  # noqa: BLE001
        return None


def window_root(Atspi, win, rect):
    """The AT-SPI frame of that X window: its app by pid, the frame that fits the window."""
    pid = xdo("getwindowpid", win, check=False).strip()
    pid = int(pid) if pid.isdigit() else -1
    desk = Atspi.get_desktop(0)
    apps = []
    for i in range(desk.get_child_count()):
        a = desk.get_child_at_index(i)
        if a is None:
            continue
        try:
            if a.get_process_id() == pid:
                apps.insert(0, a)
            elif "aregoland" in (a.get_name() or "").lower():
                apps.append(a)
        except Exception:  # noqa: BLE001
            continue
    best, best_d = None, None
    for a in apps:
        for i in range(a.get_child_count()):
            f = a.get_child_at_index(i)
            fr = f and frame_of(Atspi, f, (0, 0))
            if not fr:
                continue
            d = abs(fr[0] - rect[0]) + abs(fr[1] - rect[1]) + abs(fr[2] - rect[2]) + abs(fr[3] - rect[3])
            if best_d is None or d < best_d:
                best, best_d = f, d
        if best is not None:
            return best
    return None


def elements(win, rect):
    """[{type,label,value?,frame,enabled?,_acc}] of the window, in window pixels; None without AT-SPI."""
    Atspi = atspi()
    if Atspi is None:
        return None
    try:
        Atspi.set_timeout(3000, 15000)
    except Exception:  # noqa: BLE001
        pass
    root = window_root(Atspi, win, rect)
    if root is None:
        return []
    # Not pruned by SHOWING: WebKitGTK leaves it off the fillers and sections
    # between the frame and the page (measured 5929) — the whole page went.
    # What lies beyond the window stays in (a tap by label scrolls to it).
    out, seen, stop = [], 0, time.time() + TREE_SECS
    stack = [root]
    sensitive = Atspi.StateType.SENSITIVE
    while stack and seen < NODE_CAP and time.time() < stop:
        acc = stack.pop()
        seen += 1
        try:
            states = acc.get_state_set()
            role = acc.get_role_name() or ""
            name = (acc.get_name() or "").strip()
            n = acc.get_child_count()
        except Exception:  # noqa: BLE001 — a node that went away while we read
            continue
        kids = [acc.get_child_at_index(i) for i in range(min(n, 500) - 1, -1, -1)]
        stack.extend(k for k in kids if k is not None)
        label = name
        text = ""
        if role in TEXTISH:
            text = acc_text(Atspi, acc).replace("￼", "").strip()
        if not label and text and (n == 0 or role in ("heading", "paragraph", "label", "static")):
            label = text
        if role in ("frame", "document web", "application"):
            continue
        if not label and role not in ("entry", "password text"):
            continue
        fr = frame_of(Atspi, acc, rect[:2])
        if not fr or fr[2] <= 0 or fr[3] <= 0:
            continue
        e = {"type": TYPES.get(role, role.replace(" ", "-") or "?"), "label": label[:200], "frame": fr, "_acc": acc}
        if role in ("entry", "password text") and text and text != label:
            e["value"] = text[:200] if role == "entry" else "•" * len(text)
        if not states.contains(sensitive):
            e["enabled"] = False
        out.append(e)
    return out


def public(els):
    return [{k: v for k, v in e.items() if k != "_acc"} for e in els or []]


def inside(frame, rect):
    x, y = frame[0] + frame[2] / 2, frame[1] + frame[3] / 2
    return 0 <= x < rect[2] and 0 <= y < rect[3]


def matches(els, label):
    """Exact first, then ending with it, then starting with it and a space
    (6179j: a list row's accessible name is its label AND its line below,
    „Nest hinzufügen Dein eigener Server, …“); `~part` holding it; `a|b` either form."""
    forms = label.split("|") if "|" in label else [label]
    for form in forms:
        if form.startswith("~"):
            part = form[1:].lower()
            hit = [e for e in els if part in e["label"].lower()]
        else:
            hit = ([e for e in els if e["label"] == form] or [e for e in els if e["label"].endswith(form)]
                   or [e for e in els if e["label"].startswith(form + " ")])
        if hit:
            return hit
    return []


def find(command, win, rect, scroll=True):
    """The element the command names, scrolled into the window when it lies beyond."""
    label, nth = command["label"], command.get("nth", 0)
    last_cover, covered_tries = None, 0
    for _ in range(10):
        els = elements(win, rect)
        if els is None:
            raise HandError("no AT-SPI on the VM (gir1.2-atspi-2.0) — tap by point: tap <x> <y>")
        hit = matches(els, label)
        if len(hit) <= nth:
            raise HandError(f"no element „{label}“" + (f" #{nth}" if nth else "") + f" ({len(els)} elements read; kz-hand linux screen)")
        e = hit[nth]
        if not scroll:
            return e
        if inside(e["frame"], rect):
            cover = covered_by(e, rect)
            if cover is None:
                return e
            # 6612: inside the window but clipped by its scroll area — a row
            # scrolled up under the banner row; its centre is the banner's
            # „Testlauf ansehen“. Scroll it away from the edge it hides under.
            last_cover = cover if cover.startswith(("something", "an unnamed")) else f"„{cover}“"
            covered_tries += 1
            if covered_tries >= 3:
                break  # an overlay does not scroll away
            below = e["frame"][1] + e["frame"][3] / 2 >= rect[3] / 2
        else:
            below = e["frame"][1] + e["frame"][3] / 2 >= rect[3]
        wheel(rect, 5 if below else 4, [rect[2] // 2, int(rect[3] * 0.7)], 3)
        time.sleep(0.6)
    if last_cover is not None:
        raise HandError(f"„{label}“ lies under {last_cover} even after scrolling — close what covers it (Zurück), or tap by point: tap <x> <y>")
    raise HandError(f"„{label}“ stays outside the window after scrolling")


def lineage(acc, depth=80):
    """acc and its parents up to the application, nearest first."""
    out = []
    while acc is not None and len(out) < depth:
        out.append(acc)
        try:
            acc = acc.get_parent()
        except Exception:  # noqa: BLE001
            break
    return out


# roles that are their own target in a hit test (a click goes to them)
TARGETS = ("push button", "toggle button", "check box", "radio button", "link", "entry",
           "password text", "combo box", "menu item", "page tab", "switch", "slider", "spin button")

# what the last hit test found at a labelled tap's point, nearest first (6612)
LAST_HIT = []


def covered_by(e, rect):
    """None when a click on e's centre lands on e (or inside it, or on what
    holds it); else the label of what lies there instead (6612). WebKitGTK
    hands the frames of elements clipped by a scroll area as if they showed,
    so `inside` alone sent a labelled tap onto the banner row above a list.
    The deepest element at the point comes from AT-SPI's own hit test; where
    it cannot tell (no component, an error), the tap goes as before."""
    Atspi = atspi()
    acc = e.get("_acc")
    if Atspi is None or acc is None:
        return None
    up = lineage(acc)
    doc = next((a for a in up if _role(a) in ("document web", "document frame")), None)
    if doc is None:
        LAST_HIT[:] = ["no page above it: " + " < ".join(_role(a) for a in up[:12])]
        return None
    x, y = center(e)
    sx, sy = int(rect[0] + x), int(rect[1] + y)
    at = doc
    try:
        for _ in range(80):
            comp = at.get_component_iface()
            if comp is None:
                break
            child = Atspi.Component.get_accessible_at_point(comp, sx, sy, Atspi.CoordType.SCREEN)
            if child is None or child == at:
                break
            at = child
    except Exception as ex:  # noqa: BLE001
        LAST_HIT[:] = [f"hit test failed: {ex}"]
        return None
    LAST_HIT[:] = [f"{_role(a)} „{(_name(a) or '')[:40]}“" for a in lineage(at, 6)]
    if at == acc:
        return None  # e itself
    over = lineage(at)
    if any(a == acc for a in over):
        return None  # something inside e
    if any(a == at for a in up):
        # What holds e answered, not e: a button, a field, a link is its own
        # target in WebKit's hit test, so for one of those the point lies on
        # something without a role over it (measured 6612: the test app's run
        # screen over the start page answered with the section holding both).
        # A plain text may hand its point to what holds it — that is fine.
        if _role(acc) not in TARGETS:
            return None
        return f"something over it (the hit test gave {_role(at) or '?'} „{(_name(at) or '')[:40]}“, which holds it)"
    for a in over:
        if a == doc:
            break
        name = _name(a) or acc_text(Atspi, a).replace("￼", "").strip()
        if name:
            return name[:80]
    return f"an unnamed {_role(at) or '?'}"


def _name(acc):
    try:
        return (acc.get_name() or "").strip()
    except Exception:  # noqa: BLE001
        return ""


def _role(acc):
    try:
        return acc.get_role_name() or ""
    except Exception:  # noqa: BLE001
        return ""


# ── the hand ────────────────────────────────────────────────────────────

def screen_point(rect, x, y):
    if not (0 <= x < rect[2] and 0 <= y < rect[3]):
        raise HandError(f"point {x},{y} lies outside the window ({rect[2]}x{rect[3]})")
    return int(rect[0] + x), int(rect[1] + y)


def center(e):
    f = e["frame"]
    return f[0] + f[2] / 2, f[1] + f[3] / 2


def click(rect, x, y, secs=None):
    sx, sy = screen_point(rect, x, y)
    xdo("mousemove", "--sync", sx, sy)
    if secs:
        xdo("mousedown", 1)
        time.sleep(secs)
        xdo("mouseup", 1)
    else:
        xdo("click", 1)


def wheel(rect, button, at, clicks=5):
    sx, sy = screen_point(rect, at[0], at[1])
    xdo("mousemove", "--sync", sx, sy)
    xdo("click", "--repeat", clicks, "--delay", 60, button)


def drag(rect, a, b):
    ax, ay = screen_point(rect, *a)
    bx, by = screen_point(rect, *b)
    xdo("mousemove", "--sync", ax, ay)
    xdo("mousedown", 1)
    for i in range(1, 11):
        xdo("mousemove", int(ax + (bx - ax) * i / 10), int(ay + (by - ay) * i / 10))
        time.sleep(0.03)
    xdo("mouseup", 1)


def clip(*args):
    script = os.path.join(HAND, "linux-clip.sh")
    if not os.access(script, os.X_OK):
        raise HandError("no linux-clip.sh beside the hand — kz-device linux job hand install")
    r = subprocess.run([script, *args], capture_output=True, text=True, timeout=180)
    out = (r.stdout + r.stderr).strip()
    if r.returncode != 0:
        raise HandError(out or f"linux-clip {args[0]} failed (rc {r.returncode})")
    return out


def type_text(text):
    if len(text) > LONG_TEXT:
        clip("set", text)
        xdo("key", "--clearmodifiers", "ctrl+v")
        return f"{len(text)} characters pasted by the clipboard"
    xdo("type", "--delay", 40, "--", text)
    return f"{len(text)} characters typed"


def look(answer, win, rect, with_shot=True, els=None):
    if els is None:
        els = elements(win, rect)
    if els is None:
        answer["note"] = (answer.get("note", "") + " · " if answer.get("note") else "") + \
            "no AT-SPI on the VM (gir1.2-atspi-2.0): picture only, tap by point"
    beyond = [e for e in els or [] if not inside(e["frame"], rect)]
    answer["elements"] = public([e for e in els or [] if inside(e["frame"], rect)])
    if beyond:
        answer["note"] = (answer.get("note", "") + " · " if answer.get("note") else "") + \
            f"{len(beyond)} more elements beyond the window (swipe up|down)"
    answer["size"] = rect[2:]
    answer["unit"] = "px"
    if with_shot:
        png = shot(rect)
        if png:
            answer["png"] = png
    return answer


def window_rect(win):
    if not win:
        out = xdo("getdisplaygeometry", check=False).split()
        return [0, 0, int(out[0]), int(out[1])] if len(out) == 2 else [0, 0, 1280, 800]
    g = geometry(win)
    if not g:
        raise HandError(f"window {win} has no geometry (gone?)")
    return g


def run(command):
    env()
    cmd = command["cmd"]
    log(json.dumps({k: v for k, v in command.items() if k != "text"}, ensure_ascii=False))
    st = pause_state()
    if st and cmd != "resume-test" and time.time() > st["until"] + PAUSE_OVERDUE_S:
        # 6315: its timer did not come (a VM restart) — the pause ends here
        back = resume_test("overdue pause")
        log(f"overdue pause resumed: {back.get('note') or back.get('error')}")
    if cmd == "pause-test":
        m = command.get("minutes")
        if not isinstance(m, int) or not 1 <= m <= PAUSE_MAX_MIN:
            raise HandError(f"pause-test <minutes>: 1 to {PAUSE_MAX_MIN}")
        return pause_test(m)
    if cmd == "resume-test":
        return resume_test()
    if cmd == "log":
        try:
            with open(os.path.join(HAND, "linux.log"), errors="replace") as f:
                return {"ok": True, "log": "".join(f.readlines()[-40:])}
        except OSError:
            return {"ok": False, "error": "no linux hand log yet"}
    if cmd == "ping":
        tools = [t for t in ("xdotool", "xwininfo") if subprocess.run(["which", t], capture_output=True).returncode]
        real, test, check = app_window("aregoland"), app_window("aregoland-test"), app_window("aregoland-checkapp")
        st = pause_state()
        paused = f" — PAUSED by pause-test until {hhmm(st['until'])}" if st else ""
        return {"ok": not tools, "app": app_of(active()),
                "note": f"display {os.environ['DISPLAY']}; AT-SPI {'yes' if atspi() else 'NO (gir1.2-atspi-2.0)'}; "
                        f"real app {'window ' + real if real else 'no window'}; test app {'window ' + test if test else 'no window'}; "
                        f"check app {'window ' + check if check else 'no window'}{paused}",
                **({"error": "missing on the VM: " + " ".join(tools)} if tools else {})}
    if cmd == "launch":
        app = command["app"]
        if command.get("args"):
            raise HandError("launch on linux takes no arguments")
        if app == "aregoland":
            note = clip("front", "restart" if command.get("fresh") else "start")
        elif app == "aregoland-test":
            if pause_state():
                raise HandError(f"the test app is paused until {hhmm(pause_state()['until'])} — resume-test brings it back")
            if command.get("fresh"):
                raise HandError("the test app is not started anew by a hand — it is kind2's app")
            note = clip("back")
        elif app == "aregoland-checkapp":
            if command.get("fresh"):
                raise HandError("the check app is started anew by the job start-check-app [fresh], not by a hand")
            win = app_window(app)
            if not win:
                raise HandError("the check app shows no window — kz-device linux start <folder> start-check-app")
            xdo("windowactivate", "--sync", win, check=False)
            xdo("windowraise", win, check=False)
            note = "check app in front"
        else:
            raise HandError(f"app '{app}' on linux: aregoland, aregoland-test or aregoland-checkapp")
        time.sleep(1)
        win = active()
        return look({"ok": True, "app": app_of(win), "note": note.splitlines()[-1]}, win, window_rect(win))
    if cmd == "close":
        app = command["app"]
        if app not in ("aregoland", "aregoland-checkapp"):
            raise HandError("only the real app is ended by a hand (close aregoland); the test app is kind2's — for a bounded end: pause-test <minutes>")
        pids = real_pids() if app == "aregoland" else check_pids()
        for p in pids:
            try:
                os.kill(p, 15)
            except OSError:
                pass
        time.sleep(3)
        note = clip("back") if xdo("search", "--name", TEST_TITLE, check=False).strip() else "no test app window to give back"
        return {"ok": True, "note": f"{'real' if app == 'aregoland' else 'check'} app ended ({len(pids)} processes); {note.splitlines()[-1]}"}

    touch = cmd in ("tap", "hold", "swipe", "type", "key") or (cmd == "alert" and command.get("button"))
    win, app = target(command, touch)
    rect = window_rect(win)
    answer = {"ok": True, "app": app}

    if cmd == "screen":
        if win and win != active():
            answer["note"] = f"{app} is not in front — the picture shows what covers it"
        return look(answer, win, rect, command.get("shot", True))
    if cmd == "tap" or cmd == "hold":
        if "label" in command:
            LAST_HIT[:] = []
            e = find(command, win, rect)
            x, y = center(e)
            answer["element"] = public([e])[0]
            if LAST_HIT:
                answer["hit"] = " < ".join(LAST_HIT)
        else:
            x, y = command["x"], command["y"]
        click(rect, x, y, command.get("secs", 1.0) if cmd == "hold" else None)
        answer["at"] = [int(x), int(y)]
        time.sleep(0.8)
        return look(answer, win, window_rect(win), with_shot=True)
    if cmd == "swipe":
        if "from" in command:
            drag(rect, command["from"], command["to"])
        else:
            d = command["dir"]
            button = {"up": 5, "down": 4, "left": 7, "right": 6}[d]
            if "at" in command:
                at = command["at"]
            elif "label" in command:
                at = [int(v) for v in center(find(command, win, rect, scroll=False))]
            else:
                at = [rect[2] // 2, int(rect[3] * 0.7)]
            wheel(rect, button, at)
        time.sleep(0.8)
        return look(answer, win, rect)
    if cmd == "type":
        if command.get("into"):
            e = find({"label": command["into"], "nth": command.get("nth", 0)}, win, rect)
            click(rect, *center(e))
            time.sleep(0.4)
        answer["note"] = type_text(command["text"])
        time.sleep(0.5)
        return look(answer, win, rect, with_shot=True)
    if cmd == "key":
        k = command["key"]
        name = XKEYS.get(k, k)
        combo = "+".join([*command.get("mods", []), name])
        xdo("key", "--clearmodifiers", combo)
        answer["pressed"] = combo
        time.sleep(0.5)
        return look(answer, win, rect, with_shot=False)
    if cmd == "wait":
        secs = command.get("secs", 30)
        stop = time.time() + secs
        while True:
            els = elements(win, rect)
            if els is None:
                raise HandError("no AT-SPI on the VM (gir1.2-atspi-2.0) — wait needs the elements")
            hit = matches(els, command["label"])
            if bool(hit) != bool(command.get("gone")):
                answer["note"] = f"„{command['label']}“ {'gone' if command.get('gone') else 'shows'}"
                if hit:
                    answer["element"] = public(hit[:1])[0]
                return answer
            if time.time() >= stop:
                return {"ok": False, "app": app, "error": f"„{command['label']}“ {'still shows' if command.get('gone') else 'did not show'} in {secs:g} s"}
            time.sleep(1)
    if cmd == "alert":
        els = elements(win, rect) or []
        dialogs = [e for e in els if e["type"] in ("dialog", "alert")]
        answer["alerts"] = []
        for d in dialogs:
            f = d["frame"]
            within = [e for e in els if e is not d and f[0] <= e["frame"][0] < f[0] + f[2] and f[1] <= e["frame"][1] < f[1] + f[3]]
            answer["alerts"].append({"title": d["label"], "texts": [e["label"] for e in within if e["type"] == "text"][:6],
                                     "buttons": [e["label"] for e in within if e["type"] == "button"]})
        if command.get("button"):
            buttons = [e for e in els if e["type"] == "button"]
            hit = matches(buttons, command["button"])
            if not hit:
                raise HandError(f"no button „{command['button']}“")
            click(rect, *center(hit[0]))
            answer["pressed"] = hit[0]["label"]
        return answer
    raise HandError(f"command '{cmd}' has no Linux hand")


def local(command):
    try:
        return run(command)
    except HandError as e:
        log(f"no: {e}")
        return {"ok": False, "error": str(e)}
