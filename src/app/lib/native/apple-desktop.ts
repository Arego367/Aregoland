/**
 * The Apple shell on the Mac (3899) — the app of native/ios built for macOS.
 *
 * Its page finds the shell's `aregolandIpc` message handler (the IPC shim of
 * every Apple shell), but the bridge holds no phone ShellInfo for it: the Mac
 * app answers `null` like the PC shell (`ShellInfo.platform`). So it is the
 * handler without a phone shell.
 *
 * WHY IT IS ASKED. In this app WebKit's GPU process cannot start a WebAudio
 * output: on the grandparents' Mac (26.10) every AudioContext the page opened
 * — the ring tone of a call — waited about 10 s on the audio server, then
 * failed („Failed to start AudioOutputUnit", the AudioHAL assertion refused),
 * and the page's next audio-session call waited the same 10 s behind it. The
 * page stood still for 10 s at each such moment, 20 s per call; nothing was
 * ever heard. Safari on the same Mac plays and never stalls.
 */

interface AppleTransportHost {
  webkit?: { messageHandlers?: { aregolandIpc?: unknown } };
}

/** True in the Apple shell on the Mac. `phoneShell`: the bridge knows a phone shell (`isNativeShell()`). */
export function isAppleDesktopShell(win: unknown, phoneShell: boolean): boolean {
  if (phoneShell || !win) return false;
  return !!(win as AppleTransportHost).webkit?.messageHandlers?.aregolandIpc;
}
