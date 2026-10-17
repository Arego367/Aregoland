/**
 * The extension's background (597au): holds the sealed store, answers its own
 * pages, keeps the toolbar mark honest and locks after 15 minutes without use.
 * Runs as the Chrome service worker and as the Firefox background page — the
 * same code; `chrome.storage.session` is the memory both drop when the browser
 * closes, so a closed browser is a locked extension.
 */

import { SealedStore, type KV, type LockState } from "./sealed-store";
import { TEXTS } from "./texts";
import type { Request, StateAnswer, UnlockAnswer } from "./messages";

function area(a: chrome.storage.StorageArea): KV {
  return {
    async get(key) { return (await a.get(key))[key]; },
    async set(key, value) { await a.set({ [key]: value }); },
    async remove(key) { await a.remove(key); },
  };
}

export const store = new SealedStore(area(chrome.storage.local), area(chrome.storage.session));

function fromB64(text: string): Uint8Array {
  return Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
}

/** Toolbar mark: nothing when unlocked, a lock dot when locked, a grey dot when not paired. */
async function showState(state?: LockState): Promise<void> {
  const s = state ?? (await store.lockState());
  const look = {
    unlocked: { text: "", color: "#4f46e5", title: TEXTS.badgeUnlocked },
    locked: { text: "•", color: "#d97706", title: TEXTS.badgeLocked },
    unpaired: { text: "•", color: "#6b7280", title: TEXTS.badgeUnpaired },
  }[s];
  await chrome.action.setBadgeText({ text: look.text });
  await chrome.action.setBadgeBackgroundColor({ color: look.color });
  await chrome.action.setTitle({ title: look.title });
}

async function answer(req: Request): Promise<StateAnswer | UnlockAnswer | { ok: boolean }> {
  switch (req.kind) {
    case "state":
      return { lock: await store.lockState(), waitMs: await store.waitMs(), quickCredential: await store.quickCredential() };
    case "unlock": {
      const r = await store.unlock(req.pin);
      await showState();
      return r;
    }
    case "unlock-quick": {
      const ok = await store.unlockQuick(fromB64(req.prf));
      await showState();
      return ok ? { ok: true } : { ok: false, reason: "quick_failed" };
    }
    case "enable-quick":
      return { ok: await store.enableQuick(fromB64(req.prf), req.credentialId) };
    case "disable-quick":
      await store.disableQuick();
      return { ok: true };
    case "lock":
      await store.lock();
      await showState("locked");
      return { ok: true };
    case "touch":
      await store.touch();
      return { ok: true };
  }
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (sender.id !== chrome.runtime.id) return false;
  void answer(message as Request).then(sendResponse, () => sendResponse({ ok: false }));
  return true;
});

// The auto lock is checked every minute; `lockState` locks by itself once the time is up.
chrome.alarms.create("aregoland-auto-lock", { periodInMinutes: 1 });
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === "aregoland-auto-lock") void showState();
});
chrome.runtime.onStartup.addListener(() => void showState());
chrome.runtime.onInstalled.addListener(() => void showState());
void showState();
