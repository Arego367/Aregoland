/**
 * The extension's background (597au/av): holds the sealed store, answers its
 * own pages, drives pairing and the feed through the engine, keeps the toolbar
 * mark honest and locks after 15 minutes without use. Runs as the Chrome
 * service worker (engine in an offscreen document) and as the Firefox
 * background page (engine in the same page). `chrome.storage.session` is the
 * memory both drop when the browser closes: a closed browser is a locked
 * extension, and a locked extension runs no engine.
 */

import { SealedStore, type KV, type LockState, type DeviceKey, type SealedState } from "./sealed-store";
import { LANGUAGE, TEXTS } from "./texts";
import type { FillAnswer, PairCodeAnswer, PairQrAnswer, PasskeyPromptAnswer, Request, StateAnswer, UnlockAnswer, VaultAnswer } from "./messages";
import { fillLogin } from "./fill-login";
import type { FieldKind } from "./fields";
import type { ContentRequest, SuggestAnswer, SuggestRow, TakeAnswer as CsTakeAnswer } from "./content-protocol";
import { base32Decode } from "@/app/lib/passwords/base32";
import { totp, totpSecondsLeft } from "@/app/lib/passwords/totp";
import { entryMatches } from "@/app/lib/passwords/domain-match";
import { assertion, clientDataJSON, fromB64url, rpIdAllowed, toB64url } from "@/app/lib/passwords/webauthn";
import type { VaultPasskey } from "@/app/lib/passwords/passkeys";
import type { EngineCall, TakeAnswer } from "./engine-protocol";
import type { EngineEvent } from "./engine";
import type { VaultAnchor, VaultItem, VaultSnapshot } from "@/app/lib/passwords/vault-material";
import { stampAregoCode } from "@/app/lib/arego-code";
import { deriveDeviceIdFromJwk } from "@/app/auth/device-id";

function area(a: chrome.storage.StorageArea): KV {
  return {
    async get(key) { return (await a.get(key))[key]; },
    async set(key, value) { await a.set({ [key]: value }); },
    async remove(key) { await a.remove(key); },
  };
}

const local = area(chrome.storage.local);
const session = area(chrome.storage.session);
export const store = new SealedStore(local, session);

const K_REMOVED = "removed";
const S_PENDING_ANCHOR = "pending_anchor";

function fromB64(text: string): Uint8Array {
  return Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
}
function b64url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function rawPoint(jwk: JsonWebKey): Uint8Array {
  const x = fromB64(jwk.x!.replace(/-/g, "+").replace(/_/g, "/").padEnd(44, "="));
  const y = fromB64(jwk.y!.replace(/-/g, "+").replace(/_/g, "/").padEnd(44, "="));
  return Uint8Array.from([4, ...x, ...y]);
}

// ── the engine: offscreen document (Chrome) or in this page (Firefox) ───────

type LocalEngine = { listenInbox(d: DeviceKey): void; takeAnchor(c: string): VaultAnchor | null; startFeed(d: DeviceKey, ch: string, p: string[]): Promise<void>; stop(): void };
let localEngine: LocalEngine | null = null;
const hasOffscreen = typeof chrome.offscreen?.createDocument === "function";

async function ensureEngine(): Promise<void> {
  if (hasOffscreen) {
    const open = await chrome.runtime.getContexts({ contextTypes: ["OFFSCREEN_DOCUMENT"] });
    if (!open.length) {
      await chrome.offscreen.createDocument({
        url: "engine.html",
        reasons: ["WEB_RTC"],
        justification: "Connection to the person's own Aregoland devices, to receive the vault.",
      });
    }
    return;
  }
  if (!localEngine) {
    const { Engine } = await import("./engine");
    localEngine = new Engine(onEngineEvent);
  }
}

async function call<T>(c: EngineCall): Promise<T> {
  await ensureEngine();
  if (localEngine) {
    switch (c.kind) {
      case "listen": localEngine.listenInbox(c.device); return { ok: true } as T;
      case "take": return { anchor: localEngine.takeAnchor(c.code) } as T;
      case "feed": await localEngine.startFeed(c.device, c.channel, c.peers); return { ok: true } as T;
      case "stop": localEngine.stop(); return { ok: true } as T;
    }
  }
  return chrome.runtime.sendMessage<T>({ to: "engine", ...c });
}

