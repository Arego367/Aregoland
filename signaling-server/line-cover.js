// Cover traffic for a line that asks for it (5674, plan 5593c task 7).
//
// A child's place on a guardian's Nest: the guardian is root on the host and
// can watch the network. The place's line is TLS, so root sees no content,
// but it does see WHEN a frame comes in and how big it is. A knock in the
// place's inbox (`nest_line_knock`) comes in unasked and tells root „now a
// contact brings mail" (Aras 5148ad Q1068: the guardian must not see when mail
// comes). The place cannot make such frames itself: the server never sends a
// line its own frame back. So the server does it for a line that asks
// (`cover: true` in a proven `auth`, invisible to root inside TLS):
//
//   * at random times (Poisson, mean COVER_MEAN_MS, at most COVER_MAX_PER_HOUR
//     in any hour) it sends the line a `cover` frame;
//   * every inbox frame to that line (a real knock) and every cover frame are
//     padded (`_pad`, random base64) to a multiple of COVER_FRAME_BYTES, so
//     both look the same in size and form on the wire;
//   * the line answers a cover frame the way it answers a knock (daemon side,
//     `daemon/nest/nest-line.js`); its `cover` frame is dropped here unread.
//
// Cost: ~4 frames an hour of 2 KiB, about 200 KB a day per asking line, at
// most 8 an hour whatever the dice say. What it does NOT blur: the WebRTC
// transfer after a real knock (card 10.80, honest limit).

import { randomBytes, randomInt } from 'node:crypto';

export const COVER_MEAN_MS = 15 * 60_000;
export const COVER_MAX_PER_HOUR = 8;
export const COVER_FRAME_BYTES = 2048;
const HOUR_MS = 60 * 60_000;
/** No two covers closer than this (a gap of 0 ms would only burst). */
const COVER_MIN_GAP_MS = 1_000;

/** A Poisson gap: exponential with mean `meanMs`, from a uniform in (0,1]. */
export function coverGap(meanMs = COVER_MEAN_MS, u = (randomInt(1, 2 ** 31) / 2 ** 31)) {
  return Math.max(COVER_MIN_GAP_MS, Math.round(-Math.log(u) * meanMs));
}

/**
 * `text` (a JSON object frame) padded to the next multiple of `bucket` bytes
 * with a `_pad` field of random base64. A frame already at a multiple gets one
 * whole bucket more only if the field itself does not fit; the answer's byte
 * length is always a multiple of `bucket`.
 */
export function padFrameText(text, bucket = COVER_FRAME_BYTES) {
  if (typeof text !== 'string' || !text.endsWith('}')) return text;
  const head = text.length > 2 ? `${text.slice(0, -1)},"_pad":"` : '{"_pad":"';
  const base = Buffer.byteLength(head) + 2; // + `"}`
  const target = Math.ceil(base / bucket) * bucket;
  const n = target - base;
  const pad = randomBytes(Math.ceil(n * 3 / 4) + 3).toString('base64').replace(/[+/=]/g, 'A').slice(0, n);
  return `${head}${pad}"}`;
}

/** The cover frame's text: the same size as a padded knock. */
export function coverFrameText(bucket = COVER_FRAME_BYTES) {
  return padFrameText('{"type":"cover"}', bucket);
}

/**
 * Starts the cover for one line. `send(text)` sends a text frame on it (false
 * or a throw = line gone). `{ stop() }`; stopping twice is fine. The hour cap
 * counts the sends of the last hour (a sliding window).
 */
export function startLineCover({ send, meanMs = COVER_MEAN_MS, maxPerHour = COVER_MAX_PER_HOUR, now = () => Date.now(), gap = coverGap, setTimer = setTimeout, clearTimer = clearTimeout }) {
  let timer = null;
  let stopped = false;
  const sent = [];
  const next = () => {
    if (stopped) return;
    timer = setTimer(tick, gap(meanMs));
    timer?.unref?.();
  };
  const tick = () => {
    if (stopped) return;
    const t = now();
    while (sent.length && t - sent[0] >= HOUR_MS) sent.shift();
    if (sent.length < maxPerHour) {
      let ok = false;
      try { ok = send(coverFrameText()) !== false; } catch { ok = false; }
      if (!ok) { stopped = true; return; }
      sent.push(t);
    }
    next();
  };
  next();
  return {
    stop() { stopped = true; if (timer) clearTimer(timer); timer = null; },
    /** For the smoke: the sends counted in the window. */
    sentInWindow: () => sent.length,
  };
}
