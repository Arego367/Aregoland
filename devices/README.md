# devices/ — jobs for the test devices

Every file here is a job a seat can run on one of the test devices at Aras' home (cover sheet 3273): `devices/<job>.sh` on the Mac and the Linux VM, `devices/<job>.ps1` on the Windows laptop.

From KZ: `kz-device <mac|laptop|linux> start <work folder> <job> [arg…]`, later `kz-device <device> result <id>`. The device unpacks the folder, runs the job in it — one run at a time per device — and keeps its log and everything the job writes into `$KZ_RESULT` (screenshots). No simulator: real iPhone, real Android, the real desktops; the two emulators on the laptop serve only as the second and third account.

A job gets `KZ_DEVICE`, `KZ_RUN`, `KZ_SRC` (the unpacked folder, also the working directory), `KZ_RESULT` and `KZ_CONFIG` (the device's config file: where a key file lies, never the key). It runs as long as it needs; nothing stops it. `node_modules` and build output are not sent — a job installs and builds what it needs.

`env` lists the tools and what is plugged in and takes a screenshot of each — the first run on a new device.
