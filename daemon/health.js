// 5528b — THE NODE CHECKS ITSELF (house monitoring, Aras Q756, card 6.73).
//
// The founder is to see in house settings → „Knoten" whether his node is well
// and, when not, the likely cause. The node judges what only it can judge and
// puts it beside its load in `node_status` (load.js → server `nodeHealthOf` →
// `GET /space-nodes`), so no new door is needed:
//
//  * reach — whether members reach its house line from outside: once at start
//    and then once a day it asks our `POST /house-line-reach` (the same check
//    as at pairing, pairing-reach.js) and keeps the answer beside its data;
//  * cert — its house line certificate: until when it is valid, read from the
//    file at start and after every renewal (the hook's SIGHUP). Fewer than
//    20 days left means the renewal is late — the installer's hook renews
//    30 days ahead;
//  * line — how often its own line to our server broke in the last 24 hours.
//
// Only words from fixed lists, times and counts: never an id, a name or
// content. The house line's address is not repeated — the server knows it.

import { readFileSync } from 'node:fs';
import { X509Certificate } from 'node:crypto';
import { askReach, readKeptReach } from './pairing-reach.js';

export const REACH_EVERY_MS = 24 * 60 * 60 * 1000;
/** The first check waits for the house line to be open. */
export const REACH_FIRST_MS = 30_000;
export const RENEW_LATE_DAYS = 20;
const DAY_MS = 24 * 60 * 60 * 1000;
/** Beyond this many breaks a day the count stops growing (a flapping line). */
const DROPS_KEPT = 1000;

/** `{state, notAfter}` of a certificate file: valid | renew_late | expired | unreadable. */
export function certState(certFile, now = Date.now()) {
  let notAfter;
  try {
    notAfter = Date.parse(new X509Certificate(readFileSync(certFile)).validTo);
  } catch {
    return { state: 'unreadable', notAfter: null };
  }
  if (!Number.isFinite(notAfter)) return { state: 'unreadable', notAfter: null };
  return certStateAt(new Date(notAfter).toISOString(), now);
}

/** The state of a known `notAfter` at `now` (it ages between two readings). */
export function certStateAt(notAfterIso, now = Date.now()) {
  const notAfter = Date.parse(notAfterIso);
  const left = notAfter - now;
  const state = left <= 0 ? 'expired' : left < RENEW_LATE_DAYS * DAY_MS ? 'renew_late' : 'valid';
  return { state, notAfter: new Date(notAfter).toISOString() };
}

/**
 * The node's own health. `houseLine` = config's house line (null: none — a
 * traffic node or one for some rooms only; then only `line` is told).
 */
export function createHealth({ houseLine = null, serverUrl, dataDir, log = () => {}, now = () => Date.now() }) {
  const withLine = !!houseLine?.url;
  let reach = withLine ? readKeptReach(dataDir, houseLine.url) : null;
  let cert = null;
  let drops = [];
  let reachTimer = null;
  let firstTimer = null;
  let asking = false;

  function readCert() {
    if (!withLine) return;
    cert = houseLine.tls ? certState(houseLine.tls.certFile, now()) : { state: 'none', notAfter: null };
    if (cert.state === 'expired') log('[health] WARNUNG — das Zertifikat der Haus-Leitung ist abgelaufen.');
    else if (cert.state === 'renew_late') log(`[health] WARNUNG — das Zertifikat der Haus-Leitung läuft bald ab (${cert.notAfter}), die Erneuerung hat nicht geklappt.`);
    else if (cert.state === 'unreadable') log('[health] WARNUNG — das Zertifikat der Haus-Leitung ist nicht lesbar.');
  }

  async function checkReach() {
    if (!withLine || asking) return;
    asking = true;
    try {
      const fresh = await askReach({ houseLine, serverUrl, dataDir });
      if (fresh) reach = fresh;
      if (!fresh) log('[health] Von außen: konnte nicht geprüft werden.');
      else if (fresh.reachable && fresh.tls === 'valid') log('[health] Von außen: die Haus-Leitung ist erreichbar.');
      else log(`[health] WARNUNG — von außen: die Haus-Leitung ist nicht richtig erreichbar (${fresh.reason ?? fresh.tls}).`);
    } catch {
      /* the next round asks again */
    } finally {
      asking = false;
    }
  }

  return {
    /** Starts the daily rounds (the first one once the house line is open). */
    start() {
      readCert();
      if (!withLine) return;
      firstTimer = setTimeout(() => { void checkReach(); }, REACH_FIRST_MS);
      firstTimer.unref?.();
      reachTimer = setInterval(() => { readCert(); void checkReach(); }, REACH_EVERY_MS);
      reachTimer.unref?.();
    },
    stop() {
      clearTimeout(firstTimer);
      clearInterval(reachTimer);
    },
    /** The renewal hook's SIGHUP: the new certificate, and what outside sees now. */
    renewed() {
      readCert();
      void checkReach();
    },
    /** The node's line to our server broke. */
    noteLineDrop() {
      const t = now();
      drops = drops.filter((d) => t - d < DAY_MS);
      if (drops.length < DROPS_KEPT) drops.push(t);
    },
    /** What goes into `node_status`. */
    frame() {
      const t = now();
      drops = drops.filter((d) => t - d < DAY_MS);
      return {
        v: 1,
        reach: reach ? { at: reach.at, reachable: reach.reachable, tls: reach.tls, notAfter: reach.notAfter, reason: reach.reason } : null,
        cert: cert && cert.notAfter ? certStateAt(cert.notAfter, t) : cert ? { ...cert } : null,
        line: { drops_24h: drops.length },
      };
    },
  };
}
