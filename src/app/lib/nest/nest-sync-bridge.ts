/**
 * Nest-Sync-Brücke (Aufgabe 717, Welle D) — das Nest als Daten-Drehscheibe.
 *
 * Verbindet den gemeinsamen Daten-Verteiler (sync-engine.ts) mit dem
 * Abgleich-Speicher des immer-an Nest-Geräts (daemon/nest/sync-store.js):
 *
 *  - PUSH: Jede lokale Änderung geht SOFORT zusätzlich per HTTP DIREKT ans
 *    gekoppelte Nest (Adresse aus `aregoland_nest_endpoints`, gleicher Weg wie
 *    die Foto-Bytes — kein Aregoland-Server im Pfad, eiserne Regel erfüllt).
 *    Als Warteschlange dient die Änderungs-Historie der Engine selbst: die
 *    Brücke merkt sich pro Endpunkt „bis Sequenz X gepusht" und schickt beim
 *    Flush `exportChangesSince(X)` — kommt das Nest zeitweise nicht ran, holt
 *    der nächste Flush automatisch alles nach (Voll-Stand-Fallback inklusive).
 *  - PULL: Bei Start/Vordergrund/Online + im Heiltakt fragt die Brücke „was kam
 *    seit Sequenz Y?" beim Nest ab und speist das Delta über `injectEvent` in
 *    dieselbe Merge-Pipeline wie den P2P-Empfang (LWW + Lösch-Notizen zentral).
 *    So holen sich alle anderen Geräte den Stand von der Drehscheibe — auch
 *    wenn sie sich nie gleichzeitig mit dem Ursprungs-Gerät treffen.
 *
 * Krypto: dasselbe HKDF-Material wie der Byte-Transport (Konto-Geheimnis, 662)
 * — je Anfrage unterschrieben (`nest-auth.ts`, 2916f), Bodies AES-GCM (iv||ct+tag). Das Nest ist ein
 * vertrautes Konto-Gerät und entschlüsselt selbst; Nutzer-DATEN verlassen es
 * nie im Klartext.
 *
 * 4354e: also in the browser. A browser page cannot fetch the Nest's address
 * at home (mixed content); `nestFetch` then takes only the direct werift line
 * of the byte transport, so a person whose only devices are browsers still
 * hands the pot — and the waiting orders in it — to the Nest. Like the
 * transport it starts there only once a Nest is entered
 * (`waitForNestInBrowser`). Ohne gekoppeltes Nest passiert nichts — das
 * Geräte-Mesh trägt wie bisher allein.
 * Nest-gedrückte Töpfe (`only-this`) bleiben draußen (Filter in der Engine).
 */

import { loadIdentity, getEudiHash } from "@/app/auth/identity";
import { getAccountSecret, getPrevAccountSecret } from "@/app/auth/account-secret";
// 4307j: entries sealed for the Nest with its rest secret (never the account secret).
import { nestRestKeysFor } from "@/app/lib/nest/nest-rest-secret";
import { sealSyncChange, openSyncChange, isSealedSyncItem, fillerChanges, FILLER_POT } from "@/app/lib/nest/nest-sync-seal";
import type { NestRestKeys } from "@/app/lib/nest/nest-rest-crypto";
import { getDeviceSync, type DeviceSyncEvent, type SyncStateEvent } from "@/app/lib/device-sync";
import { exportChangesSince, newerOwnCopies, type NestChangeEntry } from "@/app/lib/sync-engine";
import { deriveNestByteMaterial, type NestByteMaterial } from "@/app/lib/nest/nest-byte-crypto";
import { BYTE_MESH_PEER_UP_EVENT, getNestByteTransport, waitForNestInBrowser, type NestDeviceEndpoint } from "@/app/lib/nest/nest-byte-transport";
import type { TombstoneBundle } from "@/app/lib/device-sync-tombstones";
import { logDiag, shortId as diagShortId } from "@/app/lib/diagnostics";
import { diagErrorText } from "@/app/lib/diag-error";
import { nestFetch, nestUnreachable, nestHasLineRoute } from "@/app/lib/nest/nest-auth";
import { readLocal, writeLocal, type LocalKey, localKey } from "@/app/lib/local-store";
import { takeNestMail, dropOwnCardIfNoNest } from "@/app/lib/nest/nest-mail-take";
import { noteNestMailRound, noteNestMailCard } from "@/app/lib/nest/nest-mail-state";
import { getOwnNestCard } from "@/app/lib/nest/nest-card";
import { noteNestWakeTake } from "@/app/lib/wake-marks";
import { checkNestAttention, settleNestWake } from "@/app/lib/nest/nest-attention-notice";

