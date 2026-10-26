// 3510as — THE HOUSE'S UPKEEP, done by its node (card 6.73).
//
// Some of a house's heartbeats only kept the house's own things alive, and
// only the founder's app sent them: with every founder device off for a
// month the directory dropped the listing (and the website's lifetime ran
// out with it), and a hand-set FSK approval lapsed. A main node with the
// house grant (3510am) now sends them itself, signed with its node key:
//
//  * `POST /spaces/<id>/alive` — keeps an existing directory listing and its
//    running website alive (it lists nothing new, changes no field);
//  * `POST /fsk/heartbeat` — keeps a hand-set FSK approval alive (a house
//    without one answers 404 `not_approved`; that is no fault).
//
// NOT the founder's personal sign of life (CEO 3510by): the rule that hands
// a house to its heir after 60 days without the founder must keep firing, so
// that one stays with the founder's own devices.
//
// The server takes these only from a node holding the house grant; without
// one it refuses (401/403) and the node says so once, then keeps trying quietly —
// the grant comes as soon as a founder device is online.

import { signWithKey } from './identity.js';

export const UPKEEP_EVERY_MS = 12 * 60 * 60 * 1000;

async function post(url, body) {
  try {
    const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const json = await res.json().catch(() => ({}));
    return { status: res.status, json };
  } catch (err) {
    return { status: 0, json: { error: err.message } };
  }
}

/** One round: both heartbeats for the node's house. Returns their HTTP answers. */
export async function upkeepOnce({ serverUrl, nodeId, spaceId, privateKey }) {
  let ts = Date.now();
  const alive = await post(`${serverUrl}/spaces/${encodeURIComponent(spaceId)}/alive`, {
    by: nodeId, timestamp: ts, signature: await signWithKey(privateKey, `space-alive|${spaceId}|${nodeId}|${ts}`),
  });
  ts = Date.now();
  const fsk = await post(`${serverUrl}/fsk/heartbeat`, {
    space_id: spaceId, gruender_id: nodeId, timestamp: ts,
    signature: await signWithKey(privateKey, `fsk-heartbeat|${spaceId}|${nodeId}|${ts}`),
  });
  return { alive, fsk };
}

/** Runs the upkeep at once and then every `everyMs`; returns a stop function. */
/** `onRound` (3895) hears both answers of every round, for the house counts. */
export function startUpkeep({ serverUrl, nodeId, spaceId, privateKey, log, everyMs = UPKEEP_EVERY_MS, onRound = null }) {
  let refusedSaid = false;
  const round = async () => {
    const r = await upkeepOnce({ serverUrl, nodeId, spaceId, privateKey });
    onRound?.(r);
    const refused = (st) => st === 401 || st === 403;
    if (refused(r.alive.status)) {
      if (!refusedSaid) log('[upkeep] Der Server nimmt das Lebenszeichen noch nicht an — der Knoten hat noch keine Vollmacht für das Haus (sie kommt, sobald ein Gerät des Gründers online ist).');
      refusedSaid = true;
    } else if (r.alive.status === 200) {
      refusedSaid = false;
    }
  };
  void round();
  const timer = setInterval(() => { void round(); }, everyMs);
  timer.unref?.();
  return () => clearInterval(timer);
}
