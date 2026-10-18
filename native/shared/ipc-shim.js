/*
 * The seam of the native shells (cover sheet 2711, card 0.91 „The seam").
 *
 * The bundle finds a shell by `window.__TAURI_INTERNALS__` and calls it through
 * `@tauri-apps/api/core` (`invoke`, `transformCallback`, `Channel`). This file
 * gives the bundle exactly that object, so the page runs UNCHANGED in the
 * Kotlin and the iOS shell as it does in Tauri. Both shells inject it at
 * document start into the main frame of their own origin only.
 *
 * Transport, picked at call time (the native object may appear after this runs):
 *   Android: `window.__aregolandIpc` — the WebMessageListener object, bound by
 *            the shell to the origin http://tauri.localhost; replies come back
 *            as its `message` events.
 *   iOS:     `window.webkit.messageHandlers.aregolandIpc` — a
 *            WKScriptMessageHandlerWithReply; `postMessage` returns the reply.
 *            Events (callbacks) come the other way through
 *            `window.__aregolandIpcIncoming(raw)`, which the shell calls; it
 *            takes callbacks only, never a reply (3375ab).
 *
 * Wire format, both ways a JSON string:
 *   page → shell  {"id":n,"cmd":"…","args":{…}}
 *   shell → page  {"kind":"reply","id":n,"ok":true,"value":…}
 *                 {"kind":"reply","id":n,"ok":false,"error":"…"}
 *                 {"kind":"callback","callbackId":n,"payload":…}   (events: a Channel's
 *                 {index, message}, or a `listen` event's {event, id, payload})
 * A rejection carries the shell's message string, like Tauri's.
 */
/* global window */
(function () {
  'use strict';
  // Main frame only. The shell refuses frames on its side too; here an iframe
  // simply never sees a shell, so nothing in it can even try.
  if (window !== window.top) return;
  if (window.__TAURI_INTERNALS__) return;

  var nextId = 1;
  var pending = {};
  var callbacks = {};
  var androidWired = false;

  function settle(raw) {
    var msg;
    try { msg = typeof raw === 'string' ? JSON.parse(raw) : raw; } catch { return; }
    if (!msg || typeof msg !== 'object') return;
    if (msg.kind === 'reply') {
      var p = pending[msg.id];
      if (!p) return;
      delete pending[msg.id];
      if (msg.ok) p.resolve(msg.value === undefined ? null : msg.value);
      else p.reject(typeof msg.error === 'string' ? msg.error : 'native_error');
    } else if (msg.kind === 'callback') {
      var cb = callbacks[msg.callbackId];
      if (cb) cb(msg.payload);
    }
  }

  function androidPort() {
    var port = window.__aregolandIpc;
    if (!port) return null;
    if (!androidWired) {
      port.onmessage = function (event) { settle(event.data); };
      androidWired = true;
    }
    return port;
  }

  function iosHandler() {
    var w = window.webkit;
    return w && w.messageHandlers && w.messageHandlers.aregolandIpc ? w.messageHandlers.aregolandIpc : null;
  }

  function transformCallback(callback, once) {
    var id = nextId++;
    callbacks[id] = function (payload) {
      if (once) delete callbacks[id];
      if (typeof callback === 'function') callback(payload);
    };
    return id;
  }

  function unregisterCallback(id) {
    delete callbacks[id];
  }

  function invoke(cmd, args) {
    return new Promise(function (resolve, reject) {
      var id = nextId++;
      var wire;
      try {
        // A Channel serialises itself as "__CHANNEL__:<id>" through its toJSON.
        wire = JSON.stringify({ id: id, cmd: String(cmd), args: args === undefined ? {} : args });
      } catch {
        reject('ipc_bad_args');
        return;
      }
      var port = androidPort();
      if (port) {
        pending[id] = { resolve: resolve, reject: reject };
        port.postMessage(wire);
        return;
      }
      var handler = iosHandler();
      if (handler) {
        pending[id] = { resolve: resolve, reject: reject };
        handler.postMessage(wire).then(settle, function () {
          if (pending[id]) { delete pending[id]; reject('ipc_unavailable'); }
        });
        return;
      }
      reject('ipc_unavailable');
    });
  }

  function convertFileSrc(filePath, protocol) {
    // Android/Windows form of Tauri: http://<protocol>.localhost/<path>.
    return 'http://' + (protocol || 'asset') + '.localhost/' + encodeURIComponent(filePath);
  }

  // iOS: the shell's way in for events — callbacks only, so nothing on the page
  // can settle a pending call by calling it. Only where the iOS handler exists.
  if (iosHandler()) {
    Object.defineProperty(window, '__aregolandIpcIncoming', {
      value: function (raw) {
        var msg;
        try { msg = typeof raw === 'string' ? JSON.parse(raw) : raw; } catch { return; }
        if (msg && msg.kind === 'callback') settle(msg);
      },
      writable: false,
      configurable: false,
      enumerable: false,
    });
  }

  // `unlisten` from @tauri-apps/api/event calls this before it tells the shell.
  // Tauri drops its own bookkeeping there; here the shell holds the listener
  // list, and `plugin:event|unlisten` clears it.
  Object.defineProperty(window, '__TAURI_EVENT_PLUGIN_INTERNALS__', {
    value: Object.freeze({ unregisterListener: function () {} }),
    writable: false,
    configurable: false,
    enumerable: false,
  });

  Object.defineProperty(window, '__TAURI_INTERNALS__', {
    value: Object.freeze({
      invoke: invoke,
      transformCallback: transformCallback,
      unregisterCallback: unregisterCallback,
      convertFileSrc: convertFileSrc,
      metadata: Object.freeze({
        currentWindow: Object.freeze({ label: 'main' }),
        currentWebview: Object.freeze({ windowLabel: 'main', label: 'main' }),
      }),
      plugins: Object.freeze({}),
    }),
    writable: false,
    configurable: false,
    enumerable: false,
  });
})();
