/**
 * The extension window (597au/av): pairing (QR + code from the phone + PIN),
 * unlock (PIN, Windows Hello / Touch ID), the removed state, and for now a
 * count of what arrived. The full window with the entries (0.1.101) is part c
 * of 597r.
 */

import { TEXTS, fill } from "./texts";
import type { PairCodeAnswer, PairQrAnswer, Request, StateAnswer, UnlockAnswer } from "./messages";
import { assertQuickUnlock, quickUnlockAvailable, registerQuickUnlock } from "./quick-unlock";
import { encodeQr, qrMatrixToPath } from "@/app/lib/qr-encode";

const app = document.getElementById("app")!;

function ask<T>(req: Request): Promise<T> {
  return chrome.runtime.sendMessage<T>(req);
}
function toB64(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes));
}
function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, unknown> = {}, ...kids: (Node | string)[]): HTMLElementTagNameMap[K] {
  const node = Object.assign(document.createElement(tag), props);
  for (const k of kids) node.append(k);
  return node;
}

function head(state: StateAnswer["lock"]): HTMLElement {
  const chip = { unpaired: TEXTS.stateUnpaired, locked: TEXTS.stateLocked, unlocked: TEXTS.stateUnlocked }[state];
  const kids: (Node | string)[] = [el("h1", { textContent: TEXTS.name }), el("span", { className: "chip", textContent: chip })];
  if (state === "unlocked") kids.push(el("button", { className: "small", textContent: TEXTS.lock, onclick: async () => { await ask({ kind: "lock" }); void render(); } }));
  return el("header", {}, ...kids);
}

/** „Chrome auf Windows" — what the phone shows as this extension's name. */
function browserLabel(): string {
  const ua = navigator.userAgent;
  const browser = /Firefox\//.test(ua) ? "Firefox" : /Edg\//.test(ua) ? "Edge" : /Brave/.test(ua) ? "Brave" : "Chrome";
  const os = /Windows/.test(ua) ? "Windows" : /Mac OS X/.test(ua) ? "macOS" : /Linux/.test(ua) ? "Linux" : "";
  return os ? `${browser} auf ${os}` : browser;
}

function qrSvg(text: string): SVGSVGElement {
  const m = encodeQr(text, "M");
  const n = m.length;
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", `-2 -2 ${n + 4} ${n + 4}`);
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", TEXTS.pairTitle);
  svg.classList.add("qr");
  const bg = document.createElementNS("http://www.w3.org/2000/svg", "rect");
  for (const [k, v] of Object.entries({ x: "-2", y: "-2", width: String(n + 4), height: String(n + 4), fill: "#fff" })) bg.setAttribute(k, v);
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("d", qrMatrixToPath(m));
  path.setAttribute("fill", "#000");
  svg.append(bg, path);
  return svg;
}

async function renderPairing(s: StateAnswer): Promise<void> {
  if (s.pairing === "code-ok") {
    const err = el("div", { className: "err", role: "alert" });
    const p1 = el("input", { type: "password", inputMode: "numeric", autocomplete: "new-password", id: "p1" });
    const p2 = el("input", { type: "password", inputMode: "numeric", autocomplete: "new-password", id: "p2" });
    app.append(
      el("h2", { textContent: TEXTS.pinSetTitle }),
      el("p", { textContent: TEXTS.pinSetHint }),
      el("form", {
        onsubmit: async (ev: Event) => {
          ev.preventDefault();
          if (!/^\d{6,}$/.test(p1.value)) { err.textContent = TEXTS.pinTooShort; return; }
          if (p1.value !== p2.value) { err.textContent = TEXTS.pinSetMismatch; return; }
          const r = await ask<{ ok: boolean }>({ kind: "pair-pin", pin: p1.value });
          if (r.ok) void render();
          else err.textContent = TEXTS.pinTooShort;
        },
      },
      el("label", { htmlFor: "p1", textContent: TEXTS.pinSetLabel }), p1,
      el("label", { htmlFor: "p2", textContent: TEXTS.pinSetRepeat }), p2,
      err, el("button", { className: "primary", type: "submit", textContent: TEXTS.pinSetSubmit })),
    );
    p1.focus();
    return;
  }
  const { qr } = await ask<PairQrAnswer>({ kind: "pair-qr", label: browserLabel() });
  const copyBtn = el("button", { className: "small", textContent: TEXTS.pairCopy });
  copyBtn.onclick = async () => { try { await navigator.clipboard.writeText(qr); copyBtn.textContent = TEXTS.pairCopied; } catch { /* select by hand */ } };
  const err = el("div", { className: "err", role: "alert" });
  const code = el("input", { type: "text", autocomplete: "off", autocapitalize: "characters", spellcheck: false, maxLength: 6, id: "code" });
  app.append(
    el("h2", { textContent: TEXTS.pairTitle }),
    el("p", { textContent: TEXTS.pairStep1 }),
    qrSvg(qr),
    el("p", { textContent: TEXTS.pairCodeAsText }),
    el("code", { className: "long", textContent: qr }),
    copyBtn,
    el("p", { textContent: TEXTS.pairStep2 }),
    el("form", {
      onsubmit: async (ev: Event) => {
        ev.preventDefault();
        const r = await ask<PairCodeAnswer>({ kind: "pair-code", code: code.value });
        if (r.ok) { void render(); return; }
        err.textContent = TEXTS.pairCodeWrong;
        code.value = "";
      },
    }, el("label", { htmlFor: "code", textContent: TEXTS.pairCodeLabel }), code, err, el("button", { className: "primary", type: "submit", textContent: TEXTS.pairCodeSubmit })),
  );
}

