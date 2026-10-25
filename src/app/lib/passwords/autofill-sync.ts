/**
 * Android autofill (597j, `13 Passwords Module.md` 13.7): the app hands the
 * shell a copy of what the autofill service may fill, because the service runs
 * while the app is closed and cannot read the app's encrypted storage.
 *
 * Only entries with a web address or app go over — nothing else can ever be
 * matched to a page, so nothing else needs to lie outside the vault. The shell
 * seals the passwords and 2FA keys with a key that needs the person's
 * fingerprint, face or PIN for every opening (`AutofillVault.kt`); the copy is
 * replaced on every change of the vault, at every start, and emptied when the
 * account is deleted on this device.
 *
 * Outside the Android shell every call here does nothing.
 */

import { hasTauriAndroidShell, nativeSetAutofillItems, type AutofillStoreResult } from "@/app/lib/native/bridge";
import { loadPasswordEntries, PASSWORDS_CHANGED_EVENT, type PasswordEntry } from "./entries";
import { whenCards } from "@/app/lib/core/app-core";
import type { PaletteTone } from "@/app/lib/palette-color";

/** One item as `AutofillVault.save` reads it. */
export interface AutofillItem {
  id: string;
  name: string;
  user: string;
  url: string;
  /** Tile colour as `#rrggbb` — Android draws the row, it cannot read our CSS. */
  color: string;
  password?: string;
  otp?: { secret: string; algorithm: string; digits: number; period: number };
}

const FALLBACK_COLOR = "#4f46e5";
const colorCache = new Map<PaletteTone, string>();

/** The palette tone's solid colour as hex, measured from the live theme. */
function toneHex(tone: PaletteTone): string {
  const cached = colorCache.get(tone);
  if (cached) return cached;
  let hex = FALLBACK_COLOR;
  try {
    const css = getComputedStyle(document.documentElement).getPropertyValue(`--icon-${tone}-solid`).trim();
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 1;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (ctx && css) {
      ctx.fillStyle = css;
      ctx.fillRect(0, 0, 1, 1);
      const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
      hex = `#${[r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("")}`;
    }
  } catch {
    /* keep the fallback */
  }
  colorCache.set(tone, hex);
  return hex;
}

/** The entries the service could ever offer: with an address/app and something to fill. */
export function autofillItems(entries: PasswordEntry[], colorOf: (tone: PaletteTone) => string = toneHex): AutofillItem[] {
  return entries
    .filter((e) => e.url && (e.password || e.username || e.otp))
    .map((e) => ({
      id: e.id,
      name: e.name,
      user: e.username ?? "",
      url: e.url ?? "",
      color: colorOf(e.tone),
      ...(e.password ? { password: e.password } : {}),
      ...(e.otp
        ? { otp: { secret: e.otp.secret, algorithm: e.otp.algorithm, digits: e.otp.digits, period: e.otp.period } }
        : {}),
    }));
}

let lastResult: AutofillStoreResult | null = null;
const listeners = new Set<() => void>();

/** What the last hand-over answered — the settings card reads it (no screen lock). */
export function lastAutofillStore(): AutofillStoreResult | null {
  return lastResult;
}

export function subscribeAutofillStore(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

let pushTimer: ReturnType<typeof setTimeout> | null = null;

/** Hand the current vault over now. */
export async function pushAutofillItems(): Promise<void> {
  if (!hasTauriAndroidShell()) return;
  // The entries live in the core's cards module (3642z, card 0.134.5).
  await whenCards();
  const result = await nativeSetAutofillItems(JSON.stringify(autofillItems(loadPasswordEntries())));
  if (result) {
    lastResult = result;
    for (const fn of listeners) fn();
  }
}

/** Account gone on this device: the shell's copy goes too. Never throws. */
export async function wipeAutofillCopy(): Promise<void> {
  try {
    await nativeSetAutofillItems("[]");
  } catch {
    /* no shell */
  }
}

let wired = false;

export function initAutofillSync(): void {
  if (wired || typeof window === "undefined" || !hasTauriAndroidShell()) return;
  wired = true;
  void pushAutofillItems();
  // A burst of changes (a Google transfer, a sync) hands over once.
  window.addEventListener(PASSWORDS_CHANGED_EVENT, () => {
    if (pushTimer) clearTimeout(pushTimer);
    pushTimer = setTimeout(() => void pushAutofillItems(), 500);
  });
}
