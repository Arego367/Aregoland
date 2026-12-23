/**
 * The extension window (block 0.1.101; 597au/av/aw): pairing (QR + code from
 * the phone + PIN), unlock (PIN, Windows Hello / Touch ID), the removed state,
 * and unlocked the vault: the bar of 0.1.108 without „Neu" and gear (filter
 * menu, magnifier), „Für diese Seite · <domain>" first, then „Alle Einträge".
 * A row: name (the account only under same-name twins), the running code (a
 * tap copies it — no „Kopieren" button, Aras 597at), then „Ausfüllen" (only on
 * rows for the open page), „Benutzer", „Passwort".
 */

import { fill, isRtl } from "./language";
import { LANGUAGE, TEXTS } from "./texts";
import type { FillAnswer, PairCodeAnswer, PairQrAnswer, PasskeyPromptAnswer, Request, StateAnswer, UnlockAnswer, VaultAnswer } from "./messages";
import { base32Decode } from "@/app/lib/passwords/base32";
import { splitCode, totp, totpSecondsLeft } from "@/app/lib/passwords/totp";
import { entryMatches } from "@/app/lib/passwords/domain-match";
import type { VaultItem, VaultSnapshotFilter } from "@/app/lib/passwords/vault-material";
import { assertQuickUnlock, quickUnlockAvailable, registerQuickUnlock } from "./quick-unlock";
import { encodeQr, qrMatrixToPath } from "@/app/lib/qr-encode";

const app = document.getElementById("app")!;
document.documentElement.lang = LANGUAGE;
document.documentElement.dir = isRtl(LANGUAGE) ? "rtl" : "ltr";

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

