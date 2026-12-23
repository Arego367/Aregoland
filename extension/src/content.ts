/**
 * The fill card on someone else's page (block 0.1.100; 597ax; Aras F4 = A: at
 * once on focus). Runs as the extension's content script in the top frame of
 * every http(s) page — and holds no vault: it asks the background, which
 * answers from the page's domain only (see `content-protocol.ts`).
 *
 * - A login field (user or password) or a 2FA code field gets the card under it
 *   when the vault has entries for this domain; otherwise nothing at all.
 * - Locked: one row `cardLocked` that opens
 *   the extension window — never a PIN field in the page.
 * - Drawn in a closed Shadow DOM: the page's CSS cannot reach in, ours not out,
 *   and the page's scripts cannot read the rows.
 * - Keys: ↓ from the field into the card, ↑/↓ in it, Enter takes, Esc closes
 *   and returns to the field. Only a real (trusted) click or key takes a row.
 */
import { fieldKind, loginPair, putValue, type FieldKind } from "./fields";
import type { ContentRequest, SuggestAnswer, SuggestRow, TakeAnswer } from "./content-protocol";
import { CARD_LANGUAGE, CARD_TEXTS } from "./card-texts";
import { fill, isRtl } from "./language";

const CSS = `
:host { all: initial; }
.card { position: absolute; z-index: 2147483647; min-width: 260px; max-width: 360px; box-sizing: border-box;
  font: 14px/1.35 system-ui, -apple-system, "Segoe UI", sans-serif; color: #111827; background: #fff;
  border: 1px solid #e5e7eb; border-radius: 12px; box-shadow: 0 10px 28px rgba(0,0,0,.18); padding: 4px; }
@media (prefers-color-scheme: dark) { .card { color: #e8eaf0; background: #171a21; border-color: #2a2f3a; } .muted { color: #9aa3b2 !important; } button:hover, button:focus-visible { background: #1f232c !important; } }
button { all: unset; box-sizing: border-box; display: flex; align-items: center; gap: 10px; width: 100%; min-height: 44px; padding: 6px 8px; border-radius: 8px; cursor: pointer; }
button:hover, button:focus-visible { background: #f1f2f6; outline: none; }
button:focus-visible { box-shadow: inset 0 0 0 2px #6366f1; }
.tile { width: 28px; height: 28px; border-radius: 8px; background: #4f46e5; color: #fff; display: inline-flex; align-items: center; justify-content: center; font-weight: 700; flex: none; }
.txt { display: flex; flex-direction: column; min-width: 0; }
.title { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.code { font: 600 15px ui-monospace, monospace; letter-spacing: .04em; direction: ltr; unicode-bidi: isolate; text-align: start; }
.muted { color: #4b5563; font-size: 12px; }
.foot { display: flex; align-items: center; gap: 6px; padding: 6px 8px 4px; font-size: 11px; }
.mark { width: 16px; height: 16px; border-radius: 4px; background: #6366f1; color: #fff; font: 700 10px system-ui; display: inline-flex; align-items: center; justify-content: center; }
`;

let host: HTMLElement | null = null;
let card: HTMLElement | null = null;
let field: HTMLInputElement | null = null;
let kind: FieldKind | null = null;
let ticker: ReturnType<typeof setInterval> | null = null;
let asking = 0;
/** The field focus goes back to after a take or Esc — that one focus opens no card again. */
let quietOnce: HTMLInputElement | null = null;

function ask<T>(req: ContentRequest): Promise<T> {
  return chrome.runtime.sendMessage<T>(req);
}

function close(returnFocus = false): void {
  if (ticker) clearInterval(ticker);
  ticker = null;
  host?.remove();
  host = card = null;
  if (field) {
    field.removeAttribute("aria-expanded");
    if (returnFocus) {
      quietOnce = field;
      field.focus();
    }
  }
}