async function stopEngine(): Promise<void> {
  if (hasOffscreen) {
    const open = await chrome.runtime.getContexts({ contextTypes: ["OFFSCREEN_DOCUMENT"] });
    if (open.length) await chrome.offscreen.closeDocument();
    return;
  }
  localEngine?.stop();
}

async function startFeedIfUnlocked(): Promise<void> {
  if ((await store.lockState()) !== "unlocked" || (await local.get(K_REMOVED))) return;
  const state = await store.read();
  if (state?.channel && state.peers) await call({ kind: "feed", device: state.device, channel: state.channel, peers: state.peers });
}

/** Events one after the other: each reads and rewrites the sealed state, two at once would lose one. */
let engineEvents: Promise<void> = Promise.resolve();
function onEngineEvent(event: EngineEvent): void {
  engineEvents = engineEvents.then(() => handleEngineEvent(event)).catch(() => {});
}

async function handleEngineEvent(event: EngineEvent): Promise<void> {
  const state = await store.read();
  if (!state) return;
  if (event.kind === "snapshot") {
    const current = state.snapshot as { at?: number } | undefined;
    if (!current?.at || event.snapshot.at > current.at) await store.write({ ...state, snapshot: event.snapshot });
  } else if (event.kind === "peers") {
    await store.write({ ...state, peers: event.peers });
  } else if (event.kind === "removed") {
    await local.set(K_REMOVED, true);
    await stopEngine();
  }
}

// ── the toolbar mark ────────────────────────────────────────────────────────

/** Nothing when unlocked, a lock dot when locked, a grey dot when not paired. */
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
  // Locked: no key may stay in the engine. Not paired: the engine may be
  // listening for the parcel from the phone — it holds no vault then.
  if (s === "locked") await stopEngine().catch(() => {});
}

// ── answers to the extension's own pages ────────────────────────────────────

