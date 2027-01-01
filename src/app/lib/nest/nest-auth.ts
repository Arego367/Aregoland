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
 *
 * 6116co: NO ACCOUNT KEY ON THE WIRE'S OTHER END. The envelope v1 (a key
 * from the account token), the `Authorization: Nest-Sig` line and the byte
 * key's body layer are gone — a Nest 1.96 keeps none of that material (rule
 * draft 831). Every request goes inside the envelope v2 to the key the own
 * Nest names on its open health (`nest-seal2.ts`, both checks) and carries
 * only `X-Nest-Sig2`, checked on the Nest with the verifier alone.
 *
 * 6775: FOUND AT HOME. Where the address of an own Nest does not work, the way
 * before the internet address and the line is the one it was found under in
 * the home network (`nest-home-way.ts`, al-nest.local).
 */

import { noteNestAnswer } from "@/app/lib/nest/nest-seen";
import { localKey, readLocal, writeLocal } from "@/app/lib/local-store";
import { logDiag } from "@/app/lib/diagnostics";
import { actCard, cardsReady, queryCard, queryCardOr, whenCards, CoreCard } from "@/app/lib/core/app-core";
import { isTauri } from "@/app/lib/tauri-bridge";
import { addressIsAnothers, anotherNestAnswers, forgetNestAtHome, lookForNestAtHome, nestAtHome, type NestAtHome } from "@/app/lib/nest/nest-home-way";
import { askSeal2, forgetSeal2, openV2Answer, seal2For, sealV2, type Seal2Key } from "@/app/lib/nest/nest-seal2";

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
  if (nestAtHome(url)) return false; // 6775: found at home under another address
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

