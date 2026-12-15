/**
 * Anmeldung beim eigenen Nest — je Anfrage unterschrieben (2916f).
 *
 * Bis hierher ging bei jeder Anfrage dasselbe feste Bearer-Token mit (aus dem
 * Konto-Geheimnis abgeleitet). Über eine `http://`-Adresse im eigenen Netz
 * konnte es jeder mitlesen und danach alles damit tun, was ein Konto-Gerät
 * darf — etwa die Konto-Rettung löschen (Audit 2912, Runde 2). Jetzt verlässt
 * das Token das Gerät nicht mehr: jede Anfrage trägt
 *
 *   Authorization: Nest-Sig t=<ms>,s=<HMAC-SHA256(token, "METHODE\nPfad\nt")>
 *
 * Wer das mitliest, hat eine Unterschrift für GENAU diese Anfrage, zehn
 * Minuten lang. Gegenstück: `signatureMatches` in `daemon/nest/nest-byte-crypto.js`.
 *
 * Uhren gehen nicht gleich. Weicht die des Geräts zu weit ab, antwortet das
 * Nest `401 clock_skew` mit seiner Zeit (`X-Nest-Time`); hier wird der
 * Unterschied je Nest gemerkt und EINMAL neu unterschrieben.
 *
 * NUR WENN DAS NEST ES KANN (2916j). Ein Nest-Gerät aktualisiert sich nicht
 * selbst; ein Nest von vor 2916f kennt nur das Bearer-Token und antwortete auf
 * eine Unterschrift mit 401 — auf alles. Darum fragt die App einmal das offene
 * `GET /nest/health`: steht dort `sig: 1`, wird unterschrieben, sonst geht das
 * Bearer-Token mit wie bisher. Hat ein Nest einmal `sig: 1` gesagt, merkt sich
 * dieses Gerät das dauerhaft und schickt ihm NIE wieder das Token — auch nicht,
 * wenn eine spätere Antwort (oder jemand dazwischen) etwas anderes behauptet.
 *
 * 5124: GONE. That decision stood per origin — a new device, a new home
 * address or a sister device's address had never seen the Nest sign, and
 * whoever answered that plain-http health without `sig` (ARP/DNS spoofing at
 * home) got the account's token, and with it every Nest of the account. Now
 * every request is signed, whatever the health says; a Nest from before 2916f
 * answers 401 and has to be updated (every Nest since 4225v updates itself).
 *
 * 3005: The token goes out ONLY after a readable "no" — health answered 200 with
 * a body that has no `sig: 1` (every Nest since 577m has `/nest/health`, the old
 * ones answer exactly `{ ok: true }`). Health unreachable, timed out, non-2xx or
 * unreadable → sign. A signing Nest accepts that; an old Bearer-only Nest that
 * cannot even be asked fails this request either way — but whoever blocks the
 * health call can no longer make the app put the clear token on the wire.
 *
 * Der zweite Grund für einen zweiten Versuch: nach einem Neustart des Nests
 * trägt die erste Anfrage oft noch eine tote Keep-Alive-Leitung (Netz-Fehler).
 * Jede Nest-Anfrage ist wiederholbar — öffnen liefert denselben Upload, ein
 * gehaltenes Stück wird nicht neu geschrieben, der Rest sind Abfragen.
 *
 * 3361: An unreachable Nest is remembered per origin. Before, every call ran
 * the health fetch, the request and one more try — and the sync bridge, the
 * heal tick and every focus fired such calls, so a LAN Nest that was off came
 * back as bursts of „Failed to fetch". Now a call that reaches nothing puts
 * the Nest into an „unreachable" state with a growing wait (30 s doubling up
 * to 15 min); until that wait is over, a call fails at once with
 * {@link NestUnreachableError} and touches no network. Any answer from the
 * Nest (any status) ends the state, so does the device going online. A call
 * the person started (the Nest card opening) passes `{ force: true }` and asks
 * anyway. One diag line when the state goes down and one when it comes back.
 *
 * Since 3835k (card 10) the rules and the page's state run in the core
 * (`core/src/cards/cloud/nest_auth.rs`, cards module): what the health answer
 * means, the signed origins, the signature with the clock offset, the backoff
 * and its two lines. This file keeps `fetch`, the health call's timeout, what
 * counts as „nothing answered" and the handover after a 401; every call waits
 * for the cards module (they are async).
 *
 * 4308: SEALED. A Nest at home is reached over plain http, and before this the
 * home network read the path (content hashes, folder ids), the signature line
 * and every clear answer (settings with the Nest's name and sizes, upload
 * state, the rescue's state). A Nest that says `seal: 1` on its health gets
 * every request inside ONE envelope, `POST /nest/sealed` — the whole request
 * (method, path, headers with the signature, body) sealed with a key from the
 * account token, the whole answer sealed back (the frame and key in the core,
 * `formats::nest`; the Nest's side `daemon/nest/nest-byte-crypto.js`). What the
 * network still sees: that this device talks to its Nest, when, and how much.
 *
 * 5130: ALWAYS SEALED. Up to here only a Nest that had once said `seal: 1` at
 * this origin got the envelope (`aregoland_nest_sealed_origins`) — at an
 * address this device never saw seal, whoever answered the plain health
 * without it got the request plain (route and answer readable, the signed
 * request good for one relay). Now the core says „seals" for every Nest: the
 * envelope key comes from the account token, so an impostor opens nothing,
 * and a Nest from before 1.16 (no door) has to be updated. The old list is
 * neither read nor written any more.
 */