function place(): void {
  if (!card || !field) return;
  const r = field.getBoundingClientRect();
  card.style.left = `${Math.max(4, r.left + window.scrollX)}px`;
  card.style.top = `${r.bottom + window.scrollY + 4}px`;
  card.style.minWidth = `${Math.max(260, Math.min(360, r.width))}px`;
}

function rowsIn(): HTMLButtonElement[] {
  return card ? Array.from(card.querySelectorAll("button")) : [];
}

function split(code: string): string {
  return code.length === 6 ? `${code.slice(0, 3)} ${code.slice(3)}` : code.length === 8 ? `${code.slice(0, 4)} ${code.slice(4)}` : code;
}

async function take(row: SuggestRow, ev: Event): Promise<void> {
  // Only the person: a page cannot click into our closed shadow, but nothing is taken on a synthetic event.
  if (!ev.isTrusted || !field || !kind) return;
  const target = field;
  const answer = await ask<TakeAnswer>({ kind: "cs-take", field: kind, id: row.id });
  if (!answer.ok) { close(true); return; }
  if (kind === "code") {
    putValue(target, answer.code ?? "");
  } else {
    const { user, password } = loginPair(target);
    if (user && answer.username) putValue(user, answer.username);
    if (password && answer.password) putValue(password, answer.password);
  }
  close(false);
  quietOnce = target;
  target.focus();
}

function buildRow(row: SuggestRow): HTMLButtonElement {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.setAttribute("role", "option");
  const tile = Object.assign(document.createElement("span"), { className: "tile", textContent: (row.name.trim()[0] ?? "?").toUpperCase() });
  tile.setAttribute("aria-hidden", "true");
  const txt = Object.assign(document.createElement("span"), { className: "txt" });
  if (row.code !== undefined) {
    txt.append(Object.assign(document.createElement("span"), { className: "title", textContent: fill(CARD_TEXTS.cardCodeTitle, { name: row.name }) }));
    const line = Object.assign(document.createElement("span"), { className: "code" });
    const left = Object.assign(document.createElement("span"), { className: "muted" });
    let s = row.left ?? 30;
    const paint = () => {
      line.textContent = split(row.code ?? "");
      left.textContent = fill(CARD_TEXTS.cardSecondsLeft, { s });
    };
    paint();
    txt.append(line, left);
    // Count down here; when the code runs out, ask for the new one.
    const tick = setInterval(() => {
      if (!btn.isConnected) { clearInterval(tick); return; }
      s -= 1;
      if (s <= 0) { clearInterval(tick); if (field && kind) void open(field, kind); return; }
      paint();
    }, 1000);
  } else {
    txt.append(Object.assign(document.createElement("span"), { className: "title", textContent: row.title }));
  }
  btn.append(tile, txt);
  btn.addEventListener("click", (ev) => void take(row, ev));
  return btn;
}

function show(rows: HTMLButtonElement[]): void {
  close(false);
  if (!field) return;
  host = document.createElement("aregoland-fill");
  const root = host.attachShadow({ mode: "closed" });
  const style = document.createElement("style");
  style.textContent = CSS;
  card = document.createElement("div");
  card.className = "card";
  card.lang = CARD_LANGUAGE;
  card.dir = isRtl(CARD_LANGUAGE) ? "rtl" : "ltr";
  card.setAttribute("role", "listbox");
  card.setAttribute("aria-label", CARD_TEXTS.cardAria);
  card.append(...rows);
  const foot = Object.assign(document.createElement("div"), { className: "foot muted" });
  const mark = Object.assign(document.createElement("span"), { className: "mark", textContent: "A" });
  mark.setAttribute("aria-hidden", "true");
  foot.append(mark, CARD_TEXTS.name);
  card.append(foot);
  card.addEventListener("keydown", (ev) => {
    const list = rowsIn();
    const at = list.indexOf(root.activeElement as HTMLButtonElement);
    if (ev.key === "ArrowDown") { ev.preventDefault(); list[Math.min(list.length - 1, at + 1)]?.focus(); }
    else if (ev.key === "ArrowUp") { ev.preventDefault(); if (at <= 0) close(true); else list[at - 1]?.focus(); }
    else if (ev.key === "Escape") { ev.preventDefault(); close(true); }
  });
  card.addEventListener("focusout", () => setTimeout(() => { if (host && !root.activeElement && document.activeElement !== field) close(false); }, 0));
  root.append(style, card);
  document.documentElement.append(host);
  field.setAttribute("aria-expanded", "true");
  place();
}