const SVG = "http://www.w3.org/2000/svg";
/** Lucide-shaped icons as plain SVG (the window is no React page). */
const ICONS: Record<string, string> = {
  lock: "M7 11V7a5 5 0 0 1 10 0v4M5 11h14a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2z",
  x: "M18 6 6 18M6 6l12 12",
  search: "M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16zm10 2-4.3-4.3",
  filter: "M3 6h18M7 12h10M10 18h4",
  chevron: "m6 9 6 6 6-6",
};
function icon(name: keyof typeof ICONS, size = 18): SVGSVGElement {
  const svg = document.createElementNS(SVG, "svg");
  for (const [k, v] of Object.entries({ width: String(size), height: String(size), viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": "2", "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" })) svg.setAttribute(k, v);
  const path = document.createElementNS(SVG, "path");
  path.setAttribute("d", ICONS[name]);
  svg.append(path);
  return svg;
}

/** Head instead of AppHeader (0.1.101): mark, „Aregoland" (or the prompt's title), the state as a chip under it, lock, close. */
function head(s: StateAnswer, title: string = TEXTS.name): HTMLElement {
  const minutes = s.until ? Math.max(1, Math.ceil((s.until - Date.now()) / 60_000)) : null;
  const chip =
    s.lock === "unpaired" ? TEXTS.stateUnpaired : s.lock === "locked" ? TEXTS.stateLocked : minutes ? fill(TEXTS.stateUnlockedFor, { m: minutes }) : TEXTS.stateUnlocked;
  const titleBox = el("div", { className: "title" }, el("h1", { textContent: title }), el("span", { className: `chip ${s.lock}`, textContent: chip }));
  const kids: (Node | string)[] = [el("span", { className: "mark", textContent: "A", ariaHidden: "true" }), titleBox];
  if (s.lock === "unlocked" && title === TEXTS.name) {
    kids.push(el("button", { className: "icon", type: "button", ariaLabel: TEXTS.lock, title: TEXTS.lock, onclick: async () => { await ask({ kind: "lock" }); void render(); } }, icon("lock")));
  }
  kids.push(el("button", { className: "icon", type: "button", ariaLabel: TEXTS.close, title: TEXTS.close, onclick: () => window.close() }, icon("x")));
  return el("header", {}, ...kids);
}

/** „Chrome auf Windows" — what the phone shows as this extension's name. */
function browserLabel(): string {
  const ua = navigator.userAgent;
  const browser = /Firefox\//.test(ua) ? "Firefox" : /Edg\//.test(ua) ? "Edge" : /Brave/.test(ua) ? "Brave" : "Chrome";
  const os = /Windows/.test(ua) ? "Windows" : /Mac OS X/.test(ua) ? "macOS" : /Linux/.test(ua) ? "Linux" : "";
  return os ? `${browser} · ${os}` : browser;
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

// ── the vault, unlocked ──────────────────────────────────────────────────────

/** The page the window is about: the active tab — or, opened as a tab itself (tests), `?tab=<id>`. */
async function openPage(): Promise<{ tabId: number; host: string } | null> {
  const fromQuery = Number(new URLSearchParams(location.search).get("tab"));
  let tab: chrome.tabs.Tab | undefined;
  try {
    tab = fromQuery ? await chrome.tabs.get(fromQuery) : (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
  } catch {
    tab = undefined;
  }
  if (!tab?.id || !tab.url || !/^https?:/i.test(tab.url)) return null;
  return { tabId: tab.id, host: new URL(tab.url).hostname.replace(/^www\./, "") };
}

let toastTimer: ReturnType<typeof setTimeout> | null = null;
function toast(text: string): void {
  let t = document.getElementById("toast");
  if (!t) {
    t = el("div", { id: "toast", role: "status" });
    document.body.append(t);
  }
  t.textContent = text;
  t.classList.add("on");
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t?.classList.remove("on"), 2500);
}

async function copy(text: string, done: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    toast(done);
  } catch {
    toast(TEXTS.copyFailed);
  }
  void ask({ kind: "touch" });
}

/** Names that stand more than once — those rows show their account. */
function twins(items: VaultItem[]): Set<string> {
  const seen = new Map<string, number>();
  for (const i of items) seen.set(i.name.trim().toLowerCase(), (seen.get(i.name.trim().toLowerCase()) ?? 0) + 1);
  return new Set([...seen].filter(([, n]) => n > 1).map(([k]) => k));
}

const SECONDS = new Intl.NumberFormat(`${LANGUAGE}-u-nu-latn`, { style: "unit", unit: "second", unitDisplay: "narrow" });
/** „12 s"; a language of another script says it with its own sign (6785). The digits stay the code's own. */
const seconds = (n: number): string => {
  const own = SECONDS.format(n);
  return /\p{Script=Latin}/u.test(own) ? `${n} s` : own;
};

/** The running code of a row: a button that copies it; text and time left refresh every second. */
function codeButton(item: VaultItem): HTMLButtonElement {
  const btn = el("button", { type: "button", className: "code" });
  const tick = async () => {
    const otp = item.otp;
    const secret = otp ? base32Decode(otp.secret) : null;
    if (!otp || !secret?.length) return;
    const now = Date.now();
    const code = await totp(secret, now, otp);
    const left = totpSecondsLeft(now, otp.period);
    btn.textContent = `${splitCode(code)} · ${seconds(left)}`;
    btn.dataset.code = code;
    btn.setAttribute("aria-label", fill(TEXTS.codeAria, { name: item.name, code: code.split("").join(" "), s: left }));
    btn.classList.toggle("warn", left <= 5);
  };
  void tick();
  const id = setInterval(() => { if (!btn.isConnected) clearInterval(id); else void tick(); }, 1000);
  btn.onclick = () => { if (btn.dataset.code) void copy(btn.dataset.code, fill(TEXTS.copiedCode, { name: item.name })); };
  return btn;
}

function row(item: VaultItem, account: boolean, page: { tabId: number; host: string } | null, forPage: boolean): HTMLElement {
  const name = el("div", { className: "nm" }, el("span", { className: `tile tone-${item.tone}`, textContent: (item.name.trim()[0] ?? "?").toUpperCase(), ariaHidden: "true" }),
    el("span", { className: "names" }, el("span", { textContent: item.name }), ...(account && (item.username || item.otp?.account) ? [el("small", { textContent: item.username || item.otp?.account || "" })] : [])));
  const box = el("li", { className: "row" }, name);
  if (item.otp) box.append(codeButton(item));
  const acts: HTMLElement[] = [];
  if (forPage && page && (item.username || item.password)) {
    acts.push(el("button", {
      type: "button", className: "act primary", textContent: TEXTS.fill,
      onclick: async () => {
        const r = await ask<FillAnswer>({ kind: "fill", tabId: page.tabId, id: item.id });
        if (r.ok) { toast(TEXTS.filled); setTimeout(() => window.close(), 400); return; }
        toast(r.reason === "no_field" ? TEXTS.fillNoField : r.reason === "not_this_page" ? TEXTS.fillNotThisPage : r.reason === "locked" ? TEXTS.stateLocked : TEXTS.fillFailed);
        if (r.reason === "locked") void render();
      },
    }));
  }
  if (item.username) acts.push(el("button", { type: "button", className: "act", textContent: TEXTS.copyUser, onclick: () => void copy(item.username ?? "", TEXTS.copiedUser) }));
  if (item.password) acts.push(el("button", { type: "button", className: "act", textContent: TEXTS.copyPassword, onclick: () => void copy(item.password ?? "", TEXTS.copiedPassword) }));
  if (acts.length) box.append(el("div", { className: "acts" }, ...acts));
  return box;
}

type WindowFilter = "all" | "passwords" | "codes" | `own:${string}`;
const view: { filter: WindowFilter; query: string; searchOpen: boolean; menuOpen: boolean } = { filter: "all", query: "", searchOpen: false, menuOpen: false };

/** The bar of 0.1.108 without „Neu" and gear: filter menu, magnifier. */
function bar(filters: { value: WindowFilter; label: string }[], redraw: () => void): HTMLElement {
  if (view.searchOpen) {
    const input = el("input", { type: "search", className: "search", placeholder: TEXTS.search, ariaLabel: TEXTS.search, value: view.query });
    input.oninput = () => { view.query = input.value; redraw(); };
    const wrap = el("div", { className: "bar searching" }, input,
      el("button", { type: "button", className: "icon", ariaLabel: TEXTS.close, title: TEXTS.close, onclick: () => { view.query = ""; view.searchOpen = false; redraw(); } }, icon("x")));
    setTimeout(() => { input.focus(); input.setSelectionRange(input.value.length, input.value.length); }, 0);
    return wrap;
  }
  const current = filters.find((f) => f.value === view.filter) ?? filters[0];
  const active = view.filter !== "all";
  const btn = el("button", {
    type: "button", className: `filter${active ? " active" : ""}`, ariaLabel: fill(TEXTS.filterButton, { name: current.label }),
    ariaHasPopup: "menu", ariaExpanded: String(view.menuOpen),
    onclick: () => { view.menuOpen = !view.menuOpen; redraw(); },
  }, icon("filter", 17), icon("chevron", 15));
  const wrap = el("div", { className: "bar" }, btn, el("span", { className: "grow" }),
    el("button", { type: "button", className: "icon", ariaLabel: TEXTS.searchOpen, title: TEXTS.searchOpen, onclick: () => { view.searchOpen = true; view.menuOpen = false; redraw(); } }, icon("search")));
  if (view.menuOpen) {
    const menu = el("div", { className: "menu", role: "menu" });
    filters.forEach((f, i) => {
      if (i > 0 && f.value.startsWith("own:") && !filters[i - 1].value.startsWith("own:")) menu.append(el("hr"));
      menu.append(el("button", {
        type: "button", role: "menuitemradio", ariaChecked: String(f.value === view.filter), textContent: f.label,
        onclick: () => { view.filter = f.value; view.menuOpen = false; redraw(); },
      }));
    });
    wrap.append(menu);
    setTimeout(() => (menu.querySelector("[aria-checked=true]") as HTMLElement | null)?.focus(), 0);
  }
  return wrap;
}

/** 6785: a window that says it waits shows the vault as soon as it is there, not only when opened again. */
function redrawnOnArrival(note: HTMLElement, had: number | null): HTMLElement {
  const id = setInterval(async () => {
    if (!note.isConnected) { clearInterval(id); return; }
    const now = await ask<StateAnswer>({ kind: "state" });
    if (note.isConnected && (now.lock !== "unlocked" || now.removed || now.snapshotAt !== had)) { clearInterval(id); void render(); }
  }, 1000);
  return note;
}

async function renderUnlocked(s: StateAnswer): Promise<void> {
  void ask({ kind: "touch" });
  const vault = await ask<VaultAnswer>({ kind: "vault" });
  if (!vault.ok) { void render(); return; }
  const page = await openPage();
  const body = el("div", { className: "vault" });
  app.append(body);
  const filters: { value: WindowFilter; label: string }[] = [
    { value: "all", label: TEXTS.filterAll },
    ...(vault.hiddenFilters.includes("passwords") ? [] : [{ value: "passwords" as const, label: TEXTS.filterPasswords }]),
    ...(vault.hiddenFilters.includes("codes") ? [] : [{ value: "codes" as const, label: TEXTS.filterCodes }]),
    ...[...vault.filters].sort((a, b) => a.name.localeCompare(b.name, LANGUAGE)).map((f: VaultSnapshotFilter) => ({ value: `own:${f.id}` as const, label: f.name })),
  ];
  if (!filters.some((f) => f.value === view.filter)) view.filter = "all";
  const doubled = twins(vault.items);

  const redraw = () => {
    body.replaceChildren(bar(filters, redraw));
    if (!s.snapshotAt && !vault.snapshotAt) { body.append(redrawnOnArrival(el("p", { textContent: TEXTS.unlockedWaiting }), null)); return; }
    if (!vault.items.length) { body.append(redrawnOnArrival(el("p", { textContent: TEXTS.vaultEmpty }), vault.snapshotAt)); return; }
    const own = view.filter.startsWith("own:") ? vault.filters.find((f) => `own:${f.id}` === view.filter) : undefined;
    const picked = own ? new Set(own.entryIds) : null;
    const q = view.query.trim().toLowerCase();
    const shown = vault.items
      .filter((i) => (picked ? picked.has(i.id) : view.filter === "passwords" ? !!i.password : view.filter === "codes" ? !!i.otp : true))
      .filter((i) => !q || [i.name, i.username, i.url, i.otp?.account, i.otp?.issuer].filter(Boolean).join(" ").toLowerCase().includes(q))
      .sort((a, b) => a.name.localeCompare(b.name, LANGUAGE));
    const forPage = page ? shown.filter((i) => entryMatches(i.url, page.host)) : [];
    const rest = shown.filter((i) => !forPage.includes(i));
    if (page) {
      body.append(el("h2", { textContent: fill(TEXTS.forThisPage, { host: page.host }) }));
      if (forPage.length) body.append(el("ul", {}, ...forPage.map((i) => row(i, doubled.has(i.name.trim().toLowerCase()), page, true))));
      else body.append(el("p", { textContent: fill(TEXTS.noneForPage, { host: page.host }) }));
    }
    if (rest.length) {
      body.append(el("h2", { textContent: TEXTS.allEntries }), el("ul", {}, ...rest.map((i) => row(i, doubled.has(i.name.trim().toLowerCase()), page, false))));
    } else if (!forPage.length) {
      body.append(el("p", { textContent: q ? fill(TEXTS.nothingFound, { q: view.query.trim() }) : TEXTS.filterEmpty }));
    }
    if (page) body.append(el("p", { className: "fine", textContent: TEXTS.fillOnlyHere }));
  };
  redraw();

  if (!s.quickCredential && (await quickUnlockAvailable())) {
    app.append(el("button", {
      textContent: TEXTS.quickOffer,
      onclick: async () => {
        const reg = await registerQuickUnlock(crypto.randomUUID());
        if (reg && (await ask<{ ok: boolean }>({ kind: "enable-quick", prf: toB64(reg.prf), credentialId: reg.credentialId })).ok) void render();
        else app.append(el("p", { textContent: TEXTS.quickUnavailable }));
      },
    }));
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

// ── a page's passkey request (597cv) ─────────────────────────────────────────

const passkeyReq = new URLSearchParams(location.search).get("passkey");

async function renderPasskey(s: StateAnswer, reqId: string): Promise<void> {
  const req = await ask<PasskeyPromptAnswer>({ kind: "passkey-request", reqId });
  if (!req.ok) {
    app.replaceChildren(head(s), el("p", { textContent: TEXTS.pkGone }));
    setTimeout(() => window.close(), 1200);
    return;
  }
  app.replaceChildren(head(s, req.kind === "get" ? TEXTS.pkGetTitle : TEXTS.pkCreateTitle));
  app.append(el("p", { textContent: fill(TEXTS.pkAsks, { site: req.site }) }));
  const answer = async (choice: "use" | "browser" | "cancel", id?: string) => {
    await ask({ kind: "passkey-answer", reqId, choice, id });
  };
  if (req.kind === "create") {
    app.append(
      el("p", { className: "note", textContent: TEXTS.pkCreateNote }),
      el("button", { type: "button", className: "primary", textContent: TEXTS.pkToBrowser, onclick: async () => { await answer("browser"); window.close(); } }),
      el("button", { type: "button", textContent: TEXTS.pkCancel, onclick: async () => { await answer("cancel"); window.close(); } }),
      el("p", { className: "fine", textContent: TEXTS.pkToBrowserHint }),
    );
    return;
  }
  if (req.locked) {
    app.append(el("p", { textContent: TEXTS.pkUnlockFirst }));
    await renderLocked(s);
    return;
  }
  if (!req.rows.length) {
    app.append(
      el("p", { textContent: fill(TEXTS.pkNone, { site: req.site }) }),
      el("button", { type: "button", className: "primary", textContent: TEXTS.pkToBrowserOnly, onclick: async () => { await answer("browser"); window.close(); } }),
    );
    return;
  }
  let picked = req.rows[0].id;
  const list = el("ul", { className: "pk", role: "radiogroup", ariaLabel: TEXTS.pkGetTitle });
  for (const row of req.rows) {
    const made = new Date(row.createdAt).toLocaleDateString(LANGUAGE, { day: "2-digit", month: "2-digit", year: "numeric" });
    const item = el("li", {
      className: "row", role: "radio", tabIndex: 0, ariaChecked: String(row.id === picked),
      onclick: () => { picked = row.id; list.querySelectorAll("li").forEach((li) => li.setAttribute("aria-checked", String(li === item))); },
    }, el("div", { className: "nm" }, el("span", { className: "tile tone-indigo", textContent: (req.site[0] ?? "?").toUpperCase(), ariaHidden: "true" }),
      el("span", { className: "names" }, el("span", { textContent: row.userName || req.site }), el("small", { textContent: fill(TEXTS.pkMadeOn, { date: made, device: row.createdOn }) }))));
    list.append(item);
  }
  app.append(
    list,
    el("button", {
      type: "button", className: "primary", textContent: TEXTS.pkSignIn,
      onclick: async () => {
        await answer("use", picked);
        app.replaceChildren(head(s, TEXTS.pkGetTitle), el("p", { className: "ok", textContent: TEXTS.pkDone }),
          el("button", { type: "button", className: "primary", textContent: TEXTS.pkFinish, onclick: () => window.close() }));
        setTimeout(() => window.close(), 1500);
      },
    }),
    el("button", { type: "button", textContent: TEXTS.pkOtherWay, onclick: async () => { await answer("browser"); window.close(); } }),
    el("p", { className: "fine", textContent: TEXTS.pkOtherWayHint }),
  );
}

async function render(): Promise<void> {
  const s = await ask<StateAnswer>({ kind: "state" });
  if (passkeyReq && s.lock !== "unpaired") return renderPasskey(s, passkeyReq);
  app.replaceChildren(head(s));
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
