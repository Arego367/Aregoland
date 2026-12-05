/**
 * nest-state — the pure rules behind the Nest page's „Zustand" card (5121,
 * card 10 10.60; host rows 5352, host switch 5353): which reasons make „Braucht deine Aufmerksamkeit", whether
 * the box shows against the hidden ones, what stays hidden, and whether a Nest
 * address is one at home („Im Heimnetz"). The page and the test-device
 * scenario `connection.nest-view` use the same functions.
 */
import type { NestDiag, NestGuestRow, NestGuestsView, NestHostState, NestRelayNeed, NestRelayState, NestSettings } from "@/app/lib/nest/nest-byte-transport";

type TFn = (k: string, o?: Record<string, unknown>) => string;

/** One reason the Nest needs the person: `key` names it (a newer case = a new key), `text` says it. */
export interface NestAttentionReason { key: string; text: string }

const DAY_MS = 24 * 60 * 60 * 1000;
/** 5352: security updates waiting longer than this make a reason (daemon SECURITY_ATTENTION_DAYS). */
export const SECURITY_ATTENTION_MS = 3 * DAY_MS;

/** 5352: whole days since an ISO moment (0 = less than one), null when unreadable. */
function daysSince(iso: string | null, now: number): number | null {
  if (!iso) return null;
  const at = Date.parse(iso);
  return Number.isNaN(at) ? null : Math.max(0, Math.floor((now - at) / DAY_MS));
}

/** 5352: „seit 5 Tagen" / „seit heute" — the part after „seit". */
function sinceText(days: number, t: TFn): string {
  return days === 0 ? t("cloud.nestPage.sinceToday") : t("cloud.nestPage.sinceDays", { count: days });
}

/** 5352: security updates have waited longer than SECURITY_ATTENTION_MS. */
export function securityOverdue(host: NestHostState | null | undefined, now: number): boolean {
  if (!host?.securityPending || !host.securitySince) return false;
  const at = Date.parse(host.securitySince);
  return !Number.isNaN(at) && now - at > SECURITY_ATTENTION_MS;
}

/**
 * 5353: the switch „Sicherheitsupdates des Servers" — shown only where the
 * root updater can set the host (an updater that reports `host.auto`).
 * `on` is what the host REALLY does (5148p §2: the real state, not the wish);
 * `pending` while the updater has not yet acted on the owner's latest wish.
 * A wish it acted on but could not carry out is not pending: the switch then
 * shows the real state again and can be tapped anew.
 */
export function hostSwitch(settings: NestSettings | null): { on: boolean; pending: boolean } | null {
  const up = settings?.update;
  const host = settings?.host;
  if (!up?.installed || !up.hostUpdates || typeof host?.auto !== "boolean") return null;
  return { on: host.auto, pending: up.hostUpdates !== host.autoWant && (up.hostUpdates === "on") !== host.auto };
}

/**
 * 5584 (card 10 10.74, sheet Designer/In-Bau/Nest-Anrufe-Fassung2-5584.html):
 * what the card „Anrufe über dein Nest" shows — the line under the title,
 * which pill is chosen, which notice stands, whether the pills wait. null =
 * a Nest before 1.44 (no `relay` block): the card is not shown.
 *   state   „yes" only when `through`; „pending" while the updater has not
 *           applied the choice; else „no" (off, error, closed port, no updater)
 *   pill    „other" when „use" runs with ports that are not the default ones
 *   error   „start" (the service did not start) / „setup" (anything else) — the
 *           raw English reason never reaches a person
 *   showAddress  the sentence who sees the Nest's address: only while it runs
 */
export interface NestRelayView {
  state: "yes" | "no" | "pending";
  pill: "use" | "off" | "other";
  error: "start" | "setup" | null;
  closedPort: number | null;
  notInstalled: boolean;
  locked: boolean;
  showAddress: boolean;
}

