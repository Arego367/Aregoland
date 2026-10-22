// 3510fm — STARTS THE FORWARDER (daemon/forwarder/, card 6.73) for one linked
// server of a house call (call-net.js). The program `lk-forward` lies next to
// index.js (the Docker image builds it, daemon/Dockerfile) or where
// LKF_BIN names it; without it the node forwards nothing and says so in its
// advert (`sfu.forward: false`) — then no call is split over it.
//
// The token and this server's secret go to the program in its environment,
// never on its command line (visible to every process of the machine), and
// it gets nothing else of the node's environment. Its output is not passed
// on: it may name the servers' connection addresses.

import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export function forwarderBinary(env = process.env) {
  const bin = env.LKF_BIN || join(dirname(fileURLToPath(import.meta.url)), 'lk-forward');
  return existsSync(bin) ? bin : null;
}

/** `{ start }` for call-net.js, or null without the program. */
export function createForwardProcess({ livekit, bin = forwarderBinary(), log = () => {} }) {
  if (!livekit || !bin) return null;
  return {
    start({ url, token, room, peerId, onExit }) {
      const child = spawn(bin, [], {
        env: {
          LKF_REMOTE_URL: url, LKF_REMOTE_TOKEN: token, LKF_LOCAL_URL: livekit.apiUrl,
          LKF_API_KEY: livekit.apiKey, LKF_API_SECRET: livekit.apiSecret, LKF_ROOM: room,
        },
        stdio: 'ignore',
      });
      let ended = false;
      const end = (why) => {
        if (ended) return;
        ended = true;
        log(`[anruf] Weiterleiter zu ${String(peerId).slice(0, 12)}… ${why}`);
        onExit?.();
      };
      child.on('error', () => end('nicht gestartet'));
      child.on('exit', (code) => end(code === 0 ? 'beendet' : `beendet (Code ${code})`));
      log(`[anruf] Weiterleiter zu ${String(peerId).slice(0, 12)}… läuft`);
      return { stop: () => { if (!ended) child.kill('SIGTERM'); } };
    },
  };
}