/** Pro Endpunkt: bis zu welcher LOKALEN Engine-Sequenz wurde gepusht. */
const PUSHED_KEY = localKey("aregoland_nest_sync_pushed", {
  stays: "transport",
  why: "Zeiger je Nest-Endpunkt: bis wohin schon geschoben wurde.",
});
/** Pro Endpunkt: bis zu welcher NEST-Sequenz wurde gezogen. */
const PULLED_KEY = localKey("aregoland_nest_sync_pulled", {
  stays: "transport",
  why: "Zeiger je Nest-Endpunkt: bis wohin schon geholt wurde.",
});

/**
 * 2949f (M6): per marker key, the store the markers were written against (the
 * Nest names it in every pull answer). A different name = a different store at
 * that Nest — both markers start over.
 */
const STORE_IDS_KEY = localKey("aregoland_nest_sync_store_ids", {
  stays: "transport",
  why: "Welchen Abgleich-Speicher eines Nests die Zeiger dieses Geräts meinen — ein neu aufgesetztes Nest fängt von vorn an.",
});
/**
 * 4307j: per Nest, whether this device resealed the plain rows it held from
 * before (and the Nest dropped them). 5128: a Nest named here gets no reseal
 * again — its plain rows are never taken any more.
 */
const RESEALED_KEY = localKey("aregoland_nest_sync_resealed", {
  stays: "transport",
  why: "Ob dieses Gerät die offenen Abgleich-Einträge eines Nests von früher schon verschlossen neu abgelegt hat.",
});

/**
 * 5128b: per Nest, whether this device's rebind pass ran — every entry sealed
 * before op and stamp were bound pushed again bound. From then on this device
 * opens no entry of the old form from that Nest.
 */
const REBOUND_KEY = localKey("aregoland_nest_sync_rebound", {
  stays: "transport",
  why: "Ob dieses Gerät die Abgleich-Einträge eines Nests in der älteren verschlossenen Form schon neu gebunden abgelegt hat.",
});

/** 2949f: so many follow-up pages in one pull at most (the heal tick goes on). */
const PULL_PAGES_PER_RUN = 20;

/** Sammel-Fenster nach einer lokalen Änderung, bevor gepusht wird. */
const PUSH_DEBOUNCE_MS = 2_000;
/** Gemächlicher Heiltakt (Push-Nachholer + Pull) — das Nest ist immer da. */
const HEAL_INTERVAL_MS = 60_000;
/**
 * 4386: how long a Nest that refused this device (401) is left alone. #180,
 * #187 and #196 showed a push and a pull refused every minute for days — the
 * quiet hand-over in `nestFetch` already ran (or cannot run without a touch),
 * so asking again each minute changes nothing. A new account secret on this
 * device ends the pause at once (the hand-over may have reached the Nest).
 */
const REFUSED_PAUSE_MS = 10 * 60_000;