export function relayView(settings: NestSettings | null): NestRelayView | null {
  const r: NestRelayState | undefined = settings?.relay;
  if (!r || typeof r !== "object") return null;
  const error = r.choice === "use" && !r.pending && r.error ? (r.error === "relay did not start" ? "start" : "setup") : null;
  const closedPort = r.reachable === false && typeof r.closedPort === "number" ? r.closedPort : null;
  const pending = r.installed && r.pending;
  return {
    state: pending ? "pending" : r.through ? "yes" : "no",
    pill: r.choice === "off" ? "off" : r.defaults ? "use" : "other",
    error,
    closedPort,
    notInstalled: !r.installed,
    locked: pending || !r.installed,
    showAddress: r.through && !error && closedPort === null,
  };
}

/**
 * 5584: the box „Ports für deinen Router" — one line per port, columns padded
 * so they stand under each other in the fixed-width box; a range with „–".
 */
export function relayPortLines(needs: readonly NestRelayNeed[], t: TFn): string {
  const rows = needs.map((n) => [
    n.port.replace("-", "–"),
    n.protocol === "udp+tcp" ? "UDP/TCP" : n.protocol.toUpperCase(),
    t(n.what === "turn" ? "cloud.nestPage.relayPortCalls" : n.what === "turns" ? "cloud.nestPage.relayPortCallsTls" : "cloud.nestPage.relayPortMedia"),
  ]);
  const w0 = Math.max(0, ...rows.map((r) => r[0].length));
  const w1 = Math.max(0, ...rows.map((r) => r[1].length));
  return rows.map((r) => `${r[0].padEnd(w0)}  ${r[1].padEnd(w1)}  ${r[2]}`).join("\n");
}

/** 5352: one row of the host part of „Zustand" (System, Sicherheitsupdates, Neustart). */
export interface NestHostRow { key: "system" | "security" | "reboot"; label: string; value: string; warn: boolean }

/**
 * 5352: the rows the page shows of the host — only what the updater knows.
 * Sicherheitsupdates: „3 warten seit 5 Tagen" (warn) / „automatisch · heute
 * 04:12" / „aus · zuletzt vor 9 Tagen"; Neustart: „nötig" (warn) / „nicht nötig".
 */
export function hostRows(host: NestHostState | null | undefined, t: TFn, now = Date.now()): NestHostRow[] {
  if (!host) return [];
  const out: NestHostRow[] = [];
  if (host.system) out.push({ key: "system", label: t("cloud.nestPage.systemRow"), value: host.system, warn: false });
  const pending = host.securityPending;
  if (pending && pending > 0) {
    const days = daysSince(host.securitySince, now) ?? 0;
    out.push({ key: "security", label: t("cloud.nestPage.securityRow"), value: t("cloud.nestPage.securityWaitingValue", { count: pending, since: sinceText(days, t) }), warn: true });
  } else if (host.auto !== null) {
    const last = (() => {
      if (!host.lastUpdateAt) return null;
      const d = new Date(host.lastUpdateAt);
      if (Number.isNaN(d.getTime())) return null;
      if (d.toDateString() === new Date(now).toDateString()) {
        return t("cloud.nestPage.whenToday", { time: `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}` });
      }
      return t("cloud.nestPage.whenDaysAgo", { count: Math.max(1, daysSince(host.lastUpdateAt, now) ?? 1) });
    })();
    const value = host.auto
      ? (last ? t("cloud.nestPage.securityAutoAt", { when: last }) : t("cloud.nestPage.securityAuto"))
      : (last ? t("cloud.nestPage.securityOffAt", { when: last }) : t("cloud.nestPage.securityOff"));
    out.push({ key: "security", label: t("cloud.nestPage.securityRow"), value, warn: false });
  }
  if (host.reboot !== null) {
    out.push({ key: "reboot", label: t("cloud.nestPage.rebootRow"), value: t(host.reboot ? "cloud.nestPage.rebootNeeded" : "cloud.nestPage.rebootNotNeeded"), warn: host.reboot });
  }
  return out;
}

