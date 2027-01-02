/**
 * 7365: calls for the same thing at the same moment share one run.
 *
 * An ECDSA signature differs each time it is made. Two callers that both found
 * a certificate missing each signed one; the later replaced the earlier, so one
 * caller held a signature that stood nowhere, the device list went out twice,
 * and a passkey would have asked for the finger twice.
 */
const running = new Map<string, Promise<unknown>>();

export function oneRun<T>(key: string, job: () => Promise<T>): Promise<T> {
  const held = running.get(key) as Promise<T> | undefined;
  if (held) return held;
  const run = job().finally(() => { running.delete(key); });
  running.set(key, run);
  return run;
}