import { noteNestAnswer } from "@/app/lib/nest/nest-seen";
import { localKey, readLocal, writeLocal } from "@/app/lib/local-store";
import { logDiag } from "@/app/lib/diagnostics";
import { actCard, cardsReady, cardsWasm, queryCard, queryCardOr, whenCards, CoreCard } from "@/app/lib/core/app-core";
import { sealPiece, openPiece } from "@/app/lib/nest/nest-byte-crypto";
import { isTauri } from "@/app/lib/tauri-bridge";
import { askSeal2, forgetSeal2, openV2Answer, seal2For, sealV2 } from "@/app/lib/nest/nest-seal2";

// Declared here so the core's door knows the key (reach: this device).
localKey("aregoland_nest_signed_origins", {
  stays: "device",
  why: "Welche Nest-Adressen dieses Gerät schon unterschreiben sah — damit es ihnen nie wieder das feste Token schickt.",
});
// 5130: no longer read or written (every request is sealed); declared so the old value stays known.
localKey("aregoland_nest_sealed_origins", {
  stays: "device",
  why: "Welche Nest-Adressen dieses Gerät schon versiegeln sah — damit es ihnen nie wieder eine Anfrage offen schickt.",
});
// 4307h: the Nests that said `rest: 1` (they take content sealed at rest only).
const REST_ORIGINS_KEY = localKey("aregoland_nest_rest_origins", {
  stays: "device",
  why: "Welche Nest-Adressen dieses Gerät schon „nur versiegelt ablegen“ sagen sah — nur sie bekommen Dateien, und keine spätere Antwort nimmt das zurück.",
});
// 5200g: the open health's wait (10 s) is the core's (`flow("limits")`).

/** Thrown by {@link nestFetch} while a Nest waits out its backoff — no request went. */
export class NestUnreachableError extends Error {
  constructor(readonly origin: string, readonly retryAt: number) {
    super(`nest unreachable: ${origin}`);
    this.name = "NestUnreachableError";
  }
}

const ask = <T>(q: Record<string, unknown>): T => queryCard<T>(CoreCard.Cloud, { nestAuth: q });
const act = <T>(a: Record<string, unknown>): T => actCard<T>(CoreCard.Cloud, { nestAuth: a });
/** 5200g: the door's flow rules (rest memory, retry, envelope checks) are the core's (`nest_auth_flow.rs`). */
const flow = <T>(q: string, args: Record<string, unknown> = {}): T => queryCard<T>(CoreCard.Cloud, { nestAuthFlow: { q, ...args } });
const flowJson = <T>(q: string, args: Record<string, unknown> = {}): T => JSON.parse(flow<string>(q, args)) as T;
const fj = (v: unknown): string => JSON.stringify(v === undefined ? null : v);

async function ready(): Promise<void> {
  if (!cardsReady()) await whenCards();
}

/** The core's diagnostics line, logged as before. */
function log(d: { event: string; detail: string } | null): void {
  if (d) logDiag("sync", d.event, d.detail);
}

/** Is this Nest (any URL on it) in its backoff right now? While loading: no. */
export function nestUnreachable(url: string): boolean {
  return queryCardOr<boolean, boolean>(CoreCard.Cloud, { nestAuth: { q: "isUnreachable", origin: new URL(url).origin, now: Date.now() } }, false);
}

/** Back online: every Nest gets asked again at once. */
export function resetNestReachability(): void {
  // Before the cards module stands nothing is held yet.
  if (cardsReady()) act({ op: "reset" });
}

if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
  window.addEventListener("online", resetNestReachability);
}

/** A failure that says „nothing answered" — not a caller who cancelled. */
function isUnreachableFailure(err: unknown, signal: AbortSignal | null | undefined): boolean {
  // 4308: a sealed answer that did not open came from somewhere — not „nothing answered".
  if (err instanceof NestSealedAnswerError) return false;
  if (signal?.aborted) return (signal.reason as { name?: unknown } | undefined)?.name === "TimeoutError";
  return !(err instanceof DOMException && err.name === "AbortError");
}

/**
 * Unterschreibt dieses Nest? Gemerkt → ja. Sonst `/nest/health` fragen (ohne
 * Anmeldung). 5124: always yes — no answer makes this device send the clear
 * token; the health call still tells whether the Nest seals.
 */
export async function nestSigns(url: string): Promise<boolean> {
  return (await probeSigns(url)).signs;
}

/** {@link nestSigns}, also saying whether the health call itself reached nothing. */
async function probeSigns(url: string): Promise<{ signs: boolean; healthDown: boolean }> {
  await ready();
  const origin = new URL(url).origin;
  const plan = ask<"signs" | "ask">({ q: "plan", origin, now: Date.now() });
  if (plan === "signs") return { signs: true, healthDown: false };
  let outcome: "ok" | "notOk" | "unreachable";
  let body: string | null = null;
  try {
    const res = await fetch(`${origin}/nest/health`, { signal: AbortSignal.timeout(flowJson<{ healthMs: number }>("limits").healthMs) });
    outcome = res.ok ? "ok" : "notOk";
    if (res.ok) body = await res.text().catch(() => null);
  } catch {
    // 3005: nicht erreichbar — unterschreiben, nie das Token; die eigentliche
    // Anfrage sagt, ob das Nest da ist.
    outcome = "unreachable";
  }
  return act<{ signs: boolean; healthDown: boolean }>({ op: "health", origin, now: Date.now(), outcome, body });
}

