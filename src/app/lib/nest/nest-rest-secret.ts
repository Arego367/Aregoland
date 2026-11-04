/**
 * The rest secret R of one Nest (4307p; card 10 „Nest — content sealed at
 * rest", format `core/src/formats/nest_rest.rs`).
 *
 * WHY NOT THE ACCOUNT SECRET. The account secret rotates whenever a device is
 * removed (`account-secret-rotation.ts`, 685). Keys from it would leave every
 * object sealed before the rotation shut for good. So each Nest has its own
 * R: 32 random bytes, made once by the first account device that meets the
 * Nest, never changed. The sealed objects' keys come from R.
 *
 * WHERE R LIES. On the Nest only wrapped under keys from the account secret
 * (`GET /nest/rest-wraps`, `POST /nest/rest-wrap`, `byte-server.js`) — one
 * wrap per account secret, none ever deleted; the Nest opens none. On this
 * device in its own key (`aregoland_nest_rest_secrets`, stays here).
 *
 * HOW A DEVICE FINDS R (`nestRestKeysFor`):
 *  1. the wrap of its current account secret opens → R;
 *  2. else the wrap of the secret before (the rotation's read grace,
 *     `getPrevAccountSecret`) → R, and it adds the wrap of the current one;
 *  3. else R it cached itself → it adds the wrap of the current secret — the
 *     way a rotation carries R over: the device that rotated knows R;
 *  4. no wrap on the Nest at all → it makes R and lays the first wrap
 *     (`create`: taken only while none lies there, so two devices meeting a
 *     fresh Nest at once agree on one R);
 *  5. wraps lie there, none opens, nothing cached → no R: this device waits
 *     (nothing up, nothing read) until a device that knows R re-wraps it.
 *     It never makes a second R beside one that lies there.
 * A device that joins later opens R by 1. A cached R is checked against the
 * Nest's sealed objects before it is wrapped again (3): an R that opens none
 * of them is not this Nest's.
 */

import { localKey, readLocal, writeLocal } from "@/app/lib/local-store";
import { nestFetch } from "@/app/lib/nest/nest-auth";
import { sealPiece, openPiece } from "@/app/lib/nest/nest-byte-crypto";
import { logDiag } from "@/app/lib/diagnostics";
import {
  nestRestKeys, nestRestNewSecret, nestRestWrap, nestRestWrapKid, nestRestUnwrap, nestRestOpenMeta,
  type NestRestKeys,
} from "@/app/lib/nest/nest-rest-crypto";

const CACHE_KEY = localKey("aregoland_nest_rest_secrets", {
  stays: "secret",
  why: "Der Ruheschlüssel jedes eigenen Nests, mit dem dieses Gerät Dateien dort verschließt — bleibt hier; auf dem Nest liegt er nur in Hüllen unter dem Konto-Geheimnis, damit ein Wechsel des Konto-Geheimnisses nichts unlesbar macht.",
});

const FETCH_TIMEOUT_MS = 15_000;
/** How long a found R holds before the Nest's wraps are read again. */
const MEMO_MS = 10 * 60_000;

interface Wrap { kid: string; wrapped: string }
interface Mat { key: Uint8Array; authToken: string }

const memo = new Map<string, { keys: NestRestKeys; at: number }>();
const running = new Map<string, Promise<NestRestKeys | null>>();

function cache(): Record<string, string> {
  try {
    const v = JSON.parse(readLocal(CACHE_KEY) || "{}") as unknown;
    return v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, string> : {};
  } catch {
    return {};
  }
}

function remember(origin: string, r: string): void {
  const all = cache();
  if (all[origin] === r) return;
  all[origin] = r;
  writeLocal(CACHE_KEY, JSON.stringify(all));
}

const base = (url: string) => url.replace(/\/+$/, "");

async function readWraps(url: string, mat: Mat): Promise<Wrap[] | null> {
  try {
    const res = await nestFetch(`${base(url)}/nest/rest-wraps`, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) }, mat.authToken);
    if (!res.ok) return null;
    const plain = await openPiece(mat.key, new Uint8Array(await res.arrayBuffer()));
    if (!plain) return null;
    const body = JSON.parse(new TextDecoder().decode(plain)) as { wraps?: unknown };
    if (!Array.isArray(body.wraps)) return null;
    return (body.wraps as Partial<Wrap>[]).filter((w): w is Wrap => !!w && typeof w.kid === "string" && typeof w.wrapped === "string");
  } catch {
    return null;
  }
}

/** Lays one wrap: "ok", "exists" (create met a wrap), or null (not reachable / refused). */
async function postWrap(url: string, mat: Mat, w: Wrap, create: boolean): Promise<"ok" | "exists" | null> {
  try {
    const body = await sealPiece(mat.key, new TextEncoder().encode(JSON.stringify({ ...w, create })));
    const res = await nestFetch(`${base(url)}/nest/rest-wrap`, {
      method: "POST",
      headers: { "Content-Type": "application/octet-stream" },
      body: body as BodyInit,
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    }, mat.authToken);
    if (res.ok) return "ok";
    if (res.status === 409) {
      const b = await res.json().catch(() => null) as { error?: unknown } | null;
      if (b?.error === "exists") return "exists";
    }
    return null;
  } catch {
    return null;
  }
}

