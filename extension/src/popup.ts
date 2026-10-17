/**
 * The extension window, first form (597au): what state it is in, the PIN to
 * unlock, Windows Hello / Touch ID where the browser offers it, lock. The full
 * window with the entries (0.1.101) is part c of 597r; pairing is part b.
 */

import { TEXTS, fill } from "./texts";
import type { Request, StateAnswer, UnlockAnswer } from "./messages";
import { assertQuickUnlock, quickUnlockAvailable } from "./quick-unlock";

const app = document.getElementById("app")!;

function ask<T>(req: Request): Promise<T> {
  return chrome.runtime.sendMessage<T>(req);
}

function toB64(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes));
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> = {}, ...kids: (Node | string)[]): HTMLElementTagNameMap[K] {
  const node = Object.assign(document.createElement(tag), props);
  for (const k of kids) node.append(k);
  return node;
}

function head(state: StateAnswer["lock"]): HTMLElement {
  const chip = { unpaired: TEXTS.stateUnpaired, locked: TEXTS.stateLocked, unlocked: TEXTS.stateUnlocked }[state];
  return el("header", {}, el("h1", { textContent: TEXTS.name }), el("span", { className: "chip", textContent: chip }));
}

async function render(): Promise<void> {
  const s = await ask<StateAnswer>({ kind: "state" });
  app.replaceChildren(head(s.lock));
  if (s.lock === "unpaired") {
    app.append(el("p", { textContent: TEXTS.unpairedHint }));
    return;
  }
  if (s.lock === "unlocked") {
    void ask({ kind: "touch" });
    app.append(el("button", { textContent: TEXTS.lock, onclick: async () => { await ask({ kind: "lock" }); void render(); } }));
    return;
  }
  const err = el("div", { className: "err", role: "alert" } as Partial<HTMLDivElement>);
  if (s.waitMs > 0) err.textContent = fill(TEXTS.pinWait, { s: Math.ceil(s.waitMs / 1000) });
  const input = el("input", { type: "password", inputMode: "numeric", autocomplete: "off", id: "pin" });
  const form = el("form", {
    onsubmit: async (ev: Event) => {
      ev.preventDefault();
      const r = await ask<UnlockAnswer>({ kind: "unlock", pin: input.value });
      input.value = "";
      if (r.ok) { void render(); return; }
      err.textContent = r.reason === "wait" ? fill(TEXTS.pinWait, { s: Math.ceil((r.waitMs ?? 0) / 1000) }) : TEXTS.pinWrong;
    },
  }, el("label", { htmlFor: "pin", textContent: TEXTS.pinLabel }), input, err, el("button", { className: "primary", type: "submit", textContent: TEXTS.pinUnlock }));
  app.append(form);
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

void render();