/** Die `Authorization`-Zeile für EINE Anfrage. */
export async function nestSignature(authToken: string, method: string, url: string): Promise<string> {
  await ready();
  const u = new URL(url);
  return ask<string>({ q: "signature", origin: u.origin, token: authToken, method, target: `${u.pathname}${u.search}`, now: Date.now() });
}

/**
 * 6116d: the `X-Nest-Sig2` line for the same request — signed with a key
 * derived from the token; the Nest checks it with the public half alone
 * (rule draft 831: nothing on its disk stands in for the account). Rides
 * beside `Authorization` until the Nest drops the token (6116f).
 */
export async function nestSignature2(authToken: string, method: string, url: string): Promise<string> {
  await ready();
  const u = new URL(url);
  // A core module from before 6116d does not know the question: then only v1 goes.
  try {
    return ask<string>({ q: "signature2", origin: u.origin, token: authToken, method, target: `${u.pathname}${u.search}`, now: Date.now() });
  } catch {
    return "";
  }
}

/**
 * 6116bn: the verifier `{ x, y }` of the token's sign key — what the Nest
 * keeps to check `X-Nest-Sig2`. The pairing anchor and the hand-over v3 carry
 * it instead of the byte key and token. null from a core module before 6116bn.
 */
export async function nestVerifier(authToken: string): Promise<{ x: string; y: string } | null> {
  await ready();
  try {
    const v = ask<{ x?: unknown; y?: unknown }>({ q: "verifier", origin: "", token: authToken, now: Date.now() });
    return typeof v?.x === "string" && typeof v?.y === "string" ? { x: v.x, y: v.y } : null;
  } catch {
    return null;
  }
}

/** `init` with the v2 line added to its headers (6116d). */
async function withSig2(init: RequestInit, authToken: string, method: string, url: string): Promise<RequestInit> {
  const sig2 = await nestSignature2(authToken, method, url);
  if (!sig2) return init;
  const headers: Record<string, string> = {};
  new Headers(init.headers as HeadersInit | undefined).forEach((v, k) => { headers[k] = v; });
  headers["x-nest-sig2"] = sig2;
  return { ...init, headers };
}

/**
 * 6116ba: a route whose body (and 2xx answer, when `answer`) is sealed with
 * the account's byte key (`mat.key`). The caller hands the plain body and gets
 * the plain answer: inside a v2 envelope to a Nest that says `plain: 1`
 * (1.81+) both go plain — the envelope alone hides them, and the Nest needs no
 * byte key for them (rule draft 831); every other way seals here as before.
 */
export type NestPiece = { key: Uint8Array; answer?: boolean };

/** One call's piece state: the plain body, and whether the way taken went plain. */
type PieceCall = { raw: Uint8Array | null; plainWay: boolean };

/**
 * `fetch` an das eigene Nest — immer unterschrieben (5124), immer versiegelt (5130).
 *
 * 3361: while the Nest waits out its backoff this throws
 * {@link NestUnreachableError} without a request; `force` asks anyway.
 */
export async function nestFetch(
  url: string, init: RequestInit, authToken: string, opts: { force?: boolean; piece?: NestPiece } = {},
): Promise<Response> {
  if (!opts.piece) return nestFetchWay(url, init, authToken, opts.force, null);
  // Sealed first, as each caller did before (the same order of nonces); the
  // plain way takes the raw bytes instead.
  const raw = init.body == null ? null : await bodyBytes(init.body);
  const call: PieceCall = { raw, plainWay: false };
  const sealedInit = raw ? { ...init, body: (await sealPiece(opts.piece.key, raw)) as BlobPart as BodyInit } : init;
  const res = await nestFetchWay(url, sealedInit, authToken, opts.force, call);
  if (!opts.piece.answer || !res.ok || call.plainWay) return res;
  const plain = await openPiece(opts.piece.key, new Uint8Array(await res.arrayBuffer()));
  // An answer that does not open counts as a failed one (each caller's „not ok").
  if (!plain) return new Response(null, { status: 502, headers: { "x-nest-piece": "unopened" } });
  return new Response(plain as BlobPart, { status: res.status, headers: res.headers });
}

/**
 * 6266a: {@link overLine} with the quiet hand-over the address way has
 * (`signedFetch`): a 401 from a Nest reached only over its line may mean it
 * still holds the secret from before a rotation — hand it over (now also
 * over the line), then the request once more.
 */
async function overLineHanded(url: string, init: RequestInit, authToken: string, call: PieceCall | null): Promise<Response | null> {
  const res = await overLine(url, init, authToken, call);
  if (!res || res.status !== 401) return res;
  const body = await res.clone().json().catch(() => null) as { error?: unknown } | null;
  if (!flow<boolean>("handoverDue", { status: res.status, error: fj(body?.error) })) return res;
  const { handOverAfterUnauthorized } = await import("./nest-secret-handover");
  if (!(await handOverAfterUnauthorized(new URL(url).origin))) return res;
  return (await overLine(url, init, authToken, call)) ?? res;
}