async function answer(req: Request): Promise<unknown> {
  switch (req.kind) {
    case "state": {
      const lock = await store.lockState();
      const pending = await session.get(S_PENDING_ANCHOR);
      const listening = !!(await session.get("pair_listening"));
      const s: StateAnswer = {
        lock,
        waitMs: await store.waitMs(),
        quickCredential: await store.quickCredential(),
        pairing: pending ? "code-ok" : listening ? "waiting" : "none",
        removed: !!(await local.get(K_REMOVED)),
      };
      if (lock === "unlocked") {
        const st = await store.read();
        const snap = st?.snapshot as { at?: number; items?: unknown[] } | undefined;
        s.entries = snap?.items?.length ?? 0;
        s.snapshotAt = snap?.at ?? null;
        s.until = ((await session.get("unlocked_until")) as number | undefined) ?? null;
      }
      return s;
    }
    case "pair-qr": {
      const device = await store.clearDeviceKey(deriveDeviceIdFromJwk);
      await call({ kind: "listen", device });
      await session.set("pair_listening", true);
      const label = new TextEncoder().encode(req.label.slice(0, 60));
      const qr = stampAregoCode("vault", `${device.deviceId}:${b64url(rawPoint(device.publicKeyJwk))}:${b64url(label)}`);
      return { qr, deviceId: device.deviceId } satisfies PairQrAnswer;
    }
    case "pair-code": {
      const { anchor } = await call<TakeAnswer>({ kind: "take", code: req.code });
      if (!anchor) return { ok: false } satisfies PairCodeAnswer;
      await session.set(S_PENDING_ANCHOR, anchor);
      return { ok: true } satisfies PairCodeAnswer;
    }
    case "pair-pin": {
      const anchor = (await session.get(S_PENDING_ANCHOR)) as VaultAnchor | undefined;
      if (!anchor) return { ok: false };
      const device = await store.clearDeviceKey(deriveDeviceIdFromJwk);
      const state: SealedState = { device, channel: anchor.channel, peers: anchor.peers, pairedAt: Date.now() };
      try {
        await store.setPin(req.pin, state);
      } catch {
        return { ok: false };
      }
      await session.remove(S_PENDING_ANCHOR);
      await session.remove("pair_listening");
      await local.remove(K_REMOVED);
      await startFeedIfUnlocked();
      await showState();
      return { ok: true };
    }
    case "unlock": {
      const r: UnlockAnswer = await store.unlock(req.pin);
      await showState();
      if (r.ok) await startFeedIfUnlocked();
      return r;
    }
    case "unlock-quick": {
      const ok = await store.unlockQuick(fromB64(req.prf));
      await showState();
      if (ok) await startFeedIfUnlocked();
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
    case "vault": {
      if ((await store.lockState()) !== "unlocked") return { ok: false } satisfies VaultAnswer;
      await store.touch();
      const snap = (await store.read())?.snapshot as VaultSnapshot | undefined;
      return {
        ok: true,
        items: snap?.items ?? [],
        filters: snap?.filters ?? [],
        hiddenFilters: snap?.hiddenFilters ?? [],
        snapshotAt: snap?.at ?? null,
      } satisfies VaultAnswer;
    }
    case "fill": {
      if ((await store.lockState()) !== "unlocked") return { ok: false, reason: "locked" } satisfies FillAnswer;
      const snap = (await store.read())?.snapshot as VaultSnapshot | undefined;
      const item = snap?.items.find((i) => i.id === req.id);
      if (!item) return { ok: false, reason: "unknown" } satisfies FillAnswer;
      // The page is asked here, not trusted from the window: only a page whose
      // registrable domain is the entry's gets its login.
      let pageHost: string | null = null;
      try {
        const tab = await chrome.tabs.get(req.tabId);
        pageHost = tab.url && /^https?:/i.test(tab.url) ? new URL(tab.url).hostname : null;
      } catch {
        pageHost = null;
      }
      if (!pageHost || !entryMatches(item.url, pageHost)) return { ok: false, reason: "not_this_page" } satisfies FillAnswer;
      try {
        const [res] = await chrome.scripting.executeScript({
          target: { tabId: req.tabId },
          func: fillLogin,
          args: [item.username ?? "", item.password ?? ""],
        });
        await store.touch();
        return res?.result === "filled" ? ({ ok: true } satisfies FillAnswer) : ({ ok: false, reason: "no_field" } satisfies FillAnswer);
      } catch {
        return { ok: false, reason: "failed" } satisfies FillAnswer;
      }
    }
    case "passkey-request":
    case "passkey-answer":
      return answerPasskey(req);
    case "wipe":
      await stopEngine().catch(() => {});
      await store.wipe();
      await local.remove(K_REMOVED);
      await session.remove(S_PENDING_ANCHOR);
      await session.remove("pair_listening");
      await showState("unpaired");
      return { ok: true };
  }
}

// ── the fill card's channel (597ax) ─────────────────────────────────────────

/** The page a content-script message comes from: its host, from the sender — never from the message. */
function pageOf(sender: chrome.runtime.MessageSender): { host: string; tabId: number } | null {
  if (!sender.tab?.id || !sender.url || !/^https?:/i.test(sender.url)) return null;
  try {
    return { host: new URL(sender.url).hostname, tabId: sender.tab.id };
  } catch {
    return null;
  }
}

async function codeNow(item: VaultItem): Promise<{ code: string; left: number } | null> {
  const otp = item.otp;
  const secret = otp ? base32Decode(otp.secret) : null;
  if (!otp || !secret?.length) return null;
  const now = Date.now();
  return { code: await totp(secret, now, otp), left: totpSecondsLeft(now, otp.period) };
}

function fitsField(item: VaultItem, field: FieldKind): boolean {
  return field === "code" ? !!item.otp : !!(item.username || item.password);
}

async function answerContent(req: ContentRequest, page: { host: string; tabId: number }): Promise<unknown> {
  const lock = await store.lockState();
  if (req.kind === "cs-open") {
    // The window, as its own small window: a content script cannot open the toolbar popup.
    await chrome.windows.create({ url: chrome.runtime.getURL(`popup.html?tab=${page.tabId}`), type: "popup", width: 380, height: 620 });
    return { ok: true };
  }
  if (lock === "unpaired") return { state: "none" } satisfies SuggestAnswer;
  if (lock === "locked") return req.kind === "cs-suggest" ? ({ state: "locked" } satisfies SuggestAnswer) : ({ ok: false } satisfies CsTakeAnswer);
  const snap = (await store.read())?.snapshot as VaultSnapshot | undefined;
  const matching = (snap?.items ?? []).filter((i) => entryMatches(i.url, page.host) && fitsField(i, req.field));
  if (req.kind === "cs-suggest") {
    if (!matching.length) return { state: "none" } satisfies SuggestAnswer;
    const rows: SuggestRow[] = [];
    for (const i of [...matching].sort((a, b) => a.name.localeCompare(b.name, LANGUAGE))) {
      if (req.field === "code") {
        const c = await codeNow(i);
        if (c) rows.push({ id: i.id, name: i.name, title: i.name, code: c.code, left: c.left });
      } else {
        rows.push({ id: i.id, name: i.name, title: i.username ? `${i.name} · ${i.username}` : i.name });
      }
    }
    return { state: "rows", rows } satisfies SuggestAnswer;
  }
  // cs-take: the domain is checked again here, with the entry asked for.
  const item = matching.find((i) => i.id === req.id);
  if (!item) return { ok: false } satisfies CsTakeAnswer;
  await store.touch();
  if (req.field === "code") {
    const c = await codeNow(item);
    return c ? ({ ok: true, code: c.code } satisfies CsTakeAnswer) : ({ ok: false } satisfies CsTakeAnswer);
  }
  return { ok: true, username: item.username ?? "", password: item.password ?? "" } satisfies CsTakeAnswer;
}

const CONTENT_KINDS = new Set(["cs-suggest", "cs-take", "cs-open"]);

// ── passkeys on the PC (597cv) ──────────────────────────────────────────────

/** A page's passkey request while the person decides in the window. */
interface PendingPasskey {
  kind: "get" | "create";
  port: chrome.runtime.Port;
  rpId: string;
  origin: string;
  challenge: string;
  allow: string[];
  windowId?: number;
  done: boolean;
}
const pendingPasskeys = new Map<string, PendingPasskey>();

function settle(reqId: string, answer: Record<string, unknown>): void {
  const p = pendingPasskeys.get(reqId);
  if (!p || p.done) return;
  p.done = true;
  pendingPasskeys.delete(reqId);
  try {
    p.port.postMessage(answer);
  } catch {
    /* the page is gone */
  }
}

/** The vault's passkeys a page may use: the rpId allowed for the page, the same rpId, in `allow` if the page names any. */
async function passkeysFor(rpId: string, allow: string[]): Promise<VaultPasskey[] | null> {
  if ((await store.lockState()) !== "unlocked") return null;
  const snap = (await store.read())?.snapshot as VaultSnapshot | undefined;
  return (snap?.passkeys ?? []).filter((pk) => pk.rpId === rpId.toLowerCase() && (!allow.length || allow.includes(pk.id)));
}

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== "passkey" || !port.sender || port.sender.id !== chrome.runtime.id) return;
  const page = pageOf(port.sender);
  let origin = "";
  try {
    origin = port.sender.url ? new URL(port.sender.url).origin : "";
  } catch {
    origin = "";
  }
  port.onMessage.addListener((raw) => {
    void (async () => {
      const m = raw as { kind?: string; rpId?: string; challenge?: string; allow?: unknown };
      const rpId = typeof m.rpId === "string" ? m.rpId.toLowerCase() : "";
      const lock = await store.lockState();
      // Unpaired, no web page, or an rpId the page may not use: the browser takes it, as if we were not there.
      if (lock === "unpaired" || !page || !origin.startsWith("https://") || !rpIdAllowed(rpId, page.host)) {
        port.postMessage(m.kind === "create" ? { pass: true } : { ok: false });
        return;
      }
      const allow = Array.isArray(m.allow) ? m.allow.filter((x): x is string => typeof x === "string") : [];
      if (m.kind === "get") {
        const mine = await passkeysFor(rpId, allow);
        // Unlocked and nothing for this site: no window at all.
        if (mine && !mine.length) { port.postMessage({ ok: false }); return; }
      } else if (m.kind !== "create") {
        port.postMessage({ ok: false });
        return;
      }
      const reqId = crypto.randomUUID();
      const pending: PendingPasskey = { kind: m.kind, port, rpId, origin, challenge: typeof m.challenge === "string" ? m.challenge : "", allow, done: false };
      pendingPasskeys.set(reqId, pending);
      port.onDisconnect.addListener(() => {
        pendingPasskeys.delete(reqId);
        if (pending.windowId !== undefined) void chrome.windows.remove(pending.windowId).catch(() => {});
      });
      const win = await chrome.windows.create({ url: chrome.runtime.getURL(`popup.html?passkey=${reqId}`), type: "popup", width: 380, height: 560 });
      pending.windowId = win.id;
    })();
  });
});

