/**
 * Stand-in for `src/app/lib/native/bridge.ts` in the extension (3724, see
 * README.md). A browser extension runs in no native shell: no hardware key —
 * the same answers the app's bridge gives in a plain browser.
 */

export function hasNativeHardwareKeyApi(): boolean {
  return false;
}

export async function nativeGenerateHardwareKey(_alias: string, _attestationChallenge: Uint8Array): Promise<never> {
  throw new Error("native_hardware_key_unavailable");
}

export async function nativeSignWithHardwareKey(_alias: string, _data: Uint8Array): Promise<never> {
  throw new Error("native_hardware_key_unavailable");
}

/** 4725a: `desktop-updater` (reached via `tauri-bridge` getRootFolder) asks this — never a native shell here. */
export function isNativeShell(): boolean {
  return false;
}