/**
 * The reasons the page knows today, in the box's order: the last update failed
 * (a new failure = a new error text), a version waits under „Nie" (a newer
 * version = a new key), security updates wait longer than three days on the
 * host (5352; a new wait = a new key), the host needs a reboot (5352), the
 * Nest keeps nothing sealed at rest (rest !== 1), it has no updater, it is full.
 */
export function attentionReasons(settings: NestSettings, full: boolean, t: TFn, now = Date.now(), guest: GuestPlace | null = null): NestAttentionReason[] {
  // 5740 (designer 5740f): a guest place hears nothing of the owner's machine —
  // only that it is full and that it ends, the keys daemon nest-attention.js
  // gives a guest place (`full`, `leaving:<until>`). The page shows `leaving`
  // as its own fixed notice, never in the box ({@link boxReasons}).
  if (guest) {
    const out: NestAttentionReason[] = [];
    if (full) out.push({ key: "full", text: `${t("settings.nestFullTitle")}. ${t("settings.nestFullKept")}` });
    const until = leavingUntil(settings);
    if (until != null) out.push({ key: `leaving:${until}`, text: guestLeavingText(guest.ownerName, until, t) });
    return out;
  }
  const up = settings.update ?? null;
  const updating = up?.state === "updating" || up?.state === "requested";
  const out: NestAttentionReason[] = [];
  if (up?.state === "failed") out.push({ key: `failed:${up.lastError ?? ""}`, text: t("cloud.nestPage.updateFailed", { v: settings.version ?? "" }) });
  if (up?.installed && up.mode === "nie" && up.available && !updating) {
    out.push({ key: `never:${up.available}`, text: t("cloud.nestPage.waitsUnderNever", { v: up.available }) });
  }
  const host = settings.host ?? null;
  if (host && securityOverdue(host, now)) {
    out.push({
      key: `security:${host.securitySince}`,
      text: t("cloud.nestPage.securityWaiting", { count: host.securityPending ?? 0, since: sinceText(daysSince(host.securitySince, now) ?? 0, t) }),
    });
  }
  if (host?.reboot) out.push({ key: "reboot", text: t("cloud.nestPage.rebootReason") });
  if (settings.rest !== 1) out.push({ key: "rest", text: t("cloud.nestPage.restOutdated") });
  if (!up || !up.installed) out.push({ key: "noUpdater", text: t("cloud.nestPage.noUpdater") });
  if (full) out.push({ key: "full", text: `${t("settings.nestFullTitle")}. ${t("settings.nestFullKept")}` });
  return out;
}

// ── 5740: the guest's view of a place on someone else's Nest ─────────────────
// (designer 5740f, sheet Designer/In-Bau/Nest-Gast-Ansicht-Fassung2-5740.html,
// card 10 10.13/10.60). Only for an entry of the Nest list that is a guest
// place (5738 `acceptNestInvite`: `guest`, `placeId`, `ownerName`), never for
// an own Nest.

/** What the guest view needs of a guest place's entry. */
export interface GuestPlace { ownerName: string }

/** The entry as a guest place, or null for an own Nest. */
export function guestPlaceOf(endpoint: { guest?: true; placeId?: string; ownerName?: string } | null | undefined): GuestPlace | null {
  if (!endpoint || endpoint.guest !== true || !endpoint.placeId) return null;
  return { ownerName: typeof endpoint.ownerName === "string" ? endpoint.ownerName.trim() : "" };
}

/** „Nest von {Name}" — the name a guest place carries in the header and on the Wolke card. */
export function guestNestName(guest: GuestPlace, t: TFn): string {
  return t("cloud.nestPage.guestName", { name: guest.ownerName });
}

/** 5675: the moment (ms) a leaving place is wiped, or null. */
export function leavingUntil(settings: NestSettings | null | undefined): number | null {
  const until = settings?.leaving?.until;
  return typeof until === "number" && Number.isFinite(until) ? until : null;
}