async function nestFetchWay(
  url: string, init: RequestInit, authToken: string, force: boolean | undefined, call: PieceCall | null,
): Promise<Response> {
  const opts = { force };
  await ready();
  const origin = new URL(url).origin;
  // 4354e: a browser page cannot reach a plain address at home at all — only
  // the direct line can; nothing is tried at the address (no mixed-content call).
  if (addressBlockedHere(url)) {
    const viaNet = await overNet(url, init, authToken, force, call);
    if (viaNet) return viaNet;
    const viaLine = await overLineHanded(url, init, authToken, call);
    if (viaLine) { noteNestAnswer(url, Date.now(), "line"); return viaLine; }
    throw new NestUnreachableError(origin, Date.now() + LINE_ONLY_RETRY_MS);
  }
  const retryAt = act<number | null>({ op: "held", origin, now: Date.now(), force: !!opts.force });
  if (retryAt !== null) {
    // 4220ax: its address is out of reach — the direct line may still carry it.
    // 6264p: first its address on the internet, if it has one.
    const viaNet = await overNet(url, init, authToken, force, call);
    if (viaNet) return viaNet;
    const viaLine = await overLineHanded(url, init, authToken, call);
    if (viaLine) { noteNestAnswer(url, Date.now(), "line"); return viaLine; }
    throw new NestUnreachableError(origin, retryAt);
  }
  try {
    const res = await signedFetch(url, init, authToken, call);
    log(act({ op: "reachable", origin, now: Date.now() }));
    // 4220bb: any answer = the Nest runs — 5316: not one from something that is no Nest.
    if (!notNestOrigins.has(origin)) noteNestAnswer(url, Date.now(), "address");
    return res;
  } catch (err) {
    if (isUnreachableFailure(err, init.signal)) {
      log(act({ op: "unreachable", origin, now: Date.now() }));
      const viaNet = await overNet(url, init, authToken, force, call);
      if (viaNet) return viaNet;
      const viaLine = await overLineHanded(url, init, authToken, call);
      if (viaLine) { noteNestAnswer(url, Date.now(), "line"); return viaLine; }
    }
    throw err;
  }
}

/**
 * 5738: the guest's claim of a place on SOMEONE ELSE's Nest
 * (`POST /nest/place/claim`, `X-Nest-Place: <tag>`). Plain, not through
 * {@link nestFetch}: the sealed door routes by key, and this account's key is
 * not on that Nest before the claim; no bearer either (the claim's key opens
 * the body, daemon byte-server.js `claimDoor`). `sealedBody` is already sealed
 * with the claim's key by the caller (nest-invite.ts); the answer comes sealed
 * the same way. Throws when the Nest is out of reach. 6267: the caller tries
 * the owner's Nest line first (`claimOverContactLine`, nest-contact-line.ts).
 */
export async function nestClaimFetch(nestUrl: string, tag: string, sealedBody: Uint8Array): Promise<Response> {
  return fetch(`${nestUrl.replace(/\/+$/, "")}/nest/place/claim`, {
    method: "POST",
    headers: { "Content-Type": "application/octet-stream", "X-Nest-Place": tag },
    body: sealedBody as BlobPart as BodyInit,
    signal: AbortSignal.timeout(30_000),
  });
}

/**
 * 4354e: when a browser page holds no line to the Nest yet, the next round asks
 * again after this long (the line comes up with the byte transport's mesh).
 */
export const LINE_ONLY_RETRY_MS = 30_000;

/**
 * 4354e: can this page not fetch the Nest's address at all? A browser page
 * served over https may not call a plain `http://` address (mixed content) —
 * the usual Nest at home. Then the Nest is reached only over its direct line.
 * The native app is not a browser page (its own fetch), and an https Nest
 * (a rented server with a certificate, 10.25) or one on this very machine
 * stays reachable by address.
 */
export function addressBlockedHere(url: string): boolean {
  if (isTauri()) return false;
  const page = typeof location !== "undefined" ? location.protocol : "";
  if (page !== "https:") return false;
  let u: URL;
  try { u = new URL(url); } catch { return false; }
  if (u.protocol !== "http:") return false;
  const host = u.hostname.replace(/^\[|\]$/g, "");
  return !(host === "localhost" || host === "127.0.0.1" || host === "::1" || host.endsWith(".localhost"));
}

/**
 * 4220ax: the way to a Nest over its direct werift line (Stage 1, cover 4220)
 * — set by the byte transport, which holds the line. `null` = no open line to
 * the Nest behind this address; then `nestFetch` fails as before.
 */
export type NestLineRoute = (url: string, init: RequestInit, authorization: string) => Promise<Response | null>;
let lineRoute: NestLineRoute | null = null;

/**
 * 6116bg: the envelope v2 over the line — the frame `{t:'nb2', sender, rid,
 * env}` (Nest 1.82+, `nest-line-http.js`): the request sealed to the Nest's
 * identity exactly as `POST /nest/sealed` takes it, no account key on the
 * line. Resolves the door's status and the (sealed) answer bytes, or `null`
 * (no line, no answer in time).
 */
export type NestLineSealedRoute = (url: string, envelope: Uint8Array) => Promise<{ status: number; body: Uint8Array } | null>;
let lineSealedRoute: NestLineSealedRoute | null = null;

/**
 * 6266a: the secret hand-over over the line — the frame `{t:'nr', …}` (Nest
 * 1.94+, `nest-line-http.js`): `GET`/`POST /nest/rotate` plain, as at the
 * address. Resolves the status and answer bytes, or `null` (no line, no
 * answer within `timeoutMs`).
 */
