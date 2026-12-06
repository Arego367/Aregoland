/**
 * A vector writer's own byte server on a port nobody else aims at (6006).
 *
 * `smokePort()` starts its search at a hash of `process.argv[1]` — for every
 * isolated writer that is the same `isolated.ts`, so `nest-reseal-round` and
 * `nest-mail-take` running side by side (and a second checkout's run on the
 * same host) start at the same port, probe it free in the same instant and
 * then race to listen. The window 29000-29999 is also where every smoke of
 * the host listens: a stranger's request reaching our server counts as a
 * failed sign-in for 127.0.0.1, and ten of them block every request of ours.
 *
 * Here the kernel hands out the port (`listen(0)`, the ephemeral range, never
 * one a smoke picks), and a listen that still loses a race tries again on a
 * fresh port instead of failing the writer.
 */
import { once } from 'node:events';
import { createServer, type AddressInfo, type Server } from 'node:net';

const TRIES = 5;

/** A loopback port the kernel reports free right now. */
async function kernelPort(): Promise<number> {
  const probe = createServer();
  probe.listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const { port } = probe.address() as AddressInfo;
  await new Promise<void>((resolve) => probe.close(() => resolve()));
  return port;
}

/**
 * Starts `start(port)` on a kernel-given port and waits until it listens; a
 * lost race (EADDRINUSE) closes that try and takes a fresh port.
 */
export async function listenOnFreePort<H extends { server: Server | null; close: () => void }>(
  start: (port: number) => H,
): Promise<{ handle: H; port: number }> {
  const misses: string[] = [];
  for (let i = 0; i < TRIES; i++) {
    const port = await kernelPort();
    const handle = start(port);
    if (!handle.server) throw new Error(`byte server did not start on port ${port}`);
    try {
      await once(handle.server, 'listening');
      return { handle, port };
    } catch (e) {
      misses.push(`${port}: ${(e as Error).message}`);
      try { handle.close(); } catch { /* never listened */ }
    }
  }
  throw new Error(`byte server found no free port in ${TRIES} tries — ${misses.join('; ')}`);
}
