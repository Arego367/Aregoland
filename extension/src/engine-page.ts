/**
 * Chrome's offscreen document hosting the engine (597av). A service worker has
 * no WebRTC; this page has, and it lives only as long as the background keeps
 * it — closing it on lock takes every key in it along.
 */
import "./storage-shim";
import { Engine } from "./engine";
import type { EngineCall } from "./engine-protocol";

const engine = new Engine((event) => { void chrome.runtime.sendMessage({ to: "background", kind: "engine-event", event }); });

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (sender.id !== chrome.runtime.id) return false;
  const call = message as EngineCall & { to?: string };
  if (call.to !== "engine") return false;
  switch (call.kind) {
    case "listen": engine.listenInbox(call.device); sendResponse({ ok: true }); return false;
    case "take": sendResponse({ anchor: engine.takeAnchor(call.code) }); return false;
    case "feed": void engine.startFeed(call.device, call.channel, call.peers).then(() => sendResponse({ ok: true })); return true;
    case "stop": engine.stop(); sendResponse({ ok: true }); return false;
  }
  return false;
});