/** „Freitag, 1. Januar" — weekday, day and month in the reader's language. */
export function leavingDay(until: number, lang: string): string {
  return new Intl.DateTimeFormat(lang || "de", { weekday: "long", day: "numeric", month: "long" }).format(new Date(until));
}

/** „1. Januar" — day and month in the reader's language. */
export function leavingDate(until: number, lang: string): string {
  return new Intl.DateTimeFormat(lang || "de", { day: "numeric", month: "long" }).format(new Date(until));
}

/** The fixed notice at the top of „Zustand" when the owner ended the place. */
export function guestLeavingText(ownerName: string, until: number, t: TFn, lang = "de"): string {
  return t("cloud.nestPage.guestLeaving", { name: ownerName, day: leavingDay(until, lang) });
}

/** The reasons the box „Braucht deine Aufmerksamkeit" lists — a place's end stands apart, fixed (5740). */
export function boxReasons(reasons: readonly NestAttentionReason[]): NestAttentionReason[] {
  return reasons.filter((r) => !r.key.startsWith("leaving:"));
}

/**
 * 5740 item 6: a guest place leaves the guest's Nest list by itself once it is
 * wiped — at its `until`, or when it stops answering its key after this device
 * saw it leaving. `answer` is the kind of the last settings read, `seenUntil`
 * the end this device noted before (null: never saw it leaving). A place that
 * answers without `leaving` stays (the owner took the end back, or never set it).
 */
export function guestPlaceGone(answer: string, settingsUntil: number | null, seenUntil: number | null, now: number): boolean {
  if (answer === "ok") return settingsUntil != null && now >= settingsUntil;
  if (seenUntil == null) return false;
  return now >= seenUntil || answer === "unauthorized" || answer === "notNest";
}

/** The box shows while one current reason is not among the hidden ones. */
export function attentionShown(reasons: readonly NestAttentionReason[], hidden: readonly string[]): boolean {
  return reasons.length > 0 && reasons.some((r) => !hidden.includes(r.key));
}

/** The hidden keys that still name a current reason — a gone reason drops out, so it counts as new when it comes back. */
export function keptHidden(hidden: readonly string[], currentKeys: readonly string[]): string[] {
  const current = new Set(currentKeys);
  return hidden.filter((k) => current.has(k));
}

/**
 * 5560: the hidden set is shared by the own devices — a key drops out only for
 * a reason THIS device saw before (`seenBefore`) and now sees gone. A device
 * with an old view of the Nest (or none yet) never undoes another device's
 * fresh hide.
 */
export function prunedHidden(hidden: readonly string[], seenBefore: readonly string[] | null, currentKeys: readonly string[]): string[] {
  if (!seenBefore) return [...hidden];
  const gone = new Set(seenBefore.filter((k) => !currentKeys.includes(k)));
  return hidden.filter((k) => !gone.has(k));
}

/** A host at home: a private, link-local or loopback address, or a local name. */
export function isHomeHost(url: string): boolean {
  let host: string;
  try { host = new URL(url).hostname.replace(/^\[|\]$/g, "").toLowerCase(); } catch { return false; }
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".lan")
    || host.endsWith(".home.arpa") || host.endsWith(".internal") || (!host.includes(".") && !host.includes(":"))) return true;
  const v4 = host.match(/^(\d{1,3})\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/);
  if (v4) {
    const a = Number(v4[1]); const b = Number(v4[2]);
    return a === 10 || a === 127 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31) || (a === 169 && b === 254) || (a === 100 && b >= 64 && b <= 127);
  }
  return host === "::1" || /^f[cd][0-9a-f]{0,2}:/.test(host) || /^fe[89ab][0-9a-f]?:/.test(host);
}

/* ────────────────────────────────────────────────────────────────────────────
 * 5354a/g: the „Gäste" card (sheets Nest-Umbau-Fassung3-5148.html and
 * Nest-Gast-einladen-Fassung2-5592.html; card 10 10.83)
 * ──────────────────────────────────────────────────────────────────────────── */