function loadMarker(key: string): Record<string, number> {
  try {
    const parsed = JSON.parse(readLocal(key) ?? "{}");
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

/**
 * 2949f (M6): the markers belong to ONE Nest, not to an address. A Nest set up
 * anew at the same address has a new identity (and an empty store); under the
 * address alone this device would go on claiming a history that Nest never got.
 * Without a bound device id (settings card never opened) the address stays the
 * key — the counter check in `pullFrom` still catches the plain reset.
 */
function markerKey(ep: NestDeviceEndpoint): string {
  return ep.deviceId ? `${ep.url}#${ep.deviceId}` : ep.url;
}

function saveMarker(key: LocalKey, map: Record<string, number>): void {
  writeLocal(key, JSON.stringify(map));
}

/** Exported as a test seam (4307j: `tests/nest-sync-at-rest.smoke.mjs` drives one against a real Nest). */
export class NestSyncBridge {
  private material: NestByteMaterial | null = null;
  /** The secret {@link material} comes from — a rotation re-derives (2949f). */
  private materialSecret: string | null = null;
  private stopped = true;
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  private healTimer: ReturnType<typeof setInterval> | null = null;
  private offBroadcast: (() => void) | null = null;
  private busy = false;
  /** 4386: per marker key, when the Nest last refused this device and with which secret. */
  private readonly refused = new Map<string, { at: number; secret: string | null }>();
  /** 5706: per marker key, the Nests that said this account's place is a child's place (rows in its form). */
  private readonly childPlace = new Set<string>();
  private readonly onLifecycle = () => {
    if (typeof document !== "undefined" && document.visibilityState !== "visible") return;
    void this.syncNow();
  };

  /**
   * 6380: a line came (back) up — a Nest's after a silent line was renewed
   * (nest-byte-transport `checkLineSilence`) or after any drop. What waited on
   * the dead line is taken now, not at the next minute round.
   */
  private readonly onLineUp = () => { void this.takeMailNow(); };

  private starting: Promise<void> | null = null;

  /**
   * 2949f: started twice at app start (`BackgroundPiece.tsx`, after the device
   * sync and in the init chain). Both calls passed `stopped` before the await
   * below and each subscribed and armed its own heal timer — one for good.
   * The second call now waits for the first, like the byte transport.
   */
  async start(): Promise<void> {
    if (!this.stopped) return;
    if (!this.starting) this.starting = this.doStart().finally(() => { this.starting = null; });
    return this.starting;
  }

  private async doStart(): Promise<void> {
    if (!this.stopped) return;
    // 4354e: the browser too — it reaches its Nest over the direct line (`nestFetch`).
    const eudi = getEudiHash();
    const secret = getAccountSecret();
    if (!eudi || !secret || !loadIdentity()) return; // ohne Konto-Verbund kein Nest
    this.material = await deriveNestByteMaterial(eudi, secret);
    this.materialSecret = secret;
    this.stopped = false;

    // Jede lokale Änderung (sync_change auf dem Verteiler) → gebündelt pushen.
    this.offBroadcast = getDeviceSync().onBroadcast((event: DeviceSyncEvent) => {
      if (event.type !== "sync_change") return;
      this.scheduleFlush();
    });

    window.addEventListener("visibilitychange", this.onLifecycle);
    window.addEventListener("focus", this.onLifecycle);
    window.addEventListener("online", this.onLifecycle);
    window.addEventListener(BYTE_MESH_PEER_UP_EVENT, this.onLineUp);
    this.healTimer = setInterval(() => { void this.syncNow(); }, HEAL_INTERVAL_MS);

    void this.syncNow();
  }

  stop(): void {
    this.stopped = true;
    this.offBroadcast?.();
    this.offBroadcast = null;
    if (this.debounceTimer) { clearTimeout(this.debounceTimer); this.debounceTimer = null; }
    if (this.healTimer) { clearInterval(this.healTimer); this.healTimer = null; }
    window.removeEventListener("visibilitychange", this.onLifecycle);
    window.removeEventListener("focus", this.onLifecycle);
    window.removeEventListener("online", this.onLifecycle);
    window.removeEventListener(BYTE_MESH_PEER_UP_EVENT, this.onLineUp);
  }

  private scheduleFlush(): void {
    if (this.stopped || this.debounceTimer) return;
    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = null;
      void this.pushAll();
    }, PUSH_DEBOUNCE_MS);
  }

  /**
   * 2949f: Re-derive when the account secret changed since start. The bridge
   * derived once and kept the old token after a rotation — every push and pull
   * then got 401 until the next app start, even after the Nest took the new
   * secret (`nest-secret-handover.ts`).
   */
  private async refreshMaterial(): Promise<void> {
    const secret = getAccountSecret();
    const eudi = getEudiHash();
    if (!secret || !eudi || secret === this.materialSecret) return;
    this.material = await deriveNestByteMaterial(eudi, secret);
    this.materialSecret = secret;
  }

  /** Push + Pull gegen alle konfigurierten Nest-Endpunkte (überlappungsfrei). */
  private async syncNow(): Promise<void> {
    if (this.stopped) return;
    // 7285: opened while a take from a wake-up still hangs — its mail is asked for again right after.
    if (this.busy) { this.mailAgain = true; return; }
    this.busy = true;
    try {
      await this.refreshMaterial();
      // 4220ba/7285: before anything else what contacts handed to the Nest while I was away (Regel 228).
      await this.takeMailAll();
      // 5561: in front of the round, whether a Nest newly needs the person
      // („Braucht deine Aufmerksamkeit" as a notification) — no wake-up of its own.
      // 6590: a Nest in its refusal pause is not asked, but its mail state still counts.
      await checkNestAttention(this.endpoints(), (ep) => this.isRefused(ep)).catch(() => { /* next round */ });
      await this.pushAll();
      await this.pullAll();
    } finally {
      this.busy = false;
    }
    if (this.mailAgain) { this.mailAgain = false; void this.takeMailNow(); }
  }

  /**
   * 4892d: a wake-up says a contact has something for me — and when my Nest
   * holds it, it is there whether the sender is still awake or not. Take it
   * now, in the short window the wake-up keeps the app running (Android thaw,
   * iPhone background fetch), instead of only at the next start/foreground/
   * heal round. Taking files it, and filing sends this device's receipt.
   * A round already running takes mail first; then this one waits its turn.
   */
  async takeMailNow(): Promise<void> {
    if (this.stopped) return;
    if (this.busy) { this.mailAgain = true; return; }
    this.busy = true;
    try {
      await this.refreshMaterial();
      await this.takeMailAll();
    } finally {
      this.busy = false;
    }
    // 6380: a wake-up or a line that came up while this take ran — once more.
    if (this.mailAgain) { this.mailAgain = false; void this.takeMailNow(); }
  }

  /**
   * 5562: the Nest woke this device (wake kind `nest`) — ask the Nests at once
   * whether „Braucht deine Aufmerksamkeit" stands, outside the minute round.
   */
  async attentionNow(): Promise<void> {
    if (this.stopped) return;
    await settleNestWake(this.endpoints().filter((ep) => !this.isRefused(ep)));
  }

  /** 4892d: a wake-up came while a round was past its mail step — take once more after it. */
  private mailAgain = false;

  private endpoints(): NestDeviceEndpoint[] {
    return getNestByteTransport().getEndpoints();
  }

  /** 4386: is this Nest in its pause after a refusal? */
  private isRefused(ep: NestDeviceEndpoint): boolean {
    const r = this.refused.get(markerKey(ep));
    if (!r) return false;
    if (r.secret !== this.materialSecret || Date.now() - r.at >= REFUSED_PAUSE_MS) {
      this.refused.delete(markerKey(ep));
      return false;
    }
    return true;
  }

  /** 4386: note an answer; a 401 starts the pause (one line), anything ok ends it. */
  private noteAnswer(ep: NestDeviceEndpoint, status: number): void {
    const key = markerKey(ep);
    if (status === 401) {
      if (!this.refused.has(key)) logDiag("sync", "nest refuses this device", `pause=${REFUSED_PAUSE_MS / 60_000}min`);
      this.refused.set(key, { at: Date.now(), secret: this.materialSecret });
    } else if (status >= 200 && status < 300) {
      this.refused.delete(key);
    }
  }

  // ── 4220ba: the Nest mailbox — take what contacts handed in ─────────────────

  private async takeMailAll(): Promise<void> {
    if (this.stopped || !this.material) return;
    const eps = this.endpoints();
    // 6632: a Nest that left the account by another way than its own page may
    // still have its address here — it is no Nest of mine for the card.
    const t = getNestByteTransport();
    const known = eps.filter((e) => e.guest || t.nestInAccount(e.deviceId)).map((e) => e.deviceId).filter((id): id is string => !!id);
    await dropOwnCardIfNoNest(known).catch(() => { /* next round */ });
    for (const ep of eps) {
      // 4564c: a Nest in its pause after a refusal is left alone here too — the
      // mail list got the same 401 every minute (#198 „nest mail list 401/429").
      // 6590: what the owner sees (row „Post", box reason) — own Nests only.
      const own = !ep.guest ? ep.deviceId ?? null : null;
      if (this.isRefused(ep)) { noteNestMailRound(own, "refused"); continue; }
      // 3361: an address in its backoff waits it out — 4220ba: unless the line can carry it.
      if (nestUnreachable(ep.url) && !nestHasLineRoute()) { noteNestMailRound(own, "off"); continue; }
      let listed: number | null = null;
      // 5145: with the Nest's at-rest keys — the mail key lies under them.
      // 6590: a round that breaks names itself once (and its way back) — before,
      // a Nest that never took mail left no line at all.
      const key = markerKey(ep);
      await takeNestMail(ep, this.material, known, () => this.restKeys(ep), (status) => { listed = status; }).then(() => {
        if (this.mailBroken.delete(key)) logDiag("sync", "nest mail round back", `peer=${ep.deviceId ? diagShortId(ep.deviceId) : "unbound"}`);
        // No list asked (no sink yet, a Nest without mailbox in its hour): nothing learned.
        if (listed === null) return;
        if (listed === 401) { noteNestMailRound(own, "refused"); return; }
        if ((listed >= 200 && listed < 300) || listed === 404) {
          noteNestMailRound(own, "ok");
          // The card is signed in this round (keepOwnCard) — none at all = my contacts know no Nest of mine.
          noteNestMailCard(own, !getOwnNestCard());
        } else {
          noteNestMailRound(own, "off");
        }
      }, (err) => {
        noteNestMailRound(own, "off");
        const why = diagErrorText(err, 80);
        if (this.mailBroken.get(key) === why) return;
        this.mailBroken.set(key, why);
        logDiag("sync", "nest mail round failed", `peer=${ep.deviceId ? diagShortId(ep.deviceId) : "unbound"} ${why}`);
      });
    }
  }

  /** 6590: the Nests whose last mail round broke, with why (logged once per change). */
  private mailBroken = new Map<string, string>();

  // ── PUSH: lokale Änderungen ans Nest ─────────────────────────────────────────

  private async pushAll(): Promise<void> {
    if (this.stopped || !this.material) return;
    await this.refreshMaterial();
    for (const ep of this.endpoints()) {
      // 3361: an address in its backoff waits it out — 4220ba: unless the line can carry it.
      if (nestUnreachable(ep.url) && !nestHasLineRoute()) continue;
      if (this.isRefused(ep)) continue;
      await this.pushTo(ep).catch(() => { /* nächster Flush/Heiltakt versucht erneut */ });
    }
  }

  private async pushTo(ep: NestDeviceEndpoint): Promise<void> {
    if (!this.material) return;
    const pushed = loadMarker(PUSHED_KEY);
    const since = Number.isFinite(pushed[markerKey(ep)]) ? pushed[markerKey(ep)] : null;
    const { maxSeq, changes } = exportChangesSince(since);
    if (!changes.length) {
      if (since !== maxSeq) { pushed[markerKey(ep)] = maxSeq; saveMarker(PUSHED_KEY, pushed); }
      return;
    }
    const authToken = this.material.authToken;
    // 4307j: sealed with this Nest's keys; without them nothing goes (it waits).
    const keys = await this.restKeys(ep);
    if (!keys) return;
    let res = await this.pushSealed(ep, keys, changes, authToken);
    // 5706: a child's place refuses the owner's form — sealed again in the child's.
    if (res.status === 409 && !this.childPlace.has(markerKey(ep))) {
      const why = await res.clone().json().catch(() => null) as { error?: string } | null;
      if (why?.error === "child_place") {
        this.childPlace.add(markerKey(ep));
        res = await this.pushSealed(ep, keys, changes, authToken);
      }
    }
    this.noteAnswer(ep, res.status);
    if (!res.ok) {
      logDiag("sync", "nest push failed", `status=${res.status}`);
      return;
    }
    pushed[markerKey(ep)] = maxSeq;
    saveMarker(PUSHED_KEY, pushed);
    logDiag("sync", "nest push ok", `changes=${changes.length}`);
    // 5719: a child's place says how many filler rows its count still misses.
    if (this.childPlace.has(markerKey(ep))) {
      const ans = await res.json().catch(() => null) as { fill?: unknown } | null;
      await this.pushFillers(ep, keys, ans?.fill).catch(() => { /* next round */ });
    }
  }

  /** Seals the changes (5706: in the form of a child's place where the Nest said so) and pushes them. */
  private async pushSealed(ep: NestDeviceEndpoint, keys: NestRestKeys, changes: NestChangeEntry[], authToken: string): Promise<Response> {
    const child = this.childPlace.has(markerKey(ep));
    const sealed: NestChangeEntry[] = [];
    for (const c of changes) sealed.push(await sealSyncChange(keys, c, { child }));
    const body = this.jsonBytes({ changes: sealed });
    // Unterschrieben je Anfrage (2916f) — das Token selbst geht nicht mit.
    return nestFetch(ep.url.replace(/\/+$/, "") + "/nest/sync/push", {
      method: "POST",
      headers: { "Content-Type": "application/octet-stream" },
      body: body as BodyInit,
    }, authToken, { plain: true });
  }

  // ── PULL: Deltas vom Nest in die Merge-Pipeline ──────────────────────────────

  private async pullAll(): Promise<void> {
    if (this.stopped || !this.material) return;
    for (const ep of this.endpoints()) {
      // 3361: an address in its backoff waits it out — 4220ba: unless the line can carry it.
      if (nestUnreachable(ep.url) && !nestHasLineRoute()) continue;
      if (this.isRefused(ep)) continue;
      await this.pullFrom(ep).catch(() => { /* nächster Heiltakt versucht erneut */ });
      // 4307j: the plain rows from before — 5128: once per Nest, never again.
      const stores = loadMarker(STORE_IDS_KEY) as unknown as Record<string, string>;
      if (stores[markerKey(ep)]) await this.resealPlain(ep).catch(() => null);
      // 5128b: the entries sealed before op and stamp were bound — once per Nest.
      if (stores[markerKey(ep)]) await this.rebindOld(ep).catch(() => null);
    }
  }

  private async pullFrom(ep: NestDeviceEndpoint): Promise<void> {
    // 2949f: paged — a Nest since 2949f answers at most a page and says `more`.
    for (let page = 0; page < PULL_PAGES_PER_RUN; page++) {
      if (!(await this.pullPage(ep))) return;
    }
  }

  /** One pull answer. `true` = the Nest has a next page right away. */
  private async pullPage(ep: NestDeviceEndpoint): Promise<boolean> {
    if (!this.material) return false;
    const key = markerKey(ep);
    const pulled = loadMarker(PULLED_KEY);
    const since = Number.isFinite(pulled[key]) ? pulled[key] : 0;
    // 4307j: without this Nest's keys nothing is pulled (a sealed row would not open).
    const keys = await this.restKeys(ep);
    if (!keys) return false;
    const res = await nestFetch(
      ep.url.replace(/\/+$/, "") + "/nest/sync/pull?v=2&since=" + encodeURIComponent(String(since)),
      {},
      this.material.authToken,
      { plain: true },
    );
    this.noteAnswer(ep, res.status);
    if (!res.ok) {
      logDiag("sync", "nest pull failed", `status=${res.status}`);
      return false;
    }
    const bytes = new Uint8Array(await res.arrayBuffer());
    const plain = new TextDecoder().decode(bytes);
    let payload: { maxSeq?: number; full?: boolean; more?: boolean; storeId?: unknown; child?: boolean; fill?: unknown; changes?: NestChangeEntry[] };
    try { payload = JSON.parse(plain); } catch { return false; }
    if (payload.child === true) this.childPlace.add(key);

    // 2949f (M6): Another store than the markers were written against — the
    // Nest was set up anew. Its sequence is time-based, so its answer to the
    // old marker looks like a harmless delta; in truth it never got this
    // device's history. Both markers start over: the next push sends the full
    // state, the next pull asks from the beginning.
    if (typeof payload.storeId === "string" && payload.storeId) {
      const stores = loadMarker(STORE_IDS_KEY) as unknown as Record<string, string>;
      if (stores[key] !== payload.storeId) {
        const known = key in stores;
        stores[key] = payload.storeId;
        writeLocal(STORE_IDS_KEY, JSON.stringify(stores));
        if (known) {
          const pushed = loadMarker(PUSHED_KEY);
          delete pushed[key];
          saveMarker(PUSHED_KEY, pushed);
          delete pulled[key];
          saveMarker(PULLED_KEY, pulled);
          logDiag("sync", "nest store changed", "markers reset");
          this.scheduleFlush();
          return since !== 0; // ask again from the beginning
        }
      }
    }

    const changes: NestChangeEntry[] = [];
    // 5128b: entries of the old form only until this device's rebind pass ran for this Nest.
    const oldOk = !(key in loadMarker(REBOUND_KEY));
    for (const c of Array.isArray(payload.changes) ? payload.changes : []) {
      const opened = await openSyncChange(keys, c, { oldOk });
      // 5719: a filler row only makes up the child's place's count — it goes no further.
      if (opened && opened.pot !== FILLER_POT) changes.push(opened);
    }
    if (changes.length) {
      getDeviceSync().injectEvent(this.toStateEvent(changes, !!payload.full, payload.maxSeq ?? 0), "nest");
      // 5706: a child's place keeps the hour — there the later arrival wins; a
      // newer own copy than the one handed back goes again (strictly newer only).
      if (this.childPlace.has(key)) await this.pushNewerOwn(ep, keys, changes).catch(() => { /* next round */ });
      logDiag("sync", "nest pull ok", `changes=${changes.length}${payload.full ? " (voll)" : ""}`);
    }
    if (typeof payload.maxSeq === "number" && payload.maxSeq !== since) {
      pulled[key] = payload.maxSeq;
      saveMarker(PULLED_KEY, pulled);
    }
    // 5719: at the last page a child's place says how many filler rows its count still misses.
    if (this.childPlace.has(key) && payload.more !== true) await this.pushFillers(ep, keys, payload.fill).catch(() => { /* next round */ });
    return payload.more === true && typeof payload.maxSeq === "number" && payload.maxSeq > since;
  }

  /** 5719: makes up a child's place's row count with `fill` sealed filler rows (none at an owner's place). */
  private async pushFillers(ep: NestDeviceEndpoint, keys: NestRestKeys, fill: unknown): Promise<void> {
    if (!this.material || !this.childPlace.has(markerKey(ep))) return;
    const fillers = fillerChanges(typeof fill === "number" ? fill : 0);
    if (!fillers.length) return;
    const res = await this.pushSealed(ep, keys, fillers, this.material.authToken);
    this.noteAnswer(ep, res.status);
    logDiag("sync", res.ok ? "nest child fill ok" : "nest child fill failed", `rows=${fillers.length}${res.ok ? "" : ` status=${res.status}`}`);
  }

  /** 5706: pushes this device's own copies that are newer than what a child's place handed back. */
  private async pushNewerOwn(ep: NestDeviceEndpoint, keys: NestRestKeys, opened: NestChangeEntry[]): Promise<void> {
    if (!this.material) return;
    const seen = opened.map((c) => ({
      pot: c.pot, id: c.id,
      at: c.op === "remove" && Number.isFinite(c.deletedAt) ? (c.deletedAt as number) : Date.parse(c.updatedAt),
    }));
    const again = newerOwnCopies(seen);
    if (!again.length) return;
    const res = await this.pushSealed(ep, keys, again, this.material.authToken);
    this.noteAnswer(ep, res.status);
    logDiag("sync", res.ok ? "nest child repush ok" : "nest child repush failed", `changes=${again.length}${res.ok ? "" : ` status=${res.status}`}`);
  }

  /** 4307j: the at-rest keys of one Nest (null while its rest secret cannot be had). */
  private async restKeys(ep: NestDeviceEndpoint): Promise<NestRestKeys | null> {
    if (!this.material || !this.materialSecret) return null;
    return nestRestKeysFor(ep.url, this.material, this.materialSecret, getPrevAccountSecret());
  }

  /**
   * 4307j: the rows a Nest holds in plain from before — pulled the old way
   * (no `v=2`: only those), pushed again sealed, then dropped on the Nest up
   * to the last one read. Again next time if it failed.
   *
   * 5128: a plain row says nothing of who wrote it; whatever this pass seals
   * goes to every device of the account. So it runs once per Nest and never
   * again: once it finished (the Nest gave its last plain row, or had none —
   * „all sealed"), this device takes no plain row from that Nest any more,
   * whatever the Nest says later (`{ resealed: 0, gone: 0, closed: true }`).
   * A pull never takes one at all (`openSyncChange`).
   */
  async resealPlain(ep: NestDeviceEndpoint): Promise<{ resealed: number; gone: number; closed?: true } | null> {
    if (!this.material) return null;
    const done = loadMarker(RESEALED_KEY) as unknown as Record<string, string>;
    const mk = markerKey(ep);
    if (mk in done) return { resealed: 0, gone: 0, closed: true };
    const keys = await this.restKeys(ep);
    if (!keys) return null;
    const base = ep.url.replace(/\/+$/, "");
    let since = 0;
    let resealed = 0;
    let gone = 0;
    let finished = false;
    for (let page = 0; page < PULL_PAGES_PER_RUN; page++) {
      const res = await nestFetch(`${base}/nest/sync/pull?since=${since}`, {}, this.material.authToken, { plain: true });
      if (!res.ok) return null;
      const plain = await res.text();
      let payload: { maxSeq?: number; more?: boolean; changes?: NestChangeEntry[] };
      try { payload = JSON.parse(plain); } catch { return null; }
      const rows = (Array.isArray(payload.changes) ? payload.changes : []).filter((c) => c && !isSealedSyncItem(c.item) && !/^[0-9a-f]{64}$/.test(c.pot));
      if (rows.length) {
        const sealed: NestChangeEntry[] = [];
        for (const c of rows) sealed.push(await sealSyncChange(keys, c, { child: this.childPlace.has(mk) }));
        const push = await nestFetch(`${base}/nest/sync/push`, {
          method: "POST", headers: { "Content-Type": "application/octet-stream" },
          body: this.jsonBytes({ changes: sealed }) as BodyInit,
        }, this.material.authToken, { plain: true });
        if (!push.ok) return null;
        resealed += rows.length;
      }
      const upTo = typeof payload.maxSeq === "number" ? payload.maxSeq : 0;
      if (upTo > 0 && (rows.length || page === 0)) {
        const done = await nestFetch(`${base}/nest/sync/plain-done`, {
          method: "POST", headers: { "Content-Type": "application/octet-stream" },
          body: this.jsonBytes({ upTo }) as BodyInit,
        }, this.material.authToken, { plain: true });
        if (!done.ok) return null;
        const d = await done.json().catch(() => null) as { gone?: number } | null;
        gone += Number(d?.gone) || 0;
      }
      if (!(payload.more === true && upTo > since)) { finished = true; break; }
      since = upTo;
    }
    if (finished) {
      done[mk] = (loadMarker(STORE_IDS_KEY) as unknown as Record<string, string>)[mk] || "closed";
      writeLocal(RESEALED_KEY, JSON.stringify(done));
    }
    logDiag("sync", "nest sync resealed", `rows=${resealed} gone=${gone}`);
    return { resealed, gone };
  }

  /**
   * 5128b: the entries a Nest holds sealed in the old form (op and stamp not
   * bound, from 4307j until 5128b) — pulled, sealed again bound and pushed
   * with the stamp one millisecond later (the Nest keeps a row only for a
   * later stamp; an edit that came meanwhile stays the newer one). Removals
   * of the old form are not carried over (CEO 5128f: refused at once). Runs
   * once per Nest: when it finished, the Nest's marker key goes into
   * `aregoland_nest_sync_rebound` and from then on no entry of the old form
   * from that Nest opens here (`{ rebound: 0, closed: true }`); a run cut off
   * after 20 pages or by an error stays open for the next.
   */
  async rebindOld(ep: NestDeviceEndpoint): Promise<{ rebound: number; closed?: true } | null> {
    if (!this.material) return null;
    const done = loadMarker(REBOUND_KEY) as unknown as Record<string, string>;
    const mk = markerKey(ep);
    if (mk in done) return { rebound: 0, closed: true };
    const keys = await this.restKeys(ep);
    if (!keys) return null;
    const base = ep.url.replace(/\/+$/, "");
    let since = 0;
    let rebound = 0;
    let finished = false;
    for (let page = 0; page < PULL_PAGES_PER_RUN; page++) {
      const res = await nestFetch(`${base}/nest/sync/pull?v=2&rebind=1&since=${since}`, {}, this.material.authToken, { plain: true });
      if (!res.ok) return null;
      const plain = await res.text();
      let payload: { maxSeq?: number; more?: boolean; changes?: NestChangeEntry[] };
      try { payload = JSON.parse(plain); } catch { return null; }
      const again: NestChangeEntry[] = [];
      for (const c of Array.isArray(payload.changes) ? payload.changes : []) {
        if (!c || c.op !== "upsert") continue;
        const opened = await openSyncChange(keys, c, { oldOk: true });
        if (!opened?.old) continue;
        const at = Date.parse(opened.updatedAt);
        if (!Number.isFinite(at)) continue;
        const { old: _old, ...entry } = opened;
        again.push(await sealSyncChange(keys, { ...entry, updatedAt: new Date(at + 1).toISOString() }, { child: this.childPlace.has(mk) }));
      }
      if (again.length) {
        const push = await nestFetch(`${base}/nest/sync/push`, {
          method: "POST", headers: { "Content-Type": "application/octet-stream" },
          body: this.jsonBytes({ changes: again }) as BodyInit,
        }, this.material.authToken, { plain: true });
        if (!push.ok) return null;
        rebound += again.length;
      }
      const upTo = typeof payload.maxSeq === "number" ? payload.maxSeq : 0;
      if (!(payload.more === true && upTo > since)) { finished = true; break; }
      since = upTo;
    }
    if (finished) {
      done[mk] = (loadMarker(STORE_IDS_KEY) as unknown as Record<string, string>)[mk] || "closed";
      writeLocal(REBOUND_KEY, JSON.stringify(done));
    }
    logDiag("sync", "nest sync rebound", `rows=${rebound}${finished ? "" : " (more)"}`);
    return { rebound };
  }

  /** Explizite Nest-Einträge → Zustands-Ereignis für die Engine-Pipeline. */
  private toStateEvent(changes: NestChangeEntry[], full: boolean, maxSeq: number): SyncStateEvent {
    const pots: Record<string, unknown[]> = {};
    const removes: Record<string, { id: string; at: number }[]> = {};
    const tombstones: TombstoneBundle = {};
    for (const c of changes) {
      if (!c || typeof c.pot !== "string" || typeof c.id !== "string") continue;
      if (c.op === "remove") {
        const at = Number.isFinite(c.deletedAt) ? (c.deletedAt as number) : Date.parse(c.updatedAt) || Date.now();
        (removes[c.pot] ??= []).push({ id: c.id, at });
        (tombstones[c.pot] ??= {})[c.id] = at;
      } else if (c.op === "upsert" && c.item !== undefined) {
        (pots[c.pot] ??= []).push(c.item);
      }
    }
    return { type: "sync_state", full, maxSeq, pots, removes, tombstones, ts: new Date().toISOString() };
  }

  // 6116ba: the byte key's seal (iv||ct+tag, the core's, 3835k) goes on in
  // `nestFetch` — plain inside a v2 envelope to a Nest that takes it so.
  private jsonBytes(obj: unknown): Uint8Array {
    return new TextEncoder().encode(JSON.stringify(obj));
  }
}