async function open(el: HTMLInputElement, k: FieldKind): Promise<void> {
  field = el;
  kind = k;
  const mine = ++asking;
  let answer: SuggestAnswer;
  try {
    answer = await ask<SuggestAnswer>({ kind: "cs-suggest", field: k });
  } catch {
    return; // the extension was updated or removed: stay silent
  }
  if (mine !== asking || document.activeElement !== el) return;
  if (answer.state === "none") { close(false); return; }
  if (answer.state === "locked") {
    // A code field on a locked vault gets nothing: there is no entry to know of yet.
    if (k === "code") { close(false); return; }
    const btn = document.createElement("button");
    btn.type = "button";
    btn.setAttribute("role", "option");
    btn.textContent = CARD_TEXTS.cardLocked;
    btn.addEventListener("click", (ev) => { if (ev.isTrusted) { void ask({ kind: "cs-open" }); close(false); } });
    show([btn]);
    return;
  }
  show(answer.rows.map(buildRow));
}

document.addEventListener("focusin", (ev) => {
  // Focus moving into the card arrives here retargeted to its host element.
  if (host && ev.target === host) return;
  if (quietOnce && ev.target === quietOnce) { quietOnce = null; return; }
  quietOnce = null;
  const k = fieldKind(ev.target as Element);
  if (!k) { if (host && ev.target !== field) close(false); return; }
  const el = ev.target as HTMLInputElement;
  el.setAttribute("aria-haspopup", "listbox");
  void open(el, k);
}, true);

document.addEventListener("focusout", (ev) => {
  if (ev.target !== field) return;
  // Into the card is fine; anywhere else closes it.
  setTimeout(() => { if (host && document.activeElement !== field && document.activeElement !== host) close(false); }, 0);
}, true);

document.addEventListener("keydown", (ev) => {
  if (!host || ev.target !== field) return;
  if (ev.key === "ArrowDown") { ev.preventDefault(); rowsIn()[0]?.focus(); }
  else if (ev.key === "Escape") { ev.preventDefault(); close(true); }
}, true);

window.addEventListener("scroll", place, { passive: true, capture: true });
window.addEventListener("resize", place);

// ── passkeys (597cv): relay between the page script (MAIN world) and the background ──

const WEBAUTHN_IN = "aregoland-webauthn-request";
const WEBAUTHN_OUT = "aregoland-webauthn-answer";

window.addEventListener("message", (ev) => {
  // Only this window's own messages; the request is no more than the page could ask the browser itself.
  if (ev.source !== window || ev.data?.type !== WEBAUTHN_IN || typeof ev.data.id !== "string") return;
  const { id, ...request } = ev.data as Record<string, unknown> & { id: string };
  const reply = (answer: Record<string, unknown>) => window.postMessage({ ...answer, type: WEBAUTHN_OUT, id }, window.location.origin);
  let port: chrome.runtime.Port;
  try {
    port = chrome.runtime.connect({ name: "passkey" });
  } catch {
    reply({ ok: false });
    return;
  }
  let answered = false;
  port.onMessage.addListener((answer) => {
    answered = true;
    reply(answer as Record<string, unknown>);
    port.disconnect();
  });
  port.onDisconnect.addListener(() => { if (!answered) reply({ ok: false }); });
  port.postMessage(request);
});
