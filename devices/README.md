# devices/ — jobs for the test devices

Every file here is a job a seat can run on one of the test devices at Aras' home (cover sheet 3273): `devices/<job>.sh` on the Mac and the Linux VM, `devices/<job>.ps1` on the Windows laptop.

From KZ: `kz-device <mac|laptop|linux> start <work folder> <job> [arg…]`, later `kz-device <device> result <id>`. The device unpacks the folder, runs the job in it — one run at a time per device — and keeps its log and everything the job writes into `$KZ_RESULT` (screenshots). No simulator: real iPhone, real Android, the real desktops; the two emulators on the laptop serve only as the second and third account.

A job gets `KZ_DEVICE`, `KZ_RUN`, `KZ_SRC` (the unpacked folder, also the working directory), `KZ_RESULT` and `KZ_CONFIG` (the device's config file: where a key file lies, never the key). It runs as long as it needs; nothing stops it. `node_modules` and build output are not sent — a job installs and builds what it needs.

`env` lists the tools and what is plugged in and takes a screenshot of each Android device — the first run on a new device.

**A job must end by itself** (Aras, 3381w): nothing on the device stops a job — no time limit, because a limit also ends a run that only needs longer. Four jobs hung on 17./18.10 until a hand on the laptop freed them; avoid their two causes:
- **An app a job opens is started apart from the job**, its output into files: on Windows `Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = '…' }` (not `Start-Process … -Wait`, not `& app.exe` that keeps the console), on the Mac `open -g …` or `nohup … >file 2>&1 &`. The runner waits only for the job itself; whatever the job left running stays running.
- **No adb command that waits for a tap on the phone.** `adb install` on the Galaxy can stop at Play Protect's „scan this app?" — `install-apk` switches that check off for adb installs first (`settings put global verifier_verify_adb_installs 0`); an install that still asks on the phone has to be confirmed by a person. Never `adb shell am start -W` on an activity that waits for input, never a backup/restore that asks on the screen.

If a job hangs anyway, the seat that started it ends it on purpose: `kz-device <device> cancel <run id>` stops a running job with every process it started — only that call, nothing automatic.

**Mac screen:** no `screencapture` from a job — it would need „Bildschirmaufnahme" for ssh, which Aras does not grant (3273ao). A screenshot of the Mac or the Mac app comes from a UI test (XCUITest in automation mode).

**The devices stay silent** (Aras, 3273x/y): they stand in his house, and nothing may ring, day or night. A job never turns the sound up. A call test checks the screen and the logs, never the speaker. **Do Not Disturb stays OFF** — it hides notifications and the incoming-call screen, and a test would no longer see what a user sees. After every job the device runs its own `quiet` script anyway (laid by arego-ki, not from your folder): Mac muted, laptop speakers muted, every Android device on adb with system, ring, media and notification at 0 and alarm at 1 (its minimum). The iPhone's ring/silent switch is set by hand on the phone; no job reaches it.

`webkit-reload-probe` (Mac, 3382aa): loads the live app in Playwright WebKit on a copy of a test profile, reloads it, and logs from document start every IndexedDB open/blocked/upgrade/close, every Web Lock request and grant, the page lifecycle events and both documents' requests — into the job log and `probe.log`, with a screenshot before and after the reload. `kz-device mac start <folder> webkit-reload-probe [profile-dir] [url]`.