export type NestLineRotateRoute = (url: string, method: "GET" | "POST", body: string | null, timeoutMs: number) => Promise<{ status: number; body: Uint8Array } | null>;
let lineRotateRoute: NestLineRotateRoute | null = null;

/**
 * 6264p: an own Nest's address on the internet („Adresse im Internet“ on its
 * page, `netUrl` of its list entry) for the origin of its home address — set
 * by the byte transport; null = none.
 */
export type NestNetResolver = (origin: string) => string | null;
let netResolver: NestNetResolver | null = null;
export function setNestNetResolver(fn: NestNetResolver | null): void {
  netResolver = fn;
}

/** The same request at the Nest's internet address: `url` with its origin swapped; null = none. */
function netUrlFor(url: string): string | null {
  if (!netResolver) return null;
  try {
    const u = new URL(url);
    const net = netResolver(u.origin);
    if (!net) return null;
    const n = new URL(net);
    if (n.origin === u.origin) return null;
    return `${n.origin}${u.pathname}${u.search}`;
  } catch {
    return null;
  }
}

/**
 * 6264p: the second way before the line — the Nest's internet address, when
 * its home address cannot be fetched from here. The signature names no
 * origin, so the same request goes. Its own backoff (`held`) per origin as
 * for every address. null = no internet address, held, or not reached.
 */
async function overNet(url: string, init: RequestInit, authToken: string, force: boolean | undefined, call: PieceCall | null): Promise<Response | null> {
  const net = netUrlFor(url);
  if (!net || addressBlockedHere(net)) return null;
  const origin = new URL(net).origin;
  if (act<number | null>({ op: "held", origin, now: Date.now(), force: !!force }) !== null) return null;
  try {
    const res = await signedFetch(net, init, authToken, call);
    log(act({ op: "reachable", origin, now: Date.now() }));
    noteNestAnswer(url, Date.now(), "address");
    return res;
  } catch (err) {
    if (isUnreachableFailure(err, init.signal)) {
      log(act({ op: "unreachable", origin, now: Date.now() }));
      return null;
    }
    throw err;
  }
}

/** The byte transport registers (or clears) the way over the line. */
export function setNestLineRoute(route: NestLineRoute | null, sealedRoute: NestLineSealedRoute | null = null, rotateRoute: NestLineRotateRoute | null = null): void {
  lineRoute = route;
  lineSealedRoute = route ? sealedRoute : null;
  lineRotateRoute = route ? rotateRoute : null;
}

/** 6266a: which way the hand-over's call went — the next call of the same hand-over takes it again. */
export type NestRotateWay = "address" | "net" | "line";

/**
 * 6266a: one call of the secret hand-over (`GET`/`POST /nest/rotate`,
 * `nest-secret-handover.ts`). Until now it went only to the stored address:
 * a Nest reached only over its line (a hosted one, a home Nest while the
 * person is away, any http Nest under an https page) never got the new
 * secret and answered 401 until it was paired again. Now the same ways as
 * {@link nestFetch}: its address (not when this page cannot fetch it, or it
 * is in its backoff), its address on the internet, its line. Unsigned and
 * unsealed — the door takes no sign-in (the new secret is what it lacks);
 * the POST carries its own seal to the Nest's identity and this device's
 * signature. `via` = the way of the GET before, so GET and POST meet the same
 * Nest. Throws when no way reached it.
 */
export async function nestRotateFetch(
  url: string, method: "GET" | "POST", body: string | null, timeoutMs: number, via?: NestRotateWay,
): Promise<{ res: Response; way: NestRotateWay }> {
  await ready();
  const origin = new URL(url).origin;
  const target = `${origin}/nest/rotate`;
  const init = (): RequestInit => ({
    method,
    ...(body !== null ? { headers: { "Content-Type": "application/json" }, body } : {}),
    signal: AbortSignal.timeout(timeoutMs),
  });
  let lastErr: unknown = new NestUnreachableError(origin, Date.now() + LINE_ONLY_RETRY_MS);
  if ((!via || via === "address") && !addressBlockedHere(target)
    && (via === "address" || act<number | null>({ op: "held", origin, now: Date.now(), force: false }) === null)) {
    try {
      return { res: await fetch(target, init()), way: "address" };
    } catch (err) {
      if (via) throw err;
      lastErr = err;
    }
  }
  const net = !via || via === "net" ? netUrlFor(target) : null;
  if (net && !addressBlockedHere(net)) {
    try {
      return { res: await fetch(net, init()), way: "net" };
    } catch (err) {
      if (via) throw err;
      lastErr = err;
    }
  }
  if ((!via || via === "line") && lineRotateRoute) {
    const r = await lineRotateRoute(target, method, body, timeoutMs).catch(() => null);
    if (r) return { res: new Response(r.body.length ? (r.body as BlobPart) : null, { status: r.status }), way: "line" };
  }
  throw lastErr;
}

/**
 * 4220ba: is there a way over the line at all? An address in its backoff
 * (`nestUnreachable`) is then still worth a call: `nestFetch` goes over the
 * line, and answers at once when that is not open either.
 */
export function nestHasLineRoute(): boolean {
  return lineRoute !== null;
}

/**
 * The same request over the line, signed like the direct one (the Nest checks
 * it in the same handler). A Nest reached over the line is new enough to sign
 * (`Nest-Sig`), so no health probe is asked first — the probe would need the
 * very address that is out of reach.
 */
