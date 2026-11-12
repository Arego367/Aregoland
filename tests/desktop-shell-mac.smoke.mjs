// 4726 — the Apple app on the Mac is not the Tauri PC shell.
//
// On the grandparents' Mac (12.11) the scenario `connection.pc-folder` was red:
// „command desktop_get_root_folder not found". The Mac app answers `shell_info`
// with null like the PC shell, so `isDesktopShell()` counted it as the PC shell
// — and the app offered „Eigener PC", the shell updater and the background
// switch there, none of which the Mac app answers.
//
// Run:  npx tsx tests/desktop-shell-mac.smoke.mjs

let failed = 0;
const ok = (label, cond) => {
  console.log((cond ? "✓ " : "✗ ") + label);
  if (!cond) failed++;
};

const tauri = { invoke() {}, transformCallback() {} };
globalThis.window = { __TAURI_INTERNALS__: tauri };
const { isDesktopShell } = await import("../src/app/lib/desktop-updater.ts");

ok("PC shell (Tauri, no phone shell, no Apple handler) is the desktop shell", isDesktopShell() === true);

globalThis.window.webkit = { messageHandlers: { aregolandIpc: { postMessage() {} } } };
ok("Mac app (Apple IPC handler, no phone shell) is not the desktop shell", isDesktopShell() === false);

globalThis.window = {};
ok("a browser is not the desktop shell", isDesktopShell() === false);

if (failed) {
  console.error(`\n${failed} check(s) failed`);
  process.exit(1);
}
console.log("\nall green");