/** The places that take a seat under „Höchstens so viele Gäste": all but the leaving ones (daemon `staying`). */
export function guestSeats(view: NestGuestsView): number {
  return view.guests.filter((g) => g.leavingUntil == null).length;
}

/**
 * The line under a guest's name: an invitation „Eingeladen · wartet auf
 * Antwort" (a child's „… kommt gleich an"); else the space — „35 GB von 400 GB"
 * (a child's place: its share only) — and „online". No „zuletzt": the owner
 * sees name, space, online, nothing more (5354s, S4P6).
 */
export function guestLine(
  g: NestGuestRow, t: TFn, size: (bytes: number) => string,
  day: (ms: number) => string = (ms) => new Date(ms).toLocaleDateString(),
): string {
  // 5354p: a place the owner ended — „Platz beendet · wird am 3. Januar gelöscht".
  if (g.leavingUntil != null) return t("cloud.nestPage.guestRowLeaving", { date: day(g.leavingUntil) });
  if (g.state === "invited") return g.child ? t("cloud.nestPage.guestInvitedChild") : t("cloud.nestPage.guestInvited");
  const space = g.child || g.space.used == null
    ? size(g.space.share)
    : t("cloud.nestPage.guestSpace", { used: size(g.space.used), share: size(g.space.share) });
  return g.online ? `${space} · ${t("cloud.nestPage.guestOnline")}` : space;
}

/**
 * 5354p: what stands where „Gast einladen" stood — the button while a seat is
 * free; „Alle {max} Plätze sind belegt." when they are just full; the longer
 * notice when „Höchstens" was set below the guests there (nobody has to go).
 * 5354t: „Höchstens" = 0 has its own sentence — „none" with nobody there,
 * „noneWith" with guests staying.
 */
export type GuestInviteSlot = "button" | "full" | "over" | "none" | "noneWith";
export function guestInviteSlot(view: NestGuestsView): GuestInviteSlot {
  const seats = guestSeats(view);
  if (view.guestsMax === 0) return seats > 0 ? "noneWith" : "none";
  if (seats < view.guestsMax) return "button";
  return seats > view.guestsMax ? "over" : "full";
}

/** 5354p: the reason line under the form for a refused invitation (nest-invite.ts `NestInviteRefusal`). */
export function inviteRefusalKey(reason: string): string {
  if (reason === "full" || reason === "over_limit" || reason === "no_limit") return "cloud.nestPage.inviteNoRoom";
  if (reason === "no_nest") return "cloud.nestPage.inviteUnreachable";
  return "cloud.nestInvite.failOther";
}

/** Bytes still free for a new place's share (limit − all shares); null without a limit. */
export function guestRoomFree(view: NestGuestsView): number | null {
  return view.limit == null ? null : Math.max(0, view.limit - view.shares);
}

/** One person the owner may invite. */
export interface GuestCandidate { deviceId: string; name: string; child: boolean }

/**
 * „Wen lädst du ein?" — only own contacts and own children who are not yet
 * guests here: not offered a place on this Nest still open (`offered`, the
 * owner's notes of 5737), and no place on this Nest under the same name (a
 * place keeps the name it was opened under; an accepted offer's note ends
 * after 7 days, the place stays).
 */
export function guestCandidates(
  people: GuestCandidate[], view: NestGuestsView, offered: string[], samePerson: (a: string, b: string) => boolean,
): GuestCandidate[] {
  const names = new Set(view.guests.map((g) => g.name.trim().toLocaleLowerCase()));
  return people.filter((p) =>
    !offered.some((o) => samePerson(o, p.deviceId)) && !names.has(p.name.trim().toLocaleLowerCase()));
}

// ── Diagnose (5355, card 10 10.85) ────────────────────────────────────────────

/** One row of the card „Diagnose": its symbol's key, the name, the value; `warn` = warning colour. */
export interface NestDiagRow { key: string; label: string; value: string; warn?: boolean }

