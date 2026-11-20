// 5133 — group calls with WebKit on Linux: its frame transforms are stubs, so a
// pair with such a device runs without the frame layer (src/app/lib/frame-e2ee.ts).
//
// Pins down:
//   • which devices count as „transforms do nothing": WebKit on Linux (the Linux
//     app's WebKitGTK), and any device without RTCRtpScriptTransform — never
//     Chrome/Edge/Firefox on Linux, never Android, never Safari on the Mac/iPhone;
//   • the mark goes into the session part of an SDP once, keeps its line ends,
//     is found only as a whole line, and is taken off without a trace.
//
// Runs as:  npx tsx tests/frame-e2ee-plain.smoke.mjs

import assert from 'node:assert/strict';
import {
  PLAIN_FRAMES_LINE,
  frameTransformsWork,
  hasPlainFramesMark,
  markPlainFrames,
  stripPlainFramesMark,
} from '../src/app/lib/frame-e2ee.ts';

let n = 0;
const ok = (name, fn) => { fn(); n++; console.log(`ok - ${name}`); };

const UA = {
  webkitgtk: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15',
  webkitgtkUbuntu: 'Mozilla/5.0 (X11; Ubuntu; Linux x86_64) AppleWebKit/605.1.15 (KHTML, like Gecko)',
  chromeLinux: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36',
  edgeLinux: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36 Edg/130.0',
  firefoxLinux: 'Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0',
  android: 'Mozilla/5.0 (Linux; Android 14; SM-A175F) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/130.0 Mobile Safari/537.36',
  androidNoChrome: 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36',
  macSafari: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)',
  iphone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148',
  windowsEdge: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36 Edg/130.0',
};

ok('WebKit on Linux: transforms do nothing', () => {
  assert.equal(frameTransformsWork(UA.webkitgtk, true), false);
  assert.equal(frameTransformsWork(UA.webkitgtkUbuntu, true), false);
});

ok('every other device keeps the frame layer', () => {
  for (const k of ['chromeLinux', 'edgeLinux', 'firefoxLinux', 'android', 'androidNoChrome', 'macSafari', 'iphone', 'windowsEdge']) {
    assert.equal(frameTransformsWork(UA[k], true), true, k);
  }
});

ok('no RTCRtpScriptTransform: no frame layer anywhere', () => {
  assert.equal(frameTransformsWork(UA.macSafari, false), false);
  assert.equal(frameTransformsWork('', false), false);
});

const sdp = ['v=0', 'o=- 1 2 IN IP4 127.0.0.1', 's=-', 't=0 0', 'a=group:BUNDLE 0', 'm=audio 9 UDP/TLS/RTP/SAVPF 111', 'a=mid:0', ''].join('\r\n');

ok('the mark sits in the session part, before the first m= line, with CRLF', () => {
  const marked = markPlainFrames(sdp);
  assert.ok(hasPlainFramesMark(marked));
  const lines = marked.split('\r\n');
  assert.equal(lines.indexOf(PLAIN_FRAMES_LINE) + 1, lines.findIndex((l) => l.startsWith('m=')));
  assert.ok(!/[^\r]\n/.test(marked), 'no bare LF');
});

ok('marking twice adds it once; taking it off gives the SDP back', () => {
  const marked = markPlainFrames(markPlainFrames(sdp));
  assert.equal(marked.split(PLAIN_FRAMES_LINE).length, 2);
  assert.equal(stripPlainFramesMark(marked), sdp);
  assert.equal(stripPlainFramesMark(sdp), sdp);
});

ok('LF-only and media-less SDPs', () => {
  const lf = sdp.replace(/\r\n/g, '\n');
  assert.equal(stripPlainFramesMark(markPlainFrames(lf)), lf);
  assert.ok(markPlainFrames(lf).includes(`\n${PLAIN_FRAMES_LINE}\nm=audio`));
  const bare = 'v=0\r\nt=0 0';
  assert.ok(hasPlainFramesMark(markPlainFrames(bare)));
  assert.equal(markPlainFrames(''), `${PLAIN_FRAMES_LINE}\n`);
});

ok('only a whole line counts', () => {
  assert.equal(hasPlainFramesMark(`${sdp}a=x-arego-frames:plainer\r\n`), false);
  assert.equal(hasPlainFramesMark(sdp.replace('s=-', `s=${PLAIN_FRAMES_LINE}`)), false);
  assert.equal(hasPlainFramesMark(''), false);
});

console.log(`frame-e2ee-plain: ${n} checks green`);
