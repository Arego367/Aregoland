// 3510fl — the node's side of a call spread over the house's servers
// (daemon/call-net.js). Measured:
//   1. a link: kept, and the token of the other server's room asked for
//   2. the answer to that ask is kept for the forwarder; a stray answer not
//   3. the other server's ask is answered with a token of this server's room:
//      hidden, subscribe-only, identity fwd-<asker>; a bad ask refused; no SFU → refused
//   4. an unlink drops the link; a link of another house is not taken
//   5. the forwarder (3510fm): started with the answer (the other server's
//      address, its token, the room), stopped on the unlink; ended while the
//      link stands → the token asked anew; ended after the unlink → nothing
//
// Run: `node daemon/call-net.smoke.mjs`.

import { createCallNet } from './call-net.js';

let ok = 0, fail = 0;
const check = (cond, label) => { if (cond) { ok++; console.log(`✓ ${label}`); } else { fail++; console.error(`✗ ${label}`); } };
const SPACE = 'space-3510fl';
const PEER = 'node-PEERPEERPEERPEERPEER';
const livekit = { url: 'wss://me.example/sfu', apiKey: 'aregoland', apiSecret: 's'.repeat(48) };
const sent = [];
const net = createCallNet({ livekit, spaceId: SPACE, send: (f) => { sent.push(f); return true; } });
const payloadOf = (jwt) => JSON.parse(Buffer.from(jwt.split('.')[1], 'base64url').toString());

console.log('1. a link');
check(net.onLink({ type: 'node_call_link', space_id: SPACE, room: `space-call:${SPACE}`, peer: { node_id: PEER, url: 'wss://peer.example/sfu' } }), 'the link is taken');
const ask = sent.at(-1);
check(ask?.type === 'node_call_forward_token_request' && ask.peer_node_id === PEER && typeof ask.request_id === 'string', 'the token of the other room is asked for');
check(!net.onLink({ type: 'node_call_link', space_id: 'another', peer: { node_id: PEER, url: 'x' } }), 'a link of another house is not taken');

console.log('2. the answer');
check(!net.onToken({ request_id: 'unknown', token: 't' }), 'a stray answer is not kept');
check(net.onToken({ request_id: ask.request_id, url: 'wss://peer.example/sfu', token: 'PEER-TOKEN' }) && net.links()[0].token === 'PEER-TOKEN', 'the answer is kept for the forwarder');

console.log('3. the other server asks');
net.answerTokenRequest({ space_id: SPACE, for_node_id: PEER, request_id: 'r1' });
const tok = sent.at(-1);
const p = payloadOf(tok.token);
check(tok.type === 'node_call_forward_token' && tok.request_id === 'r1' && tok.url === livekit.url, 'answered with this server\'s address');
check(p.sub === `fwd-${PEER}` && p.video.room === `space-call:${SPACE}`, 'identity fwd-<asker>, this house\'s call room');
check(p.video.hidden === true && p.video.canPublish === false && p.video.canPublishData === false && p.video.canSubscribe === true, 'hidden, subscribe-only');
net.answerTokenRequest({ space_id: SPACE, for_node_id: 'AC-NOT-A-NODE', request_id: 'r2' });
check(sent.at(-1).error === 'bad_request' && !sent.at(-1).token, 'an ask for a non-node identity → refused');
const bare = createCallNet({ livekit: null, spaceId: SPACE, send: (f) => { sent.push(f); return true; } });
bare.answerTokenRequest({ space_id: SPACE, for_node_id: PEER, request_id: 'r3' });
check(sent.at(-1).error === 'sfu_unavailable', 'no SFU here → refused');

console.log('4. unlink');
check(net.onUnlink({ space_id: SPACE, peer_node_id: PEER }) && net.links().length === 0, 'an unlink drops the link');

console.log('5. the forwarder');
const runs = [];
const fake = { start: (o) => { const r = { ...o, stopped: false, stop() { r.stopped = true; } }; runs.push(r); return r; } };
const sent5 = [];
const fnet = createCallNet({ livekit, spaceId: SPACE, send: (f) => { sent5.push(f); return true; }, forwarder: fake, retryMs: 1 });
fnet.onLink({ space_id: SPACE, room: `space-call:${SPACE}`, peer: { node_id: PEER, url: 'wss://peer.example/sfu' } });
check(runs.length === 0, 'no forwarder before the token is in');
fnet.onToken({ request_id: sent5.at(-1).request_id, url: 'wss://peer.example/sfu', token: 'PEER-TOKEN' });
check(runs.length === 1 && runs[0].url === 'wss://peer.example/sfu' && runs[0].token === 'PEER-TOKEN' && runs[0].room === `space-call:${SPACE}` && runs[0].peerId === PEER && fnet.links()[0].forwarding, 'started with the other server\'s address, its token and the room');
const asksBefore = sent5.filter((f) => f.type === 'node_call_forward_token_request').length;
runs[0].onExit();
await new Promise((r) => setTimeout(r, 20));
check(sent5.filter((f) => f.type === 'node_call_forward_token_request').length === asksBefore + 1 && !fnet.links()[0].forwarding, 'ended while linked → the token asked anew');
fnet.onToken({ request_id: sent5.at(-1).request_id, url: 'wss://peer.example/sfu', token: 'PEER-TOKEN-2' });
check(runs.length === 2 && runs[1].token === 'PEER-TOKEN-2', 'the new token starts it again');
fnet.onUnlink({ space_id: SPACE, peer_node_id: PEER });
check(runs[1].stopped, 'the unlink stops it');
const asksAfter = sent5.filter((f) => f.type === 'node_call_forward_token_request').length;
runs[1].onExit();
await new Promise((r) => setTimeout(r, 20));
check(sent5.filter((f) => f.type === 'node_call_forward_token_request').length === asksAfter, 'ended after the unlink → nothing asked');

console.log(`\n${ok} ok, ${fail} failed`);
process.exit(fail ? 1 : 0);