/** The card's groups in the sheet's order; a group without rows (Fundsachen, Fehler) is not shown. */
export interface NestDiagGroups { run: NestDiagRow[]; line: NestDiagRow[]; mail: NestDiagRow[]; found: NestDiagRow[]; errors: NestDiagRow[] }

const DIAG_START_KEYS: Record<string, string> = { update: "diagStartUpdate", host: "diagStartHost", service: "diagStartService" };
const DIAG_REFUSAL_KEYS: Record<string, string> = {
  full: "diagRefusedFull", size: "diagRefusedSize", busy: "diagRefusedBusy", hash: "diagRefusedBroken", form: "diagRefusedBroken",
  id_taken: "diagRefusedTaken", leaving: "diagRefusedLeaving",
};
const DIAG_AREA_KEYS: Record<string, string> = { update: "diagAreaUpdate", mail: "diagAreaMail", storage: "diagAreaStorage", line: "diagAreaLine" };
const DIAG_ERROR_KEYS: Record<string, string> = {
  "update/failed": "diagErrorUpdateFailed", "mail/unreadable": "diagErrorUnreadable", "mail/reseal_failed": "diagErrorReseal",
  "storage/unusable": "diagErrorStorage", "line/refused": "diagErrorLineRefused",
};

/** „3 Tagen, 14 Stunden" — days and hours; under an hour the minutes. */
export function diagRunFor(ms: number, t: TFn): string {
  const min = Math.max(0, Math.floor(ms / 60_000));
  const days = Math.floor(min / 1440);
  const hours = Math.floor((min % 1440) / 60);
  if (days === 0 && hours === 0) return t("cloud.nestPage.diagMinutes", { count: min });
  const parts: string[] = [];
  if (days > 0) parts.push(t("cloud.nestPage.diagDays", { count: days }));
  if (hours > 0) parts.push(t("cloud.nestPage.diagHours", { count: hours }));
  return parts.join(", ");
}

/**
 * The rows of the card. `route` is how this device last reached the Nest
 * (nest-seen.ts): over its own address = „erreichbar"; only over the line =
 * „nicht erreichbar"; unknown = no row. `when(ms)` formats a time („Mo, 17.11."
 * and „04:00"), `ago(ms)` a past time („vor 2 Stunden").
 */
export function diagGroups(
  d: NestDiag, t: TFn,
  fmt: { size: (bytes: number) => string; day: (ms: number) => string; time: (ms: number) => string; weekday: (ms: number) => string; ago: (ms: number) => string | null },
  route: "address" | "line" | null, now = Date.now(),
): NestDiagGroups {
  const k = (key: string, o?: Record<string, unknown>) => t(`cloud.nestPage.${key}`, o);
  const run: NestDiagRow[] = [];
  if (d.start) {
    run.push({ key: "up", label: k("diagUpSince"), value: diagRunFor(now - d.start.at, t) });
    run.push({ key: "restart", label: k("diagLastRestart"), value: k("diagRestartAt", { date: fmt.weekday(d.start.at), time: fmt.time(d.start.at), reason: k(DIAG_START_KEYS[d.start.reason] ?? "diagStartService") }) });
  }
  if (d.host) {
    const pending = d.host.securityPending ?? 0;
    const value = d.host.reboot ? k("diagServerReboot") : pending > 0 ? k("diagServerUpdates", { count: pending }) : k("diagServerCurrent");
    run.push({ key: "server", label: k("diagServer"), value, warn: !!d.host.reboot || pending > 0 });
  }
  const line: NestDiagRow[] = [];
  if (d.line) line.push({ key: "aregoland", label: k("diagToAregoland"), value: k(d.line.online ? "diagConnected" : "diagDisconnected"), warn: !d.line.online });
  if (route) line.push({ key: "address", label: k("diagOwnAddress"), value: k(route === "address" ? "diagReachable" : "diagNotReachable") });
  const ago = d.line?.lastOkAt ? fmt.ago(d.line.lastOkAt) : null;
  if (ago) line.push({ key: "reported", label: k("diagLastReport"), value: ago });
  const mail: NestDiagRow[] = [];
  if (d.mail.count != null) mail.push({ key: "inbox", label: k("diagMailbox"), value: d.mail.count > 0 ? k("diagMessages", { count: d.mail.count }) : k("diagNone") });
  if (d.mail.waiting != null) mail.push({ key: "waiting", label: k("diagWaiting"), value: d.mail.waiting > 0 ? k("diagSendings", { count: d.mail.waiting }) : k("diagNone") });
  const r = d.mail.refused;
  mail.push({
    key: "refused", label: k("diagRefused"),
    value: r.total > 0 ? k("diagRefusedValue", { count: r.total, reason: k(DIAG_REFUSAL_KEYS[r.top ?? ""] ?? "diagRefusedOther") }) : k("diagNone"),
  });
  // 5815: `unassigned` = none of the owner's devices took it in 60 days („Absender unbekannt"); else not readable (5148q).
  const found = d.found.map((f) => {
    const unassigned = f.why === "unassigned";
    return {
      key: "found", label: k("diagFoundMail", { size: fmt.size(f.size) }),
      value: f.at != null
        ? k(unassigned ? "diagFoundValueUnassigned" : "diagFoundValue", { date: fmt.day(f.at) })
        : k(unassigned ? "diagFoundUnassigned" : "diagFoundUnreadable"),
    };
  });
  const errors = d.errors.map((e) => ({
    key: "error", label: k("diagErrorAt", { date: fmt.day(e.at), time: fmt.time(e.at), area: k(DIAG_AREA_KEYS[e.area] ?? "diagAreaOther") }),
    value: k(DIAG_ERROR_KEYS[`${e.area}/${e.code}`] ?? "diagErrorOther"), warn: true,
  }));
  return { run, line, mail, found, errors };
}