async function overLine(url: string, init: RequestInit, authToken: string, call: PieceCall | null = null): Promise<Response | null> {
  if (!lineRoute) return null;
  if (call) call.plainWay = false;
  // 6116bg: a Nest whose v2 key is known gets the envelope v2 over the line;
  // a door that does not open it (401) makes the key forgotten, then the old frame.
  const nest2 = lineSealedRoute ? seal2For(new URL(url).origin) : null;
  if (nest2 && lineSealedRoute) {
    try {
      const method = (init.method ?? "GET").toUpperCase();
      const { head, id } = await envelopeHead(url, init, authToken, await nestSignature(authToken, method, url));
      const plainWay = !!call && nest2.plain === 1;
      const v2 = plainWay
        ? await sealV2(nest2, { v: 2, plain: 1, ...head }, call!.raw ?? new Uint8Array(0))
        : await sealV2(nest2, { v: 2, ...head }, await bodyBytes(init.body));
      const r = await lineSealedRoute(url, v2.sealed);
      if (r && r.status === 401) forgetSeal2(new URL(url).origin);
      else if (r) {
        if (r.status !== 200) return new Response(r.body.length ? (r.body as BlobPart) : null, { status: r.status });
        const opened = await openV2Answer(v2.answerKey, r.body);
        if (!opened) throw new NestSealedAnswerError();
        if (plainWay) call!.plainWay = true;
        return answerResponse(opened, id);
      } else return null;
    } catch (err) {
      if (err instanceof NestSealedAnswerError) throw err;
      return null;
    }
  }
  try {
    const method = (init.method ?? "GET").toUpperCase();
    return await lineRoute(url, await withSig2(init, authToken, method, url), await nestSignature(authToken, method, url));
  } catch {
    return null;
  }
}

/** 4308 `nestSeals`: does every request to this Nest go inside the sealed envelope? */
export async function nestSeals(url: string): Promise<boolean> {
  await ready();
  return ask<boolean>({ q: "seals", origin: new URL(url).origin, now: Date.now() });
}

/**
 * 4308: the envelope key — 32 raw bytes from the core (`formats::nest::sealed_key`,
 * HMAC-SHA256 of the account token), kept per token for the page's life.
 */
const sealedKeys = new Map<string, Uint8Array>();
async function sealedKey(authToken: string): Promise<Uint8Array> {
  let k = sealedKeys.get(authToken);
  if (!k) {
    k = (await cardsWasm()).nest_sealed_key(authToken);
    if (sealedKeys.size > 4) sealedKeys.clear();
    sealedKeys.set(authToken, k);
  }
  return k;
}

/** The body of a request as bytes (what `fetch` would send). */
async function bodyBytes(body: BodyInit | null | undefined): Promise<Uint8Array> {
  if (body == null) return new Uint8Array(0);
  if (typeof body === "string") return new TextEncoder().encode(body);
  if (body instanceof Uint8Array) return body;
  if (body instanceof ArrayBuffer) return new Uint8Array(body);
  if (ArrayBuffer.isView(body)) return new Uint8Array(body.buffer, body.byteOffset, body.byteLength);
  if (typeof Blob !== "undefined" && body instanceof Blob) return new Uint8Array(await body.arrayBuffer());
  return new Uint8Array(await new Response(body).arrayBuffer());
}

/**
 * One envelope (`formats::nest`): the core's front (len ‖ head) with the body
 * behind it, sealed like a piece — the core's nonce, WebCrypto's AES (3835w).
 */
export async function sealEnvelope(authToken: string, head: Record<string, unknown>, body: Uint8Array): Promise<Uint8Array> {
  const front = (await cardsWasm()).nest_envelope_front(JSON.stringify(head));
  const plain = new Uint8Array(front.length + body.length);
  plain.set(front, 0);
  plain.set(body, front.length);
  return sealPiece(await sealedKey(authToken), plain);
}

/** Opens an envelope → head and body, or `null` (wrong key, broken, no head). */
export async function openEnvelope(authToken: string, sealed: Uint8Array): Promise<{ head: Record<string, unknown>; body: Uint8Array } | null> {
  const plain = await openPiece(await sealedKey(authToken), sealed);
  if (!plain) return null;
  const at = (await cardsWasm()).nest_envelope_body_at(plain.subarray(0, 4), plain.length);
  if (at < 0) return null;
  let head: unknown;
  try { head = JSON.parse(new TextDecoder().decode(plain.subarray(4, at))); } catch { return null; }
  await ready();
  if (!flow<boolean>("envelopeHead", { head: fj(head) })) return null;
  return { head: head as Record<string, unknown>, body: plain.subarray(at) };
}

/** Thrown when a sealed answer does not open (or answers another request). */
export class NestSealedAnswerError extends Error {
  constructor() {
    super("nest sealed answer unreadable");
    this.name = "NestSealedAnswerError";
  }
}

/**
 * 5316: origins whose sealed door answered 404 — something answers at this
 * address, but it is no Nest (any more): another device took the address, or
 * the Nest program is gone. Kept until the door answers anything else, so the
 * card can say so instead of „Nicht erreichbar", and the diag line names it
 * once per change (never the address).
 */
const notNestOrigins = new Set<string>();

function noteSealedDoor(origin: string, status: number): void {
  const notNest = status === 404;
  if (notNest === notNestOrigins.has(origin)) return;
  if (notNest) notNestOrigins.add(origin); else notNestOrigins.delete(origin);
  logDiag("sync", "nest-not-nest", notNest ? "door=sealed status=404" : "door=sealed answers again");
}