/** Whether this Nest signs, also saying whether the health call itself reached nothing. */
async function probeSigns(url: string): Promise<{ signs: boolean; healthDown: boolean }> {
  await ready();
  const origin = new URL(url).origin;
  const plan = ask<"signs" | "ask">({ q: "plan", origin, now: Date.now() });
  if (plan === "signs") return { signs: true, healthDown: false };
  let outcome: "ok" | "notOk" | "unreachable";
  let body: string | null = null;
  try {
    // 6615: an address that resolves nowhere is not asked.
    if (lineOnlyAddress(origin)) throw new NestUnreachableError(origin, Date.now() + LINE_ONLY_RETRY_MS);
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

/**
 * 6116d: the `X-Nest-Sig2` line for the same request — signed with a key
 * derived from the token; the Nest checks it with the public half alone
 * (rule draft 831: nothing on its disk stands in for the account). Since
 * 6116co the only sign-in line (`Authorization: Nest-Sig` v1 is gone).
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

/**
 * `fetch` an das eigene Nest — immer unterschrieben (5124), immer versiegelt (5130).
 *
 * 3361: while the Nest waits out its backoff this throws
 * {@link NestUnreachableError} without a request; `force` asks anyway.
 * 6116co: only the envelope v2 to the Nest's own key; an own Nest whose key
 * is not known (yet) gets nothing and answers 503 `x-nest-seal2: unknown`.
 * `plain` marks a route whose body (and answer) the Nest once sealed with the
 * account's byte key (6116ba): it goes with `plain: 1` inside the envelope,
 * both plain — the envelope alone hides them; Nest 1.96 keeps no byte key.
 */
export async function nestFetch(
  url: string, init: RequestInit, authToken: string, opts: { force?: boolean; plain?: boolean } = {},
): Promise<Response> {
  return nestFetchWay(url, init, authToken, opts.force, !!opts.plain);
}

/**
 * 6266a: {@link overLine} with the quiet hand-over the address way has
 * (`signedFetch`): a 401 from a Nest reached only over its line may mean it
 * still holds the secret from before a rotation — hand it over (now also
 * over the line), then the request once more.
 */
async function overLineHanded(url: string, init: RequestInit, authToken: string, plain: boolean): Promise<Response | null> {
  const res = await overLine(url, init, authToken, plain);
  if (!res || res.status !== 401) return res;
  const body = await res.clone().json().catch(() => null) as { error?: unknown } | null;
  if (!flow<boolean>("handoverDue", { status: res.status, error: fj(body?.error) })) return res;
  const { handOverAfterUnauthorized } = await import("./nest-secret-handover");
  if (!(await handOverAfterUnauthorized(new URL(url).origin))) return res;
  return (await overLine(url, init, authToken, plain)) ?? res;
}

async function nestFetchWay(
  url: string, init: RequestInit, authToken: string, force: boolean | undefined, plain: boolean,
): Promise<Response> {
  const opts = { force };
  await ready();
  const origin = new URL(url).origin;
  // 4354e: a browser page cannot reach a plain address at home at all — only
  // the direct line can; nothing is tried at the address (no mixed-content call).
  if (addressBlockedHere(url)) {
    const other = await otherWays(url, init, authToken, force, plain);
    if (other) return other;
    throw new NestUnreachableError(origin, Date.now() + LINE_ONLY_RETRY_MS);
  }
  const retryAt = act<number | null>({ op: "held", origin, now: Date.now(), force: !!opts.force });
  if (retryAt !== null) {
    // 4220ax: its address is out of reach — the direct line may still carry it.
    // 6264p: first its address on the internet, if it has one.
    const other = await otherWays(url, init, authToken, force, plain);
    if (other) return other;
    throw new NestUnreachableError(origin, retryAt);
  }
  // 7285: the line stands and the address says nothing — the request does not wait for it.
  if (!(await addressCarries(url))) {
    log(act({ op: "unreachable", origin, now: Date.now() }));
    const other = await otherWays(url, init, authToken, force, plain);
    if (other) return other;
    throw new NestUnreachableError(origin, Date.now() + LINE_ONLY_RETRY_MS);
  }
  try {
    const res = await signedFetch(url, init, authToken, plain);
    noteAddressAnswer(origin);
    // 6587: no key known (its health did not answer, or named no key of ours),
    // or another Nest answers at this address (6775x):
    // nothing went — its internet address and its line may still carry it
    // (the line learns the key itself, `lineSeal2`).
    if (keyUnknown(res)) {
      return (await otherWays(url, init, authToken, force, plain, true)) ?? res;
    }
    // 6775x: no Nest answers at its address (any more) — the other ways first.
    if (res.status === 404 && notNestOrigins.has(origin)) {
      const other = await otherWays(url, init, authToken, force, plain, true);
      if (other) return other;
    }
    log(act({ op: "reachable", origin, now: Date.now() }));
    // 4220bb: any answer = the Nest runs — 5316: not one from something that is no Nest.
    if (!notNestOrigins.has(origin)) noteNestAnswer(url, Date.now(), "address");
    return res;
  } catch (err) {
    if (isUnreachableFailure(err, init.signal)) {
      log(act({ op: "unreachable", origin, now: Date.now() }));
      const other = await otherWays(url, init, authToken, force, plain);
      if (other) return other;
    }
    throw err;
  }
}

/** 7285: an address that answered within this time is asked without a look first. */
const ADDRESS_FRESH_MS = 20_000;
/** 7285: how long an address may stay silent while the line to the same Nest stands open. */
const ADDRESS_GRACE_MS = 1_500;
const addressAnsweredAt = new Map<string, number>();
const addressLooks = new Map<string, Promise<boolean>>();

function noteAddressAnswer(origin: string): void {
  addressAnsweredAt.set(origin, Date.now());
}

/**
 * 7285: is a request at this address worth its wait? Away from home the home
 * address answers nothing, and the network says so only after 15 to 20 s.
 * Every request waited that long, one after the other, while the line stood
 * open: a message in the Nest came 35 s after the app was opened. Now the open
 * health is asked first (one look for all callers); once it has been silent for
 * {@link ADDRESS_GRACE_MS} and the line is open, the answer is no. Without an
 * open line it waits as before. A late answer ends the backoff again.
 */
function addressCarries(url: string): Promise<boolean> {
  const origin = new URL(url).origin;
  if (!lineOpen || Date.now() - (addressAnsweredAt.get(origin) ?? 0) < ADDRESS_FRESH_MS) return Promise.resolve(true);
  const running = addressLooks.get(origin);
  if (running) return running;
  const look = new Promise<boolean>((resolve) => {
    const since = Date.now();
    const timer = setInterval(() => {
      if (Date.now() - since >= ADDRESS_GRACE_MS && lineOpen?.(url)) end(false);
    }, 100);
    let ended = false;
    const end = (carries: boolean) => {
      if (ended) return;
      ended = true;
      clearInterval(timer);
      addressLooks.delete(origin);
      resolve(carries);
    };
    fetch(`${origin}/nest/health`, { cache: "no-store", signal: AbortSignal.timeout(flowJson<{ healthMs: number }>("limits").healthMs) }).then(() => {
      noteAddressAnswer(origin);
      if (ended) log(act({ op: "reachable", origin, now: Date.now() }));
      end(true);
    }, () => end(false));
  });
  addressLooks.set(origin, look);
  return look;
}

/**
 * The ways to an own Nest whose address does not carry the request, in turn:
 * where it was found in the home network (6775), its internet address (6264p),
 * its line (4220ax). Not found at home yet: the look runs beside the request;
 * only when no other way carries it either, its answer is waited for.
 * `needKey` = an internet address that names no key of ours is no answer (6587).
 */
async function otherWays(
  url: string, init: RequestInit, authToken: string, force: boolean | undefined, plain: boolean, needKey = false,
): Promise<Response | null> {
  const viaHome = await overHome(url, init, authToken, plain, nestAtHome(url));
  if (viaHome) return viaHome;
  const look = lookForNestAtHome(url, !!force).catch(() => null);
  const viaNet = await overNet(url, init, authToken, force, plain);
  if (viaNet && !(needKey && keyUnknown(viaNet))) return viaNet;
  const viaLine = await overLineHanded(url, init, authToken, plain);
  if (viaLine) { noteNestAnswer(url, Date.now(), "line"); return viaLine; }
  if (init.signal?.aborted) return null;
  return overHome(url, init, authToken, plain, await look);
}

/**
 * 6775: the same request at the address the Nest was found under at home,
 * sealed to the key it was recognised by. null = not found, or that address
 * carries nothing (any more): it is given up and looked for again later.
 */
async function overHome(url: string, init: RequestInit, authToken: string, plain: boolean, home: NestAtHome | null): Promise<Response | null> {
  if (!home || init.signal?.aborted) return null;
  const u = new URL(url);
  try {
    const res = await signedFetch(`${home.origin}${u.pathname}${u.search}`, init, authToken, plain, { key: home.key, entry: u.origin });
    noteNestAnswer(url, Date.now(), "address");
    return res;
  } catch (err) {
    if (!(err instanceof NestSealedAnswerError) && !isUnreachableFailure(err, init.signal)) throw err;
    forgetNestAtHome(url);
    return null;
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
  // 6615: an address that only names a Nest by its id resolves nowhere — every
  // plain request there waited for the name lookup to fail (~5 s on Linux) and
  // the sealed one made up its 503; only the line reaches it, on every platform.
  if (lineOnlyAddress(url)) return true;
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
 * 6615 (card 10 10.66): the 6264i form `http://nest-<16 hex of its id>.local:<port>`
 * — a stand-in, or the last address a pairing stores when the Nest named no
 * other. It resolves nowhere by design; the Nest is reached over its line by
 * id (or its internet address). Nothing is ever fetched at it directly.
 */
export function lineOnlyAddress(url: string): boolean {
  try {
    return /^nest-[0-9a-f]{16}\.local$/i.test(new URL(url).hostname);
  } catch {
    return false;
  }
}

/**
 * 4220ax/6116bg: the way to a Nest over its direct werift line (Stage 1,
 * cover 4220), set by the byte transport, which holds the line: the envelope v2 over the line — the frame `{t:'nb2', sender, rid,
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

/** 7285: does the line to the Nest behind this URL (its home or its internet address) stand open right now? */
export type NestLineOpen = (url: string) => boolean;
let lineOpen: NestLineOpen | null = null;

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
async function overNet(url: string, init: RequestInit, authToken: string, force: boolean | undefined, plain: boolean): Promise<Response | null> {
  const net = netUrlFor(url);
  if (!net || addressBlockedHere(net)) return null;
  const origin = new URL(net).origin;
  if (act<number | null>({ op: "held", origin, now: Date.now(), force: !!force }) !== null) return null;
  if (!(await addressCarries(net))) {
    log(act({ op: "unreachable", origin, now: Date.now() }));
    return null;
  }
  try {
    const res = await signedFetch(net, init, authToken, plain);
    noteAddressAnswer(origin);
    log(act({ op: "reachable", origin, now: Date.now() }));
    if (!keyUnknown(res)) noteNestAnswer(url, Date.now(), "address");
    return res;
  } catch (err) {
    if (isUnreachableFailure(err, init.signal)) {
      log(act({ op: "unreachable", origin, now: Date.now() }));
      return null;
    }
    throw err;
  }
}

/**
 * The byte transport registers (or clears, `null`) the way over the line.
 * 6116co: only the envelope v2 (`nb2`) and the hand-over (`nr`) — the old
 * frame with the account token's envelope is gone.
 */
export function setNestLineRoute(sealedRoute: NestLineSealedRoute | null, rotateRoute: NestLineRotateRoute | null = null, open: NestLineOpen | null = null): void {
  lineSealedRoute = sealedRoute;
  lineOpen = sealedRoute ? open : null;
  lineRotateRoute = sealedRoute ? rotateRoute : null;
}

/** 6266a: which way the hand-over's call went — the next call of the same hand-over takes it again. */
export type NestRotateWay = "address" | "home" | "net" | "line";

/**
 * 6266a: one call of the secret hand-over (`GET`/`POST /nest/rotate`,
 * `nest-secret-handover.ts`). Until now it went only to the stored address:
 * a Nest reached only over its line (a hosted one, a home Nest while the
 * person is away, any http Nest under an https page) never got the new
 * secret and answered 401 until it was paired again. Now the same ways as
 * {@link nestFetch}: its address (not when this page cannot fetch it, or it
 * is in its backoff), where it was found at home (6775), its address on the
 * internet, its line. Unsigned and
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
  if ((!via || via === "address") && !addressBlockedHere(target) && (via === "address" || !addressIsAnothers(origin))
    && (via === "address" || act<number | null>({ op: "held", origin, now: Date.now(), force: false }) === null)) {
    try {
      return { res: await fetch(target, init()), way: "address" };
    } catch (err) {
      if (via) throw err;
      lastErr = err;
    }
  }
  const atHome = async (home: NestAtHome | null): Promise<{ res: Response; way: NestRotateWay } | null> => {
    if (!home) return null;
    try {
      return { res: await fetch(`${home.origin}/nest/rotate`, init()), way: "home" };
    } catch (err) {
      forgetNestAtHome(origin);
      if (via) throw err;
      lastErr = err;
      return null;
    }
  };
  const viaHome = !via || via === "home" ? await atHome(nestAtHome(origin)) : null;
  if (viaHome) return viaHome;
  const look = via ? null : lookForNestAtHome(origin).catch(() => null);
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
  const late = look ? await atHome(await look) : null;
  if (late) return late;
  throw lastErr;
}

/**
 * 4220ba: is there a way over the line at all? An address in its backoff
 * (`nestUnreachable`) is then still worth a call: `nestFetch` goes over the
 * line, and answers at once when that is not open either.
 */
export function nestHasLineRoute(): boolean {
  return lineSealedRoute !== null;
}

/**
 * The same request over the line, sealed like the direct one (the frame
 * `nb2`, Nest 1.82+). 6116co: only to a Nest whose v2 key this device knows
 * — the old frame `nb` with the account token's envelope is gone (Nest 1.96
 * runs only `nb2`); without the key the line carries nothing (null). No
 * health is asked first: it would need the very address that is out of reach.
 */
async function overLine(url: string, init: RequestInit, authToken: string, plain: boolean): Promise<Response | null> {
  if (!lineSealedRoute) return null;
  const origin = new URL(url).origin;
  const nest2 = seal2For(origin) ?? await lineSeal2(origin);
  if (!nest2) return null;
  try {
    const { sealed, answerKey, id } = await sealRequest(nest2, url, init, authToken, plain);
    const r = await lineSealedRoute(url, sealed);
    if (!r) return null;
    // A door that does not open it (a new install at the address): its key is forgotten.
    if (r.status === 401) forgetSeal2(origin);
    if (r.status !== 200) return new Response(r.body.length ? (r.body as BlobPart) : null, { status: r.status });
    const opened = await openV2Answer(answerKey, r.body);
    if (!opened) throw new NestSealedAnswerError();
    return answerResponse(opened, id);
  } catch (err) {
    if (err instanceof NestSealedAnswerError) throw err;
    return null;
  }
}

/**
 * 6587: the v2 key of a Nest this page reaches only over its line (an http
 * home Nest under an https page, an address out of reach). Its open health
 * needs the address, so the key was never learned there, and without the key
 * the line carries nothing (6116co, the old frame is gone). The line's own
 * hand-over door names it: `GET /nest/rotate` over the frame `nr` (Nest 1.94+,
 * which also takes plain bodies inside the envelope) answers the Nest's device
 * id and identity key. It goes through the same two checks as the health
 * (`askSeal2`), with a wait of its own. null = no line, no answer, or not ours.
 */
async function lineSeal2(origin: string): Promise<Seal2Key | null> {
  const rotate = lineRotateRoute;
  if (!rotate) return null;
  return askSeal2(origin, async () => {
    const r = await rotate(`${origin}/nest/rotate`, "GET", null, flowJson<{ healthMs: number }>("limits").healthMs);
    if (!r || r.status !== 200) return null;
    const b = JSON.parse(new TextDecoder().decode(r.body)) as { deviceId?: unknown; publicKeyJwk?: { x?: unknown; y?: unknown } } | null;
    if (!b || typeof b.deviceId !== "string" || typeof b.publicKeyJwk?.x !== "string" || typeof b.publicKeyJwk?.y !== "string") return null;
    return { seal2: { deviceId: b.deviceId, x: b.publicKeyJwk.x, y: b.publicKeyJwk.y, plain: 1 } };
   }, undefined, "line");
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
 * 6116co: one request inside the envelope v2, sealed to the Nest's own key
 * (`sealV2`, nest-seal2.ts). `plain` marks a route that once had the byte-key
 * layer (`plain: 1`, the Nest takes its body and gives its answer plain).
 */
async function sealRequest(nest2: Seal2Key, url: string, init: RequestInit, authToken: string, plain: boolean): Promise<{ sealed: Uint8Array; answerKey: CryptoKey; id: string }> {
  const { head, id } = await envelopeHead(url, init, authToken);
  const v2 = await sealV2(nest2, plain ? { v: 2, plain: 1, ...head } : { v: 2, ...head }, await bodyBytes(init.body));
  return { sealed: v2.sealed, answerKey: v2.answerKey, id };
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
 *
 * 6116co: only the envelope v2, to the key the own Nest named on its open
 * health (`askSeal2`, both checks). The envelope v1 under the account token
 * is gone (Nest 1.96 opens none, rule draft 831). Without a known key the
 * request does not go: 503 with `x-nest-seal2: unknown` (the health is asked
 * again after its wait). A door that does not open it answers 401 — the key
 * is forgotten, so the next request asks the health again.
 */
async function sealedFetch(url: string, init: RequestInit, authToken: string, plain: boolean, home?: HomeTarget): Promise<Response> {
  const u = new URL(url);
  const healthMs = () => flowJson<{ healthMs: number }>("limits").healthMs;
  const nest2 = home?.key ?? await askSeal2(u.origin, async () => {
    const h = await fetch(`${u.origin}/nest/health`, { signal: AbortSignal.timeout(healthMs()) });
    return h.ok ? h.json().catch(() => null) : null;
  }, async (placeId) => {
    // 6116ap/6116cv: a guest's place answers its own open health, asked by its device id.
    const h = await fetch(`${u.origin}/nest/health?place=${encodeURIComponent(placeId)}`, { signal: AbortSignal.timeout(healthMs()) });
    return h.ok ? h.json().catch(() => null) : null;
  });
  const noKeyHere = () => new Response(null, { status: 503, headers: { "x-nest-seal2": "unknown" } });
  if (!nest2) return noKeyHere();
  // 6775x: another Nest answers at the stored address — nothing goes there.
  if (!home && addressIsAnothers(u.origin) && await anotherNestAnswers(u.origin, nest2.deviceId)) return noKeyHere();
  const { sealed, answerKey, id } = await sealRequest(nest2, url, init, authToken, plain);
  const res = await fetch(`${u.origin}/nest/sealed`, {
    method: "POST",
    headers: { "Content-Type": "application/octet-stream" },
    body: sealed as BlobPart as BodyInit,
    signal: init.signal,
  });
  // 6775: a door that does not open what was sealed to our Nest, or none at all:
  // another device has this address now.
  if (home && (res.status === 401 || res.status === 404)) throw new NestSealedAnswerError();
  if (res.status === 401) {
    // 6775x: refused by another Nest under the same name: our Nest's key still
    // holds for the other ways (the line may ask for it only every 10 minutes).
    if (await anotherNestAnswers(u.origin, nest2.deviceId)) return noKeyHere();
    forgetSeal2(u.origin);
  }
  noteSealedDoor(u.origin, res.status);
  if (res.status !== 200) return res;
  const opened = await openV2Answer(answerKey, new Uint8Array(await res.arrayBuffer()));
  if (!opened) throw new NestSealedAnswerError();
  return answerResponse(opened, id);
}

/** 6116co: the answer {@link sealedFetch} makes up when no key is known, or another Nest has the address (6775x) — nothing from the Nest itself. */
function keyUnknown(res: Response): boolean {
  return res.status === 503 && res.headers.get("x-nest-seal2") === "unknown";
}

/**
 * 6615: is this answer the one {@link nestFetch} made up because no key of the
 * Nest is known (nothing was sent), not one the Nest gave? A caller logging a
 * status says so instead of „the Nest answered 503".
 */
export function nestKeyUnknown(res: Response): boolean {
  return keyUnknown(res);
}

/** The inner request's head (same for the address and the line): id, method, path, headers with the signature `X-Nest-Sig2`. */
async function envelopeHead(url: string, init: RequestInit, authToken: string): Promise<{ head: { id: string; method: string; path: string; headers: Record<string, string> }; id: string }> {
  const u = new URL(url);
  const headers: Record<string, string> = {};
  new Headers(init.headers as HeadersInit | undefined).forEach((v, k) => { headers[k] = v; });
  const method = (init.method ?? "GET").toUpperCase();
  const sig2 = await nestSignature2(authToken, method, url);
  if (sig2) headers["x-nest-sig2"] = sig2;
  const id = Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, "0")).join("");
  return { head: { id, method, path: `${u.pathname}${u.search}`, headers }, id };
}

/** An opened answer as the `Response` of the inner request. */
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

/** 6775: a request at the address a Nest was found under at home — its checked key, and the origin of its entry. */
type HomeTarget = { key: Seal2Key; entry: string };

async function signedFetch(url: string, init: RequestInit, authToken: string, plain: boolean, home?: HomeTarget): Promise<Response> {
  // 5124: every request is signed — the clear token never leaves this device.
  // 6775: a Nest found at home has just answered its health; nothing about that address is kept.
  const { healthDown } = home ? { healthDown: false } : await probeSigns(url);
  // 4308/5130/6116co: every request goes inside the envelope v2.
  const once = () => sealedFetch(url, init, authToken, plain, home);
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
      if (await handOverAfterUnauthorized(home?.entry ?? new URL(url).origin)) return once();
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