/** The card's line under its title: „Läuft · 2 Fundsachen". */
export function diagSubtitle(d: NestDiag, t: TFn): string {
  const parts = [t("cloud.nestPage.diagRuns")];
  if (d.found.length > 0) parts.push(t("cloud.nestPage.diagFoundCount", { count: d.found.length }));
  return parts.join(" · ");
}

/**
 * 5355: what „Diagnose jetzt senden" sends — English lines for the developers,
 * the same labels, counts and times the card shows, never a name, an id or an
 * address (the Nest's answer holds none). `route` as in {@link diagGroups}.
 */
export function nestDiagText(d: NestDiag, route: "address" | "line" | null, now = Date.now()): string {
  const iso = (ms: number | null | undefined) => (ms != null && Number.isFinite(ms) ? new Date(ms).toISOString() : "-");
  const lines = [
    "Nest diagnostics (sent from the Nest page)",
    `nest version: ${d.version ?? "-"}`,
    `started: ${iso(d.start?.at)} (${d.start?.reason ?? "-"}), up ${d.start ? Math.round((now - d.start.at) / 60_000) : "-"} min`,
    `server: security updates waiting ${d.host?.securityPending ?? "-"}, reboot ${d.host?.reboot == null ? "-" : d.host.reboot ? "needed" : "not needed"}`,
    `line to Aregoland: ${d.line ? (d.line.online ? "up" : "down") : "-"}, last ok ${iso(d.line?.lastOkAt)}`,
    `own address: ${route === "address" ? "reachable" : route === "line" ? "not reachable (line only)" : "-"}`,
    `mailbox: ${d.mail.count ?? "-"}, waiting to hand on: ${d.mail.waiting ?? "-"}`,
    `refused last 7 days: ${d.mail.refused.total}${d.mail.refused.top ? ` (most: ${d.mail.refused.top})` : ""}`,
    `found items: ${d.found.length}`,
    ...d.found.map((f) => `  ${iso(f.at)} ${f.kind} ${f.size} B ${f.why}`),
    `errors: ${d.errors.length}`,
    ...d.errors.map((e) => `  ${iso(e.at)} ${e.area}/${e.code}`),
  ];
  return lines.join("\n");
}