/** 5316: did this Nest's address last answer „no sealed door here" (404)? */
export function nestAnswersNotNest(url: string): boolean {
  try { return notNestOrigins.has(new URL(url).origin); } catch { return false; }
}

/**
 * 4308: the request inside the envelope. A non-200 answer is the door's own
 * (a clear 401 when the envelope did not open — the hand-over below runs on
 * it —, 429, 413) and comes back as it is; a 200 carries the sealed answer.
 */
async function sealedFetch(url: string, init: RequestInit, authToken: string, authorization: string, call: PieceCall | null = null): Promise<Response> {
  const u = new URL(url);
  const { head, id } = await envelopeHead(url, init, authToken, authorization);
  const bytes = await bodyBytes(init.body);
  const post = (envelope: Uint8Array) => fetch(`${u.origin}/nest/sealed`, {
    method: "POST",
    headers: { "Content-Type": "application/octet-stream" },
    body: envelope as BlobPart as BodyInit,
    signal: init.signal,
  });
  // 6116aj: sealed to the own Nest's key when it said `seal2` (10.93); a
  // door that does not open it (a new install at the address) answers 401 —
  // then its key is forgotten and this one request goes as v1.
  let opened: { head: Record<string, unknown>; body: Uint8Array } | null = null;
  let res: Response | null = null;
  const healthMs = () => flowJson<{ healthMs: number }>("limits").healthMs;
  const nest2 = await askSeal2(u.origin, async () => {
    const h = await fetch(`${u.origin}/nest/health`, { signal: AbortSignal.timeout(healthMs()) });
    return h.ok ? h.json().catch(() => null) : null;
  }, async () => {
    // 6116ap: a guest's place answers its own health inside the v1 envelope
    // (its key opens it); this call itself goes v1 — the ask above is throttled.
    const hu = `${u.origin}/nest/health`;
    const h = await sealedFetch(hu, { method: "GET", signal: AbortSignal.timeout(healthMs()) }, authToken, await nestSignature(authToken, "GET", hu));
    return h.ok ? h.json().catch(() => null) : null;
  });
  if (call) call.plainWay = false;
  if (nest2) {
    // 6116ba: a piece route to a Nest that takes bodies plain goes plain inside.
    const plainWay = !!call && nest2.plain === 1;
    const v2 = plainWay
      ? await sealV2(nest2, { v: 2, plain: 1, ...head }, call!.raw ?? new Uint8Array(0))
      : await sealV2(nest2, { v: 2, ...head }, bytes);
    res = await post(v2.sealed);
    if (res.status === 401) { forgetSeal2(u.origin); res = null; }
    else {
      if (plainWay) call!.plainWay = true;
      noteSealedDoor(u.origin, res.status);
      if (res.status !== 200) return res;
      opened = await openV2Answer(v2.answerKey, new Uint8Array(await res.arrayBuffer()));
      if (!opened) throw new NestSealedAnswerError();
    }
  }
  if (!opened) {
    res = await post(await sealEnvelope(authToken, { v: 1, ...head }, bytes));
    noteSealedDoor(u.origin, res.status);
    if (res.status !== 200) return res;
    opened = await openEnvelope(authToken, new Uint8Array(await res.arrayBuffer()));
    if (!opened) throw new NestSealedAnswerError();
  }
  return answerResponse(opened, id);
}

/** The inner request's head (same for the address and the line): id, method, path, headers with both signatures. */
async function envelopeHead(url: string, init: RequestInit, authToken: string, authorization: string): Promise<{ head: { id: string; method: string; path: string; headers: Record<string, string> }; id: string }> {
  const u = new URL(url);
  const headers: Record<string, string> = {};
  new Headers(init.headers as HeadersInit | undefined).forEach((v, k) => { headers[k] = v; });
  headers["authorization"] = authorization;
  const method = (init.method ?? "GET").toUpperCase();
  const sig2 = await nestSignature2(authToken, method, url);
  if (sig2) headers["x-nest-sig2"] = sig2;
  const id = Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, "0")).join("");
  return { head: { id, method, path: `${u.pathname}${u.search}`, headers }, id };
}

/** An opened answer (v1 or v2) as the `Response` of the inner request. */
function answerResponse(opened: { head: Record<string, unknown>; body: Uint8Array }, id: string): Response {
  // 5200g: the answer to this request, a whole status 200–599, text headers only — the core's.
  const a = flowJson<{ ok: boolean; status: number; noBody: boolean }>("sealedAnswer", { headId: fj(opened.head.id), id, status: fj(opened.head.status) });
  if (!a.ok) throw new NestSealedAnswerError();
  const outHeaders = new Headers();
  for (const [k, v] of flowJson<Array<[string, string]>>("answerHeaders", { h: fj(opened.head.headers) })) {
    try { outHeaders.set(k, v); } catch { /* not a header */ }
  }
  return new Response(a.noBody ? null : (opened.body as BlobPart), { status: a.status, headers: outHeaders });
}