/** Does R open the sealed objects the Nest lists (or does it list none)? */
async function opensThisNest(url: string, mat: Mat, keys: NestRestKeys): Promise<boolean> {
  try {
    const res = await nestFetch(`${base(url)}/nest/objects`, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) }, mat.authToken);
    if (!res.ok) return false;
    const plain = await openPiece(mat.key, new Uint8Array(await res.arrayBuffer()));
    if (!plain) return false;
    const body = JSON.parse(new TextDecoder().decode(plain)) as { objects?: unknown };
    const sealed = (Array.isArray(body.objects) ? body.objects as Record<string, unknown>[] : [])
      .filter((o) => o && typeof o.addr === "string" && typeof o.meta === "string" && o.meta);
    if (sealed.length === 0) return true;
    for (const o of sealed.slice(0, 5)) {
      if ((await nestRestOpenMeta(keys, o.meta as string)) !== null) return true;
    }
    return false;
  } catch {
    return false;
  }
}

async function find(url: string, mat: Mat, secret: string, prev: string | null, origin: string, kid: string): Promise<NestRestKeys | null> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const wraps = await readWraps(url, mat);
    if (!wraps) return null; // not reachable now — the caller tries again later
    let r: string | null = null;
    let fromWrap = false;
    // 1. the wrap of the current secret
    for (const w of wraps) {
      if (w.kid !== kid) continue;
      r = await nestRestUnwrap(secret, w.kid, w.wrapped);
      if (r) { fromWrap = true; break; }
    }
    // 2. the wrap of the secret before (read grace of the rotation)
    if (!r && prev) {
      const prevKid = await nestRestWrapKid(prev);
      for (const w of wraps) {
        if (w.kid !== prevKid) continue;
        r = await nestRestUnwrap(prev, w.kid, w.wrapped);
        if (r) { fromWrap = true; break; }
      }
    }
    const hasCurrent = wraps.some((w) => w.kid === kid) && fromWrap;
    // 3. what this device cached
    if (!r) {
      const cached = cache()[origin] ?? null;
      if (cached && /^[0-9a-f]{64}$/.test(cached)) {
        const keys = await nestRestKeys(cached);
        if (wraps.length > 0 && !(await opensThisNest(url, mat, keys))) {
          logDiag("sync", "nest rest secret", "state=cached-mismatch");
          return null;
        }
        r = cached;
      }
    }
    // 4. a fresh Nest: this device makes R
    if (!r && wraps.length === 0) {
      const fresh = await nestRestNewSecret();
      const out = await postWrap(url, mat, await nestRestWrap(secret, fresh), true);
      if (out === "exists") continue; // another device was first — read its wrap
      if (out !== "ok") return null;
      remember(origin, fresh);
      logDiag("sync", "nest rest secret", "state=created");
      return nestRestKeys(fresh);
    }
    // 5. wraps lie there, none opens, nothing cached: wait for a device that knows R
    if (!r) {
      logDiag("sync", "nest rest secret", `state=waiting wraps=${wraps.length}`);
      return null;
    }
    if (!hasCurrent) {
      const out = await postWrap(url, mat, await nestRestWrap(secret, r), wraps.length === 0);
      if (out === "exists") continue;
      if (out === "ok") logDiag("sync", "nest rest secret", `state=rewrapped from=${fromWrap ? "prev" : "cache"}`);
      // A failed re-wrap does not stop this device: it knows R; it tries again next time.
    }
    remember(origin, r);
    return nestRestKeys(r);
  }
  return null;
}

/**
 * The at-rest keys of the Nest at `url` for this device, or null while they
 * cannot be had (Nest not reachable, or R lies there only under an account
 * secret this device does not know yet). Never throws.
 */
export async function nestRestKeysFor(url: string, mat: Mat, secret: string, prev: string | null = null): Promise<NestRestKeys | null> {
  let origin: string;
  try { origin = new URL(url).origin; } catch { return null; }
  const kid = await nestRestWrapKid(secret);
  const slot = `${origin}\n${kid}`;
  const hit = memo.get(slot);
  if (hit && Date.now() - hit.at < MEMO_MS) return hit.keys;
  const run = running.get(slot);
  if (run) return run;
  const p = find(url, mat, secret, prev, origin, kid)
    .catch(() => null)
    .then((keys) => {
      if (keys) memo.set(slot, { keys, at: Date.now() });
      return keys;
    })
    .finally(() => running.delete(slot));
  running.set(slot, p);
  return p;
}

/** Tests only: forget what this process found. */
export function resetNestRestSecretMemo(): void {
  memo.clear();
  running.clear();
}