// The window closed without a decision: a sign-in goes on to the browser, a creation too.
chrome.windows.onRemoved.addListener((windowId) => {
  for (const [reqId, p] of pendingPasskeys) {
    if (p.windowId === windowId) settle(reqId, p.kind === "create" ? { pass: true } : { ok: false });
  }
});

async function answerPasskey(req: Extract<Request, { kind: "passkey-request" | "passkey-answer" }>): Promise<unknown> {
  const p = pendingPasskeys.get(req.reqId);
  if (!p) return { ok: false, gone: true } satisfies PasskeyPromptAnswer;
  if (req.kind === "passkey-request") {
    const lock = await store.lockState();
    const rows = (await passkeysFor(p.rpId, p.allow)) ?? [];
    return {
      ok: true,
      kind: p.kind,
      site: p.rpId,
      locked: lock !== "unlocked",
      rows: rows.map((r) => ({ id: r.id, userName: r.userName, createdAt: r.createdAt, createdOn: r.createdOn })),
    } satisfies PasskeyPromptAnswer;
  }
  // passkey-answer
  if (p.kind === "create") {
    settle(req.reqId, req.choice === "cancel" ? { cancel: true } : { pass: true });
    return { ok: true };
  }
  if (req.choice !== "use" || !req.id) {
    settle(req.reqId, { ok: false });
    return { ok: true };
  }
  const mine = await passkeysFor(p.rpId, p.allow);
  const pk = mine?.find((x) => x.id === req.id);
  if (!pk) return { ok: false };
  const clientData = clientDataJSON("webauthn.get", fromB64url(p.challenge), p.origin);
  // The person picked it in our window while the extension was unlocked: user verified.
  const a = await assertion(pk.rpId, pk.privateKey, clientData, true);
  await store.touch();
  settle(req.reqId, {
    ok: true,
    credential: {
      id: pk.id,
      clientDataJSON: toB64url(clientData),
      authenticatorData: toB64url(a.authenticatorData),
      signature: toB64url(a.signature),
      userHandle: pk.userHandle,
    },
  });
  return { ok: true };
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  // 597ax: a content script (same id, a web page's url) reaches only its own
  // narrow channel — never the vault requests of the extension's own pages.
  if (sender.id === chrome.runtime.id && sender.tab && !sender.url?.startsWith(chrome.runtime.getURL(""))) {
    const req = message as ContentRequest;
    const page = pageOf(sender);
    if (!page || !CONTENT_KINDS.has(req?.kind)) return false;
    void answerContent(req, page).then(sendResponse, () => sendResponse({ state: "none" }));
    return true;
  }
  // 3384l: only the extension's own pages (popup, engine) — a content script
  // has the same id but a web page's url, and must never reach the vault.
  if (sender.id !== chrome.runtime.id || !sender.url?.startsWith(chrome.runtime.getURL(""))) return false;
  const m = message as { to?: string; kind?: string; event?: EngineEvent };
  if (m.to === "engine") return false;
  if (m.to === "background" && m.kind === "engine-event" && m.event) {
    onEngineEvent(m.event);
    return false;
  }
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
void showState().then(() => startFeedIfUnlocked()).catch(() => {});