// ── Singleton ─────────────────────────────────────────────────────────────────

let bridge: NestSyncBridge | null = null;

/** 4892d: how long after a wake-up the Nest is asked a second time — the sender hands the mail in while its wake-up is already out. */
export const NEST_WAKE_RETAKE_MS = 10_000;

/**
 * 4892d: a wake-up for something a contact sent — take the Nest's mail now and
 * once more a little later (the sender's hand-over can trail its wake-up). No-op
 * without a running bridge (no Nest, no account).
 */
export function takeNestMailOnWake(): void {
  noteNestWakeTake(); // 4892ag: the scenario chat.background-fetch reads it
  if (!bridge) return;
  const b = bridge;
  void b.takeMailNow();
  setTimeout(() => { void b.takeMailNow(); }, NEST_WAKE_RETAKE_MS);
}

/**
 * 5562: a wake-up of kind `nest` — the Nest has a new reason for the person.
 * The shell already drew its coarse notice; the page asks the Nest and takes
 * that notice back when every reason is hidden on this device. No-op without a
 * running bridge (the coarse notice then stays: nothing here can tell).
 */
export function settleNestAttentionOnWake(): void {
  if (!bridge) return;
  void bridge.attentionNow().catch(() => { /* next round */ });
}

/** Startet die Nest-Sync-Brücke (idempotent; No-Op im Browser / ohne Konto). */
export async function startNestSyncBridge(): Promise<void> {
  if (waitForNestInBrowser(() => { void startNestSyncBridge(); })) return;
  if (!bridge) bridge = new NestSyncBridge();
  await bridge.start();
}

