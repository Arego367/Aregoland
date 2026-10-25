/**
 * Passkeys on Android (597cw, `13 Passwords Module.md` 13.11): the app and the
 * shell's passkey provider hand passkeys to each other.
 *
 * * **App → shell:** a copy of the vault's passkeys (`set_passkeys`), because
 *   Android asks the provider while the app is closed. The shell seals each
 *   private key for a key that needs fingerprint, face or PIN for every
 *   signing (`PasskeyVault.kt`). Replaced on every change, at every start,
 *   wiped when the account is deleted on this device.
 * * **Shell → app:** a passkey the provider made for a site in the browser
 *   waits in the shell until the app takes it (`take_new_passkeys`) — at start
 *   and whenever the app comes to the front. It joins the entry of its site
 *   (same account first, else the first entry of the site) or a new entry
 *   named as the site named itself, and is stored as part a stores it
 *   (`passkeys.ts`): on every own device, in the extension, in the backup. The
 *   next copy that names it ends its wait in the shell.
 *
 * Outside the Android shell every call here does nothing.
 */

import { hasTauriAndroidShell, nativeSetPasskeys, nativeTakeNewPasskeys, type AutofillStoreResult } from "@/app/lib/native/bridge";
import { getOwnDeviceName } from "@/app/auth/identity";
import { addPasswordEntry, loadPasswordEntries, PASSWORDS_CHANGED_EVENT, type PasswordEntry } from "./entries";
import { addPasskey, loadPasskeys, VAULT_PASSKEYS_CHANGED_EVENT, type VaultPasskey } from "./passkeys";
import { entryMatches } from "./domain-match";
import { whenCards } from "@/app/lib/core/app-core";

/** One passkey as `PasskeyVault.save` reads it. */
export interface PasskeyCopyItem {
  id: string;
  entryId: string;
  rpId: string;
  userName: string;
  userHandle: string;
  /** The entry's name — the provider's row says „aras · GitHub". */
  name: string;
  privateKey: { d: string; x: string; y: string };
}

/** A passkey the provider made, as `PasskeyConfirmActivity` wrote it. */
export interface MadeOnPhone {
  id: string;
  rpId: string;
  userName: string;
  userHandle: string;
  name: string;
  privateKey: JsonWebKey;
  createdAt: string;
}

export function passkeyCopyItems(passkeys: VaultPasskey[], entries: PasswordEntry[]): PasskeyCopyItem[] {
  const names = new Map(entries.map((e) => [e.id, e.name]));
  return passkeys
    .filter((p) => p.privateKey.d && p.privateKey.x && p.privateKey.y)
    .map((p) => ({
      id: p.id,
      entryId: p.entryId,
      rpId: p.rpId,
      userName: p.userName,
      userHandle: p.userHandle,
      name: names.get(p.entryId) ?? p.rpId,
      privateKey: { d: p.privateKey.d!, x: p.privateKey.x!, y: p.privateKey.y! },
    }));
}

function isMadeOnPhone(v: unknown): v is MadeOnPhone {
  if (!v || typeof v !== "object") return false;
  const m = v as Record<string, unknown>;
  return typeof m.id === "string" && typeof m.rpId === "string" && typeof m.userHandle === "string" && !!m.privateKey && typeof m.privateKey === "object";
}

/** The entry a new passkey joins: same site and account first, then the site's first entry; none → `undefined`. */
export function entryForPasskey(made: Pick<MadeOnPhone, "rpId" | "userName">, entries: PasswordEntry[]): PasswordEntry | undefined {
  const site = entries.filter((e) => entryMatches(e.url, made.rpId));
  const user = made.userName.trim().toLowerCase();
  return site.find((e) => user && (e.username ?? "").trim().toLowerCase() === user) ?? site[0];
}

/**
 * Takes the passkeys made on this phone into the vault. Returns `false` when
 * one could not be stored — then no copy goes back this round, so the shell
 * keeps it waiting instead of dropping it.
 */
export function takeIntoVault(madeJson: string, deviceName: string): boolean {
  let list: unknown;
  try {
    list = JSON.parse(madeJson || "[]");
  } catch {
    return true;
  }
  if (!Array.isArray(list)) return true;
  const have = new Set(loadPasskeys().map((p) => p.id));
  let allStored = true;
  for (const made of list.filter(isMadeOnPhone)) {
    if (have.has(made.id)) continue;
    const entries = loadPasswordEntries();
    const entry =
      entryForPasskey(made, entries) ??
      addPasswordEntry({ name: made.name.trim() || made.rpId, url: made.rpId, ...(made.userName ? { username: made.userName } : {}) });
    const k = made.privateKey;
    const saved =
      entry &&
      addPasskey({
        id: made.id,
        entryId: entry.id,
        rpId: made.rpId,
        userName: made.userName,
        userHandle: made.userHandle,
        privateKey: { kty: "EC", crv: "P-256", d: k.d, x: k.x, y: k.y },
        createdAt: made.createdAt || new Date().toISOString(),
        createdOn: deviceName,
      });
    if (!saved) allStored = false;
  }
  return allStored;
}

let lastResult: AutofillStoreResult | null = null;
const listeners = new Set<() => void>();

/** What the last hand-over answered — the settings card reads it (no screen lock). */
export function lastPasskeyStore(): AutofillStoreResult | null {
  return lastResult;
}

export function subscribePasskeyStore(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

let running: Promise<void> | null = null;

/** Take what the phone made, then hand the current passkeys over. One at a time. */
export function syncPasskeyCopy(): Promise<void> {
  if (!hasTauriAndroidShell()) return Promise.resolve();
  if (running) return running.then(() => syncPasskeyCopy());
  running = (async () => {
    // The entries live in the core's cards module (3642z, card 0.134.5).
    await whenCards();
    const made = await nativeTakeNewPasskeys();
    if (made !== null && !takeIntoVault(made, getOwnDeviceName())) return;
    const result = await nativeSetPasskeys(JSON.stringify(passkeyCopyItems(loadPasskeys(), loadPasswordEntries())));
    if (result) {
      lastResult = result;
      for (const fn of listeners) fn();
    }
  })().finally(() => {
    running = null;
  });
  return running;
}

/** Account gone on this device: the shell's copy and its waiting passkeys go too. Never throws. */
export async function wipePasskeyCopy(): Promise<void> {
  try {
    await nativeSetPasskeys("[]", true);
  } catch {
    /* no shell */
  }
}

let wired = false;
let timer: ReturnType<typeof setTimeout> | null = null;

export function initPasskeyCopy(): void {
  if (wired || typeof window === "undefined" || !hasTauriAndroidShell()) return;
  wired = true;
  void syncPasskeyCopy();
  const soon = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => void syncPasskeyCopy(), 500);
  };
  // A burst of changes (a sync, a restore) hands over once; entry names travel with the copy.
  window.addEventListener(VAULT_PASSKEYS_CHANGED_EVENT, soon);
  window.addEventListener(PASSWORDS_CHANGED_EVENT, soon);
  // Back from the browser, where a passkey may just have been made.
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") soon();
  });
}