async function renderUnlocked(s: StateAnswer): Promise<void> {
  void ask({ kind: "touch" });
  app.append(el("p", { textContent: s.snapshotAt ? (s.entries === 1 ? TEXTS.unlockedCountOne : fill(TEXTS.unlockedCount, { n: s.entries ?? 0 })) : TEXTS.unlockedWaiting }));
  if (!s.quickCredential && (await quickUnlockAvailable())) {
    app.append(el("button", {
      textContent: TEXTS.quickOffer,
      onclick: async () => {
        const reg = await registerQuickUnlock(crypto.randomUUID());
        if (reg && (await ask<{ ok: boolean }>({ kind: "enable-quick", prf: toB64(reg.prf), credentialId: reg.credentialId })).ok) void render();
        else app.append(el("p", { textContent: TEXTS.quickUnavailable }));
      },
    }));
  } else if (s.quickCredential) {
    app.append(el("p", { textContent: TEXTS.quickOn }));
  }
}

async function renderLocked(s: StateAnswer): Promise<void> {
  const err = el("div", { className: "err", role: "alert" });
  if (s.waitMs > 0) err.textContent = fill(TEXTS.pinWait, { s: Math.ceil(s.waitMs / 1000) });
  const input = el("input", { type: "password", inputMode: "numeric", autocomplete: "off", id: "pin" });
  app.append(el("form", {
    onsubmit: async (ev: Event) => {
      ev.preventDefault();
      const r = await ask<UnlockAnswer>({ kind: "unlock", pin: input.value });
      input.value = "";
      if (r.ok) { void render(); return; }
      err.textContent = r.reason === "wait" ? fill(TEXTS.pinWait, { s: Math.ceil((r.waitMs ?? 0) / 1000) }) : TEXTS.pinWrong;
    },
  }, el("label", { htmlFor: "pin", textContent: TEXTS.pinLabel }), input, err, el("button", { className: "primary", type: "submit", textContent: TEXTS.pinUnlock })));
  if (s.quickCredential && (await quickUnlockAvailable())) {
    app.append(el("button", {
      textContent: TEXTS.quickUnlock,
      onclick: async () => {
        const prf = await assertQuickUnlock(s.quickCredential!);
        if (prf && (await ask<UnlockAnswer>({ kind: "unlock-quick", prf: toB64(prf) })).ok) void render();
      },
    }));
  }
  app.append(el("p", { textContent: TEXTS.forgotPin }));
  input.focus();
}

async function render(): Promise<void> {
  const s = await ask<StateAnswer>({ kind: "state" });
  app.replaceChildren(head(s.lock));
  if (s.removed) {
    app.append(
      el("h2", { textContent: TEXTS.removedTitle }),
      el("p", { textContent: TEXTS.removedHint }),
      el("button", { className: "danger", textContent: TEXTS.removedWipe, onclick: async () => { await ask({ kind: "wipe" }); void render(); } }),
    );
    return;
  }
  if (s.lock === "unpaired") return renderPairing(s);
  if (s.lock === "unlocked") return renderUnlocked(s);
  return renderLocked(s);
}

void render();