async function signedFetch(url: string, init: RequestInit, authToken: string, call: PieceCall | null = null): Promise<Response> {
  const method = (init.method ?? "GET").toUpperCase();
  // 5124: every request is signed — the clear token never leaves this device.
  const { healthDown } = await probeSigns(url);
  // 4308/5130: every request goes inside the envelope (the core always says so).
  const sealed = ask<boolean>({ q: "seals", origin: new URL(url).origin, now: Date.now() });
  const once = async () => sealed
    ? sealedFetch(url, init, authToken, await nestSignature(authToken, method, url), call)
    : withSig2(init, authToken, method, url).then(async (i2) => fetch(url, {
      ...i2,
      headers: {
        ...(i2.headers as Record<string, string> | undefined),
        "Authorization": await nestSignature(authToken, method, url),
      },
    }));
  let res: Response;
  try {
    res = await once();
  } catch (err) {
    // 3361: the health call already went first — when it reached nothing too,
    // the Nest is gone, not a dead keep-alive line.
    if (!flow<boolean>("retry", { aborted: !!init.signal?.aborted, healthDown })) throw err;
    return once(); // tote Keep-Alive-Leitung nach einem Nest-Neustart
  }
  if (res.status === 401) {
    if (act<boolean>({ op: "clockSkew", origin: new URL(url).origin, nestTime: res.headers.get("x-nest-time"), now: Date.now() })) {
      return once();
    }
  }
  if (res.status === 401) {
    // 2949f: the Nest may still hold the secret from before a rotation that
    // reached this device over the mesh — hand it over, then once more.
    const body = await res.clone().json().catch(() => null) as { error?: unknown } | null;
    if (flow<boolean>("handoverDue", { status: res.status, error: fj(body?.error) })) {
      const { handOverAfterUnauthorized } = await import("./nest-secret-handover");
      if (await handOverAfterUnauthorized(new URL(url).origin)) return once();
    }
  }
  return res;
}

// ── 4307h: content sealed at rest ───────────────────────────────────────────
// A Nest that says `rest: 1` on its health keeps only what the account's
// devices sealed (`core/src/formats/nest_rest.rs`); one from before took the
// plaintext. The app gives files only to the first. Once a Nest said it, this
// device remembers it for good (like `seal: 1`): no later answer, and nobody in
// between, turns its uploads back. A readable „no" is asked again after a
// while — the owner may update the Nest meanwhile.

// 5200g: how long a readable „no rest" stands (5 min) and how many origins are
// remembered (64) are the core's (`flow("restAsked")`, `flow("restRemember")`).
const restNo = new Map<string, number>();

function restOrigins(): string[] {
  return flowJson<string[]>("restOrigins", { stored: fj(readLocal(REST_ORIGINS_KEY) || "[]") });
}

/** 5130: does the open health (plain, as {@link probeSigns} asks it) say the Nest cannot seal? */
async function healthSaysNoSeal(url: string): Promise<boolean> {
  if (addressBlockedHere(url)) return false;
  try {
    const res = await fetch(`${new URL(url).origin}/nest/health`, { signal: AbortSignal.timeout(flowJson<{ healthMs: number }>("limits").healthMs) });
    const body = res.ok ? await res.json().catch(() => null) as { seal?: unknown } | null : null;
    return flow<boolean>("noSealSays", { ok: res.ok, body: fj(body) });
  } catch {
    return false;
  }
}

/** Remembered: this Nest said `rest: 1`. */
export function nestKnownRest(url: string): boolean {
  if (!cardsReady()) return false; // nothing remembered can be read before the cards module stands
  return restOrigins().includes(new URL(url).origin);
}

/**
 * Does this Nest keep content sealed at rest? `yes` (remembered or said now),
 * `no` (it answered its health without `rest: 1` — a Nest from before 4307h,
 * „Nest bitte aktualisieren"), `unknown` (nothing readable came back).
 */
export async function nestTakesRest(url: string, authToken: string): Promise<"yes" | "no" | "unknown"> {
  await ready();
  const origin = new URL(url).origin;
  if (restOrigins().includes(origin)) return "yes";
  if (flow<boolean>("restAsked", { askedAt: fj(restNo.get(origin) ?? null), now: Date.now() })) return "no";
  let body: unknown = null;
  let ok = false;
  try {
    // Through `nestFetch`: sealed when the Nest seals, over the line when its
    // address is out of reach.
    const limits = flowJson<{ healthMs: number }>("limits");
    const res = await nestFetch(`${origin}/nest/health`, { signal: AbortSignal.timeout(limits.healthMs) }, authToken);
    ok = res.ok;
    // 5130: every request is sealed. A Nest before 1.16 has no door for it
    // (401/404); its open health then says it cannot seal → „bitte
    // aktualisieren". That reading can only hold uploads back, never send one.
    if (ok) body = await res.json().catch(() => null);
  } catch {
    return "unknown";
  }
  type RestAnswer = { answer: "yes" | "no" | "unknown" | "askOpen"; noteNo: boolean; clearNo: boolean };
  let a = flowJson<RestAnswer>("restAnswer", { ok, body: fj(body), noSeal: fj(null) });
  if (a.answer === "askOpen") a = flowJson<RestAnswer>("restAnswer", { ok, body: fj(body), noSeal: fj(await healthSaysNoSeal(url)) });
  if (a.answer === "yes") {
    const list = flowJson<string[] | null>("restRemember", { list: fj(restOrigins()), origin });
    if (list) writeLocal(REST_ORIGINS_KEY, JSON.stringify(list));
  }
  if (a.clearNo) restNo.delete(origin);
  if (a.noteNo) restNo.set(origin, Date.now());
  return a.answer === "askOpen" ? "unknown" : a.answer;
}
